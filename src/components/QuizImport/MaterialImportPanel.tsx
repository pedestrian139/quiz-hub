import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import type { PracticeScope } from '../../core/practiceScope';
import { materialImportStore } from '../../features/material-import/engine/materialImportStore';
import { chunkMaterials } from '../../features/material-import/parsers/chunkMaterials';
import { parseMaterial } from '../../features/material-import/parsers';
import type { MaterialOutput, ParsedMaterial, QuizMaterialMode } from '../../features/material-import/types';
import { hasMaterialResult, useMaterialImport } from '../../features/material-import/components/useMaterialImport';
import { requestOpenApiSettings } from '../../services/apiConfig';
import type { BankLibraryApi } from '../../utils/useBankLibrary';
import { Icon } from '../ui/Icons';
import { MaterialReview } from './MaterialReview';
import '../../features/material-import/components/MaterialImport.css';

const FORMATS = '.pptx,.docx,.pdf,.jpg,.jpeg,.png,.webp,.md,.markdown,.txt';

interface SelectedFile {
  id: string;
  file: File;
  parsed?: ParsedMaterial;
  error?: string;
}

function fileSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 ** 2).toFixed(1)} MB`;
}

export function MaterialImportPanel({ scope, apiReady, library, initialFiles, onReselect, onMinimize, onAbort, onImported }: {
  scope: PracticeScope;
  apiReady: boolean;
  library: BankLibraryApi;
  initialFiles?: readonly File[];
  onReselect?: () => void;
  onMinimize: () => void;
  onAbort: (taskId: string) => void;
  onImported: (name: string) => void;
}) {
  const snapshot = useMaterialImport(scope);
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [title, setTitle] = useState('');
  const [quiz, setQuiz] = useState(true);
  const [notes, setNotes] = useState(true);
  const [mode, setMode] = useState<QuizMaterialMode>('generate');
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const activeParsers = useRef(new Map<string, AbortController>());
  const parseQueue = useRef(Promise.resolve());
  const consumedInitialRef = useRef<readonly File[] | null>(null);

  useEffect(() => {
    const controllers = activeParsers.current;
    return () => { for (const controller of controllers.values()) controller.abort(); };
  }, []);

  function addFiles(list: FileList | readonly File[] | null) {
    if (!list?.length) return;
    setError('');
    const added = Array.from(list, (file) => ({ file, id: crypto.randomUUID() }));
    setFiles((current) => [...current, ...added]);
    for (const { file, id } of added) {
      const controller = new AbortController();
      activeParsers.current.set(id, controller);
      const { signal } = controller;
      parseQueue.current = parseQueue.current.then(async () => {
        try {
          signal.throwIfAborted();
          const parsed = await parseMaterial(file, signal);
          setFiles((current) => current.map((item) => item.id === id ? { ...item, parsed } : item));
        } catch (cause) {
          if (!signal.aborted) {
            const message = cause instanceof Error ? cause.message : '无法解析此文件。';
            setFiles((current) => current.map((item) => item.id === id ? { ...item, error: message } : item));
          }
        } finally {
          activeParsers.current.delete(id);
        }
      });
    }
  }

  function removeFile(id: string) {
    activeParsers.current.get(id)?.abort();
    setFiles((current) => current.filter((file) => file.id !== id));
  }

  const materials = useMemo(() => files.flatMap(({ parsed }) => parsed ? [parsed] : []), [files]);
  const plan = useMemo(() => chunkMaterials(materials), [materials]);
  const pending = files.some(({ parsed, error: fileError }) => !parsed && !fileError);
  const taskTitle = title.trim() || materials[0]?.fileName.replace(/\.[^.]+$/, '') || '复习资料';
  const status = snapshot?.status;
  const hasActiveTask = Boolean(
    snapshot &&
      snapshot.taskId &&
      (status === 'running' ||
        status === 'completed' ||
        status === 'aborted' ||
        status === 'paused_error' ||
        status === 'interrupted' ||
        status === 'ready'),
  );

  useEffect(() => {
    if (!initialFiles?.length || hasActiveTask || consumedInitialRef.current === initialFiles) {
      return;
    }
    consumedInitialRef.current = initialFiles;
    addFiles(initialFiles);
  }, [hasActiveTask, initialFiles]);

  const result = snapshot?.taskId && status !== 'ready' && status !== 'running' ? materialImportStore.getResult() : {};
  const scanning = materials.some(({ warnings }) => warnings.includes('scanned_pdf_detected'));

  async function start(event: FormEvent) {
    event.preventDefault();
    if (!apiReady || pending || !plan.totalChunks || (!quiz && !notes) || starting) return;
    setStarting(true);
    setError('');
    const outputs: MaterialOutput[] = [];
    if (quiz) outputs.push('quiz');
    if (notes) outputs.push('notes');
    try {
      await materialImportStore.prepareParsedTask(materials, { scope, title: taskTitle, outputs, quizMode: mode });
      const prepared = materialImportStore.getSnapshot();
      if (prepared.scope === scope && prepared.status === 'ready') {
        setFiles([]);
        await materialImportStore.startTask();
      } else if (prepared.scope === scope && prepared.lastError) {
        setError(prepared.lastError.message);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法开始整理，请重试。');
    } finally {
      setStarting(false);
    }
  }

  if (snapshot && status === 'running' && snapshot.taskId) {
    const currentTask = snapshot.taskId;
    const fraction = snapshot.totalChunks ? snapshot.completedChunks / snapshot.totalChunks : 0;
    return (
      <section className="material-workbench" data-testid="material-import-progress">
        <h3>正在整理资料</h3>
        <p role="status">{snapshot.options?.title} · 已完成 {snapshot.completedChunks}/{snapshot.totalChunks} 段</p>
        {snapshot.currentStage === 'outline' && <p>正在规划统一章节目录。</p>}
        {snapshot.attempt > 1 && <p>正在重试当前分段（第 {snapshot.attempt} 次尝试）。</p>}
        <div className="material-progress" role="progressbar" aria-label="资料整理进度" aria-valuenow={Math.round(fraction * 100)}>
          <motion.span initial={false} animate={{ scaleX: fraction }} />
        </div>
        <p>关闭导入台后，任务会在当前页面后台继续运行。</p>
        <div className="material-actions">
          <button type="button" className="material-button material-button--primary" onClick={onMinimize}>转入后台运行</button>
          <button type="button" className="material-button material-button--danger" onClick={() => onAbort(currentTask)}>终止整理</button>
        </div>
      </section>
    );
  }

  if (snapshot && (status === 'completed' || status === 'aborted') && snapshot.taskId) {
    if (hasMaterialResult(result)) {
      return (
        <MaterialReview key={snapshot.taskId} result={result} title={snapshot.options?.title ?? taskTitle}
          scope={scope} taskId={snapshot.taskId} library={library} onImported={onImported} />
      );
    }
    return (
      <section className="material-workbench">
        <h3>没有可入库的内容</h3>
        <p>如果资料没有原题，可以改用「按讲义出题」。</p>
        <button type="button" className="material-button" onClick={() => { void materialImportStore.discardTask(); }}>返回准备资料</button>
      </section>
    );
  }

  if (snapshot && (status === 'paused_error' || status === 'interrupted' || status === 'ready')) {
    const action = status === 'paused_error' ? materialImportStore.retryFailedChunk :
      status === 'interrupted' ? materialImportStore.resumeTask : materialImportStore.startTask;
    return (
      <section className="material-workbench">
        <h3>{status === 'ready' ? '资料已解析' : '整理停在断点'}</h3>
        <p>已完成 {snapshot.completedChunks}/{snapshot.totalChunks} 段。{snapshot.lastError?.message}</p>
        {error && <p className="material-warning" role="alert">{error}</p>}
        <div className="material-actions">
          <button type="button" className="material-button material-button--primary"
            onClick={() => {
              if (!apiReady) return requestOpenApiSettings();
              void action().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : '无法继续任务。'));
            }}>
            {status === 'ready' ? '开始后台整理' : '从断点继续'}
          </button>
          {hasMaterialResult(result) && <button type="button" className="material-button"
            onClick={() => { void materialImportStore.abortTask(true); }}>先保存已完成部分</button>}
          <button type="button" className="material-button material-button--danger"
            onClick={() => { void materialImportStore.discardTask(); }}>放弃此任务</button>
        </div>
      </section>
    );
  }

  return (
    <form className="material-workbench" onSubmit={(event) => { void start(event); }} data-testid="material-import-panel">
      <div className="material-workbench__head">
        {onReselect && (
          <button
            type="button"
            data-testid="import-reselect-btn"
            className="qi-btn qi-btn--sm qi-back-btn liquid-glass-pill"
            disabled={starting}
            onClick={() => {
              for (const controller of activeParsers.current.values()) controller.abort();
              activeParsers.current.clear();
              setFiles([]);
              setError('');
              onReselect();
            }}
          >
            <Icon name="arrowLeft" size={15} />
            <span>重新选择文件</span>
          </button>
        )}
        <h3>全格式资料 AI 整理</h3>
      </div>
      <div className="material-dropzone" data-dragging={dragOver || undefined}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !event.currentTarget.contains(next)) setDragOver(false);
        }}
        onDrop={(event) => { event.preventDefault(); setDragOver(false); addFiles(event.dataTransfer.files); }}>
        <Icon name="upload" size={24} />
        <button type="button" className="material-button" onClick={() => input.current?.click()}>选择资料文件</button>
        <p>或把资料拖到这里 · PPTX、Word、PDF、图片、Markdown、TXT</p>
        <input type="file" ref={input} accept={FORMATS} multiple hidden data-testid="material-file-input"
          onChange={(event) => { addFiles(event.currentTarget.files); event.currentTarget.value = ''; }} />
      </div>
      {files.length > 0 && (
        <ul className="material-file-list" aria-label="已选资料">
          {files.map(({ file, id, parsed, error: fileError }) => (
            <li key={id}>
              <div className="material-file-list__description">
                <strong>{file.name}</strong>
                <small>{file.name.split('.').at(-1)?.toUpperCase()} · {fileSize(file.size)}{!parsed && !fileError && ' · 解析中'}</small>
                {fileError && <p className="material-warning">{fileError}</p>}
              </div>
              <button type="button" className="material-button material-button--quiet"
                aria-label={`移除 ${file.name}`} onClick={() => removeFile(id)}><Icon name="x" size={16} /></button>
            </li>
          ))}
        </ul>
      )}
      <p className="material-estimate" role="status" data-testid="material-estimate">
        已解析 {materials.length} 份资料（约 {plan.totalChars.toLocaleString()} 字 / {plan.totalImages} 张图），预计分 {plan.totalChunks} 段调用 API。
        {plan.totalChunks > 0 && quiz && notes && <small>双产物会先规划共用目录，每段分别整理题库与手册。</small>}
      </p>
      {materials.some(({ requiresVision }) => requiresVision) && (
        <p className="material-warning">包含图片资料，请确认当前 API 模型支持视觉识别（Vision）。</p>
      )}
      {scanning && <p className="material-warning">检测到扫描件 PDF，建议截图后按图片上传。</p>}

      <label className="material-field">任务标题
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={taskTitle} maxLength={100} />
      </label>
      <fieldset>
        <legend>整理产物</legend>
        <label className="material-option"><input type="checkbox" checked={quiz} onChange={(event) => setQuiz(event.target.checked)} />整理为刷题题库</label>
        {quiz && (
          <>
            <div className="material-modes" role="group" aria-label="题库整理方式">
              <label><input name="material-mode" type="radio" checked={mode === 'extract'} onChange={() => setMode('extract')} />提取原题</label>
              <label><input name="material-mode" type="radio" checked={mode === 'generate'} onChange={() => setMode('generate')} />按讲义出题</label>
            </div>
            <p className="material-mode-hint" data-testid="material-mode-hint">
              资料含现成题目选「提取原题」，纯讲义 / PPT / 笔记选「按讲义出题」。
            </p>
          </>
        )}
        <label className="material-option"><input type="checkbox" checked={notes} onChange={(event) => setNotes(event.target.checked)} />同时整理为知识点手册</label>
        {notes && quiz && <small>与题库共用章节目录，支持手册内一键刷本章题。</small>}
      </fieldset>
      {!apiReady && <p className="material-warning">请先配置 API 密钥和模型，再开始后台整理。</p>}
      {error && <p className="material-warning" role="alert">{error}</p>}
      <div className="material-actions">
        <button type="submit" className="material-button material-button--primary"
          disabled={!apiReady || pending || !plan.totalChunks || (!quiz && !notes) || starting || status === 'parsing'}>
          开始后台整理
        </button>
        {!apiReady && <button type="button" className="material-button" onClick={requestOpenApiSettings}>前往 API 设置</button>}
      </div>
    </form>
  );
}
