import type { PracticeScope } from '../../../core/practiceScope';
import { chatCompletion, LlmApiError, type ChatMessage } from '../../../services/llmClient';
import { chunkMaterials } from '../parsers/chunkMaterials';
import { parseMaterials } from '../parsers';
import {
  buildNotesChunkPrompt, buildOutlinePrompt, buildQuizChunkPrompt, MATERIAL_PROMPT_VERSION, type MaterialPrompt,
} from '../prompts';
import {
  createTaskPersistence, materialTaskPersistence, type MaterialTaskCheckpoint, type MaterialTaskStage, type TaskPersistence,
} from '../storage/taskPersistence';
import {
  MaterialImportError, type MaterialFile, type MaterialImportResult, type MaterialInterruptedReason,
  type MaterialTaskError, type MaterialTaskOptions, type MaterialTaskStatus, type ParsedMaterial,
} from '../types';
import { buildResult, readNotes, readOutline, readQuiz } from './results';

export interface MaterialImportSnapshot {
  status: MaterialTaskStatus;
  scope?: PracticeScope;
  taskId?: string;
  options?: MaterialTaskOptions;
  totalChunks: number;
  completedChunks: number;
  totalChars: number;
  totalImages: number;
  warnings: MaterialTaskCheckpoint['warnings'];
  currentStage?: MaterialTaskStage;
  attempt: number;
  lastError?: MaterialTaskError;
  interruptedReason?: MaterialInterruptedReason;
  storageMode: ReturnType<TaskPersistence['getMode']>;
}

type MaterialRequest = (prompt: MaterialPrompt, scope: PracticeScope, signal: AbortSignal) => Promise<string>;

interface StoreDependencies {
  persistence?: TaskPersistence;
  request?: MaterialRequest;
  retryDelayMs?: number;
}

const MAX_ATTEMPTS = 3;

const requestCompletion: MaterialRequest = async (prompt, practiceScope, signal) => {
  // llmClient serializes messages unchanged. Its current string-only type predates Vision parts.
  const result = await chatCompletion(prompt as unknown as ChatMessage[], { practiceScope, signal });
  return result.content;
};

function failure(error: unknown): MaterialTaskError {
  if (error instanceof LlmApiError) {
    // Avoid persisting arbitrary gateway response bodies that may echo request secrets.
    const messages = {
      network: '无法连接模型接口，请检查网络后继续。',
      authentication: '请检查 API 地址、密钥和模型设置后继续。',
      quota: '模型接口限流或额度不足，请稍后继续。',
    };
    const reason = interruption(error);
    const message = reason ? messages[reason] : '模型请求失败，请检查接口后重试当前分段。';
    return { code: error.code, message };
  }
  if (error instanceof MaterialImportError) return { code: error.code, message: error.message };
  return { code: 'TASK_FAILED', message: '资料整理失败，请重试当前分段。' };
}

function interruption(error: unknown): 'network' | 'authentication' | 'quota' | undefined {
  if (!(error instanceof LlmApiError)) return undefined;
  if (error.statusCode === 402 || error.code === 'RATE_LIMITED') return 'quota';
  if (error.code === 'NETWORK_OR_CORS') return 'network';
  if (['NOT_CONFIGURED', 'INVALID_URL', 'UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND'].includes(error.code)) {
    return 'authentication';
  }
  return undefined;
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function nextStage(task: MaterialTaskCheckpoint): MaterialTaskStage | undefined {
  if (task.options.outputs.length === 2 && !task.outline) return 'outline';
  if (task.completedChunks >= task.plan.totalChunks) return undefined;
  if (task.options.outputs.includes('quiz') && !task.segments[task.completedChunks]?.quiz) return 'quiz';
  return 'notes';
}

function beforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}

export function createMaterialImportStore({
  persistence = createTaskPersistence(),
  request = requestCompletion,
  retryDelayMs = 600,
}: StoreDependencies = {}) {
  const listeners = new Set<() => void>();
  let scope: PracticeScope | undefined;
  let task: MaterialTaskCheckpoint | undefined;
  let snapshot: MaterialImportSnapshot = reset('idle');
  let active: AbortController | undefined;
  let detachRunListeners: (() => void) | undefined;
  let writes: Promise<void> = Promise.resolve();
  let scopeVersion = 0;

  function reset(status: MaterialTaskStatus, lastError?: MaterialTaskError): MaterialImportSnapshot {
    return {
      status, scope, totalChunks: 0, completedChunks: 0, totalChars: 0, totalImages: 0,
      warnings: [], attempt: 0, lastError, storageMode: persistence.getMode(),
    };
  }

  function publish(next: MaterialImportSnapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  function enqueue(write: () => Promise<void>) {
    const pending = writes.then(write, write);
    writes = pending.catch(() => undefined);
    return pending;
  }

  function showTask(saved: MaterialTaskCheckpoint, attempt = 0) {
    publish({
      ...reset(saved.status, saved.lastError),
      taskId: saved.id, options: saved.options, warnings: saved.warnings, totalChunks: saved.plan.totalChunks,
      totalChars: saved.plan.totalChars, totalImages: saved.plan.totalImages, completedChunks: saved.completedChunks,
      currentStage: nextStage(saved), attempt, interruptedReason: saved.interruptedReason,
    });
  }

  function save(updated: MaterialTaskCheckpoint, attempt = 0): Promise<void> {
    const saved = { ...updated, updatedAt: Date.now() };
    task = saved;
    const pending = enqueue(() => persistence.save(saved));
    showTask(saved, attempt);
    return pending.then(() => {
      if (task === saved && snapshot.storageMode !== persistence.getMode()) {
        publish({ ...snapshot, storageMode: persistence.getMode() });
      }
    });
  }

  function stopActive() {
    const operation = active;
    active = undefined;
    detachRunListeners?.();
    detachRunListeners = undefined;
    operation?.abort();
  }

  async function prepare(
    count: number,
    options: MaterialTaskOptions,
    collect: (signal: AbortSignal) => Promise<readonly ParsedMaterial[]>,
  ) {
    if (active || task || (scope && scope !== options.scope)) {
      throw new MaterialImportError('TASK_ACTIVE', '请先恢复或处理现有资料任务。');
    }
    const title = options.title.trim().replace(/\s+/g, ' ');
    const outputs = [...new Set(options.outputs)];
    if (!count || !title || !outputs.length ||
        outputs.some((output) => output !== 'quiz' && output !== 'notes')) {
      throw new MaterialImportError('INVALID_TASK', '请选择资料、任务标题和至少一种整理产物。');
    }
    const recovering = checkRecoverableTask(options.scope);
    const version = scopeVersion;
    await recovering;
    if (scope !== options.scope || scopeVersion !== version) return;
    if (task || active) {
      throw new MaterialImportError('TASK_ACTIVE', '请先恢复或处理现有资料任务。');
    }
    const operation = new AbortController();
    active = operation;
    publish(reset('parsing'));
    try {
      const materials = await collect(operation.signal);
      if (active !== operation) return;
      const plan = chunkMaterials(materials);
      if (!plan.totalChunks) {
        throw new MaterialImportError(
          'EMPTY_MATERIAL',
          materials.some(({ warnings }) => warnings.includes('scanned_pdf_detected'))
            ? 'PDF 未检测到可用文本，可能是扫描件。请转成图片后使用视觉模型。'
            : '资料中没有可整理的内容。',
        );
      }
      // Copy only public task options. API configuration is resolved at request time.
      const { quizMode } = options;
      active = undefined;
      await save({
        schemaVersion: 1, promptVersion: MATERIAL_PROMPT_VERSION, id: crypto.randomUUID(),
        options: { scope: options.scope, title, outputs, quizMode }, plan, status: 'ready', segments: [],
        warnings: materials.flatMap(({ fileName, warnings }) => warnings.map((code) => ({ fileName, code }))),
        createdAt: Date.now(), updatedAt: Date.now(), completedChunks: 0,
      });
    } catch (error) {
      if (active === operation) publish(reset('idle', failure(error)));
    } finally {
      if (active === operation) active = undefined;
    }
  }

  async function run(allowed: MaterialTaskStatus[]) {
    if (active || !task || !allowed.includes(task.status)) return;
    if (task.promptVersion !== MATERIAL_PROMPT_VERSION) {
      throw new MaterialImportError('PROMPT_VERSION_CHANGED', '资料整理模板已更新，请重新创建任务。');
    }
    const operation = new AbortController();
    active = operation;
    const { signal } = operation;
    const onOffline = () => {
      const running = task;
      if (active !== operation || running?.status !== 'running') return;
      stopActive();
      void save({
        ...running, status: 'interrupted', interruptedReason: 'network',
        lastError: { code: 'OFFLINE', message: '网络已断开，恢复网络后可以继续整理。' },
      });
    };
    const target = globalThis.window;
    target?.addEventListener('beforeunload', beforeUnload);
    target?.addEventListener('offline', onOffline);
    detachRunListeners = () => {
      target?.removeEventListener('beforeunload', beforeUnload);
      target?.removeEventListener('offline', onOffline);
    };

    async function executeStage(running: MaterialTaskCheckpoint, stage: MaterialTaskStage) {
      const index = running.completedChunks;
      const chunk = running.plan.chunks[index];
      const outline = running.outline;
      const prompt = stage === 'outline' ? buildOutlinePrompt(running.options.title, running.plan.chunks)
        : stage === 'quiz' ? buildQuizChunkPrompt(running.options.quizMode, chunk, outline)
        : buildNotesChunkPrompt(chunk, outline);
      const response = await request(prompt, running.options.scope, signal);
      signal.throwIfAborted();
      if (stage === 'outline') return { ...running, outline: readOutline(response) };

      const segments = [...running.segments];
      const segment = { ...segments[index] };
      if (stage === 'quiz') {
        segment.quiz = readQuiz(response, chunk, `${running.id}-${index + 1}`, running.options.quizMode, outline);
      } else segment.notes = readNotes(response, outline);
      segments[index] = segment;
      const stageCompleted = stage === 'notes' || !running.options.outputs.includes('notes');
      return { ...running, segments, completedChunks: index + Number(stageCompleted) };
    }

    let attempt = 0;
    try {
      await save({ ...task, status: 'running', lastError: undefined, interruptedReason: undefined });
      if (globalThis.navigator?.onLine === false) onOffline();
      while (active === operation && task) {
        const running = task;
        const stage = nextStage(running);
        if (!stage) {
          await save({ ...running, status: 'completed' });
          return;
        }
        attempt++;
        showTask(running, attempt);
        const updated = await executeStage(running, stage).catch(async (error: unknown) => {
          if (signal.aborted) throw error;
          if (attempt >= MAX_ATTEMPTS || interruption(error)) throw error;
          await delay(retryDelayMs * 2 ** (attempt - 1), signal);
          return null;
        });
        if (active !== operation) return;
        if (updated) {
          await save(updated);
          attempt = 0;
        }
      }
    } catch (error) {
      if (active === operation && task) {
        const reason = interruption(error);
        await save({
          ...task, status: reason ? 'interrupted' : 'paused_error', interruptedReason: reason, lastError: failure(error),
        }, attempt);
      }
    } finally {
      if (active === operation) stopActive();
    }
  }

  async function abortTask(keepPartial: boolean) {
    if (!task && !active) return;
    const saved = task;
    stopActive();
    if (keepPartial && saved) {
      await save({ ...saved, status: 'aborted', interruptedReason: undefined, lastError: undefined });
    } else {
      task = undefined;
      const owner = scope;
      const pending = owner ? enqueue(() => persistence.clear(owner)) : undefined;
      publish(reset('aborted'));
      await pending;
    }
  }

  async function checkRecoverableTask(owner: PracticeScope): Promise<MaterialImportSnapshot | null> {
    if (owner === scope && (task || active)) return task ? snapshot : null;
    const previous = task;
    stopActive();
    if (previous?.status === 'running') {
      void enqueue(() => persistence.save({
        ...previous, status: 'interrupted', interruptedReason: 'scope_changed', updatedAt: Date.now(),
      }));
    }
    const version = ++scopeVersion;
    scope = owner;
    task = undefined;
    publish(reset('idle'));
    await writes;
    const restored = await persistence.load(owner);
    if (version !== scopeVersion || scope !== owner || task || active || !restored || restored.options.scope !== owner) {
      return null;
    }
    if (restored.status === 'running') {
      await save({ ...restored, status: 'interrupted', interruptedReason: 'reload' });
    } else {
      task = restored;
      showTask(restored);
    }
    return scope === owner ? snapshot : null;
  }

  async function discardTask() {
    stopActive();
    task = undefined;
    scopeVersion++;
    const owner = scope;
    const pending = owner ? enqueue(() => persistence.clear(owner)) : undefined;
    publish(reset('idle'));
    await pending;
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    prepareTask: (files: readonly MaterialFile[], options: MaterialTaskOptions) =>
      prepare(files.length, options, (signal) => parseMaterials(files, signal)),
    prepareParsedTask: (materials: readonly ParsedMaterial[], options: MaterialTaskOptions) =>
      prepare(materials.length, options, async () => materials),
    startTask: () => run(['ready']),
    retryFailedChunk: () => run(['paused_error']),
    resumeTask: () => run(['interrupted', 'aborted']),
    abortTask,
    checkRecoverableTask,
    discardTask,
    async markImported() {
      if (task && (task.status === 'completed' || task.status === 'aborted')) await discardTask();
    },
    getResult(): MaterialImportResult {
      return task ? buildResult(task.options, task.segments, task.outline, task.createdAt) : {};
    },
  };
}

export type MaterialImportStore = ReturnType<typeof createMaterialImportStore>;
export const materialImportStore = createMaterialImportStore({ persistence: materialTaskPersistence });
