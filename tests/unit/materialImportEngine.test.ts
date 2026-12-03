import { IDBFactory } from 'fake-indexeddb';
import { expect, it, vi } from 'vitest';
import { createDefaultApiConfig, setCloudMemoryApiConfig } from '../../src/services/apiConfig';
import { LlmApiError } from '../../src/services/llmClient';
import {
  createMaterialImportStore, createTaskPersistence, type MaterialPrompt, type MaterialTaskOptions,
} from '../../src/features/material-import';

const options: MaterialTaskOptions = {
  scope: 'account:test', title: '复习', outputs: ['quiz', 'notes'], quizMode: 'generate',
};
const file = new File(['# 概念\n甲\n\n# 例子\n' + '乙。'.repeat(2050)], 'review.md');

function quizResponse(stem: string) {
  return JSON.stringify([{ type: 'boolean', stem, options: [], answer: true, analysis: '依据', chapter: '概念' }]);
}

function respond(prompt: MaterialPrompt) {
  const system = prompt[0].content;
  if (system.includes('制定共用目录')) return '{"chapters":["概念"]}';
  if (system.includes('只输出 JSON 数组')) return quizResponse(String(prompt[1].content).slice(-12));
  return '## 概念\n### 小节\n核心内容';
}

function task(request = vi.fn(async (prompt: MaterialPrompt) => respond(prompt)), factory = new IDBFactory()) {
  const persistence = createTaskPersistence(factory);
  return {
    store: createMaterialImportStore({ persistence, request, retryDelayMs: 0 }),
    persistence, request,
  };
}

it('awaits confirmation, makes both artifacts with the same chapters and deletes the checkpoint after import', async () => {
  const { store, persistence, request } = task();
  const statuses: string[] = [];
  const unsubscribe = store.subscribe(() => statuses.push(store.getSnapshot().status));
  expect(store.getSnapshot()).toBe(store.getSnapshot());
  expect(await persistence.has(options.scope)).toBe(false);
  await store.prepareTask([file], options);
  expect(store.getSnapshot().status).toBe('ready');
  expect(request).not.toHaveBeenCalled();
  await store.startTask();
  expect(statuses).toEqual(expect.arrayContaining(['parsing', 'ready', 'running', 'completed']));
  const { bank, studyNote } = store.getResult();
  expect(bank?.questions.length).toBe(store.getSnapshot().totalChunks);
  expect(studyNote?.outline.find(({ level }) => level === 2)?.title).toBe(bank?.chapters[0].title);
  expect(await persistence.load(options.scope)).toMatchObject({ status: 'completed' });
  expect(await persistence.has(options.scope)).toBe(true);
  expect(await persistence.has('account:another')).toBe(false);
  expect(persistence.getMode()).toBe('indexeddb');
  await store.markImported();
  expect(await persistence.load(options.scope)).toBeNull();
  expect(await persistence.has(options.scope)).toBe(false);
  unsubscribe();
});

it('retries a failed notes stage twice, resumes at that stage and preserves quizzes already generated', async () => {
  let shouldFail = true;
  const request = vi.fn(async (prompt: MaterialPrompt) => {
    if (shouldFail && prompt[0].content.includes('只输出 Markdown')) throw new Error('temporary');
    return respond(prompt);
  });
  const { store } = task(request);
  await store.prepareTask([file], options);
  await store.startTask();
  expect(store.getSnapshot()).toMatchObject({ status: 'paused_error', currentStage: 'notes', attempt: 3 });
  expect(store.getResult().bank?.questions).toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(5);
  shouldFail = false;
  await store.retryFailedChunk();
  expect(store.getSnapshot().status).toBe('completed');
  const stages = request.mock.calls.map(([prompt]) => prompt[0].content);
  expect(stages.filter((instruction) => instruction.includes('只输出 JSON 数组'))).toHaveLength(store.getSnapshot().totalChunks);
  expect(stages.filter((instruction) => instruction.includes('制定共用目录'))).toHaveLength(1);
});

it('cancels the active request and retains completed work when asked', async () => {
  let activeSignal: AbortSignal | undefined;
  const request = vi.fn(async (prompt: MaterialPrompt, _scope: string, signal: AbortSignal) => {
    if (prompt[0].content.includes('只输出 Markdown')) {
      activeSignal = signal;
      return new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }
    return respond(prompt);
  });
  const persistence = createTaskPersistence(new IDBFactory());
  const store = createMaterialImportStore({ persistence, request });
  await store.prepareTask([file], options);
  const run = store.startTask();
  await vi.waitFor(() => expect(activeSignal).toBeDefined());
  await store.abortTask(true);
  await run;
  expect(activeSignal?.aborted).toBe(true);
  expect(store.getSnapshot().status).toBe('aborted');
  expect(store.getResult().bank?.questions).toHaveLength(1);
  expect(await persistence.load(options.scope)).toMatchObject({ status: 'aborted' });
  await store.discardTask();
  expect(await persistence.load(options.scope)).toBeNull();
});

it('restores a stale running checkpoint without a request and resumes without regenerating earlier work', async () => {
  const factory = new IDBFactory();
  const first = task(vi.fn(async (prompt: MaterialPrompt) => {
    if (prompt[0].content.includes('只输出 Markdown')) throw new LlmApiError('NETWORK_OR_CORS', 'offline');
    return respond(prompt);
  }), factory);
  await first.store.prepareTask([file], options);
  await first.store.startTask();
  expect(first.store.getSnapshot()).toMatchObject({ status: 'interrupted', interruptedReason: 'network' });
  const saved = await first.persistence.load(options.scope);
  if (!saved) throw new Error('Missing test checkpoint');
  await first.persistence.save({ ...saved, status: 'running', interruptedReason: undefined });
  const next = task(undefined, factory);
  expect(await next.store.checkRecoverableTask('account:another')).toBeNull();
  expect(await next.store.checkRecoverableTask(options.scope)).toMatchObject({
    status: 'interrupted', interruptedReason: 'reload', currentStage: 'notes',
  });
  expect(next.request).not.toHaveBeenCalled();
  await next.store.resumeTask();
  expect(next.store.getSnapshot().status).toBe('completed');
  expect(next.request.mock.calls[0][0][0].content).toContain('只输出 Markdown');
});


it.each([
  ['authentication', 'UNAUTHORIZED', 401],
  ['quota', 'RATE_LIMITED', 429],
] as const)('saves a safe %s interruption without retrying the request', async (reason, code, status) => {
  const request = vi.fn(async () => { throw new LlmApiError(code, 'gateway echoed sk-test', status); });
  const { store, persistence } = task(request);
  await store.prepareTask([file], { ...options, apiKey: 'sk-test' } as MaterialTaskOptions);
  await store.startTask();
  expect(store.getSnapshot()).toMatchObject({ status: 'interrupted', interruptedReason: reason });
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(await persistence.load(options.scope))).not.toContain('sk-test');
});

it('clears in-memory artifacts immediately when switching accounts and does not overwrite recoverable work', async () => {
  const factory = new IDBFactory();
  const first = task(undefined, factory);
  await first.store.prepareTask([file], options);
  await first.store.startTask();
  expect(first.store.getResult().bank).toBeDefined();
  const switching = first.store.checkRecoverableTask('account:another');
  expect(first.store.getSnapshot()).toMatchObject({ status: 'idle', scope: 'account:another' });
  expect(first.store.getResult()).toEqual({});
  await switching;

  const next = task(undefined, factory);
  await expect(next.store.prepareTask([file], options)).rejects.toMatchObject({ code: 'TASK_ACTIVE' });
  expect(next.store.getSnapshot().status).toBe('completed');
  expect(next.request).not.toHaveBeenCalled();
});

it('uses a memory fallback and removes the checkpoint on abort without partial retention', async () => {
  const persistence = createTaskPersistence(null);
  let signal: AbortSignal | undefined;
  const request = vi.fn(async (_prompt: MaterialPrompt, _scope: string, current: AbortSignal) => {
    signal = current;
    return new Promise<string>((_resolve, reject) => {
      current.addEventListener('abort', () => reject(current.reason), { once: true });
    });
  });
  const store = createMaterialImportStore({ persistence, request });
  await store.prepareTask([file], options);
  expect(store.getSnapshot().storageMode).toBe('memory');
  const running = store.startTask();
  await vi.waitFor(() => expect(signal).toBeDefined());
  const beforeUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(beforeUnload);
  expect(beforeUnload.defaultPrevented).toBe(true);
  await store.abortTask(false);
  await running;
  const afterUnload = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(afterUnload);
  expect(afterUnload.defaultPrevented).toBe(false);
  expect(await persistence.load(options.scope)).toBeNull();
  expect(store.getResult()).toEqual({});
});

it('sends Vision parts through the configured OpenAI-compatible client without storing its key', async () => {
  const persistence = createTaskPersistence(new IDBFactory());
  const store = createMaterialImportStore({ persistence });
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ choices: [{ message: { content: quizResponse('附图题') } }] }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 400, height: 200, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect() {}, drawImage() {},
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AA==');
  setCloudMemoryApiConfig(options.scope, {
    ...createDefaultApiConfig(), baseUrl: 'https://model.example/v1', apiKey: 'test-vision-key', model: 'vision-test',
  });
  try {
    await store.prepareTask([new File(['image'], 'input.jpg')], { ...options, outputs: ['quiz'] });
    expect(fetchMock).not.toHaveBeenCalled();
    await store.startTask();
    expect(store.getSnapshot().status).toBe('completed');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://model.example/v1/chat/completions');
    expect(new Headers(init.headers).get('authorization')).toBe('Bearer test-vision-key');
    const payload = JSON.parse(String(init.body));
    expect(payload.model).toBe('vision-test');
    expect(payload.messages[1].content).toContainEqual({
      type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA==' },
    });
    expect(await persistence.load(options.scope)).not.toBeNull();
    expect(JSON.stringify(await persistence.load(options.scope))).not.toContain('test-vision-key');
  } finally {
    setCloudMemoryApiConfig(options.scope, null);
    vi.unstubAllGlobals();
  }
});
