import { useEffect, useMemo, useState } from 'react';
import type { PracticeScope } from '../../../core/practiceScope';
import { requestOpenApiSettings } from '../../../services/apiConfig';
import { materialImportStore } from '../engine/materialImportStore';
import { BackgroundImportCapsule } from './BackgroundImportCapsule';
import { AbortConfirmModal, InterruptedTaskModal } from './MaterialTaskDialogs';
import { hasMaterialResult, materialResultSummary, useMaterialImport } from './useMaterialImport';
import './MaterialImport.css';

export function GlobalMaterialImport({ scope, importOpen, apiReady, abortRequest, onAbortRequest, onOpenMaterial }: {
  scope: PracticeScope;
  importOpen: boolean;
  apiReady: boolean;
  abortRequest: string | null;
  onAbortRequest: (id: string | null) => void;
  onOpenMaterial: () => void;
}) {
  const snapshot = useMaterialImport(scope);
  const [recoveredReady, setRecoveredReady] = useState<string>();
  const [dismissed, setDismissed] = useState(false);
  const [actionError, setActionError] = useState('');
  const result = useMemo(() => snapshot?.taskId ? materialImportStore.getResult() : {}, [snapshot]);
  const hasPartial = hasMaterialResult(result);

  useEffect(() => {
    let active = true;
    void materialImportStore.checkRecoverableTask(scope).then((restored) => {
      if (active && restored?.status === 'ready') setRecoveredReady(restored.taskId);
    }).catch(() => {
      if (active) setActionError('无法读取上次整理进度。');
    });
    return () => { active = false; };
  }, [scope]);

  const paused = snapshot?.status === 'paused_error' || snapshot?.status === 'interrupted';
  const recoverReady = snapshot?.status === 'ready' && snapshot.taskId === recoveredReady;
  const needsAttention = paused || recoverReady;
  const abortOpen = Boolean(abortRequest && snapshot?.taskId === abortRequest && snapshot.status === 'running');

  useEffect(() => {
    if (!needsAttention) {
      setDismissed(false);
      setActionError('');
    }
  }, [needsAttention]);

  useEffect(() => {
    if (abortRequest && !abortOpen) onAbortRequest(null);
  }, [abortOpen, abortRequest, onAbortRequest]);

  function resume() {
    if (!apiReady) {
      setActionError('请先在 API 设置中填写密钥和模型。');
      return;
    }
    const next = recoverReady ? materialImportStore.startTask() :
      snapshot?.status === 'paused_error' ? materialImportStore.retryFailedChunk() : materialImportStore.resumeTask();
    void next.catch((error: unknown) => {
      setActionError(error instanceof Error ? error.message : '无法恢复任务，请重试。');
    });
  }

  function stop(keepPartial: boolean) {
    onAbortRequest(null);
    void materialImportStore.abortTask(keepPartial);
    if (keepPartial) onOpenMaterial();
  }

  return (
    <>
      <BackgroundImportCapsule
        snapshot={snapshot} hidden={importOpen} summary={materialResultSummary(result)}
        extractedCount={result.bank?.questions.length ?? 0}
        onOpen={() => {
          if (needsAttention) setDismissed(false);
          else onOpenMaterial();
        }}
        onAbort={() => onAbortRequest(snapshot?.taskId ?? null)}
      />
      <AbortConfirmModal
        open={abortOpen} dismiss={() => onAbortRequest(null)} snapshot={snapshot}
        hasPartial={hasPartial} questionCount={result.bank?.questions.length ?? 0} onAbort={stop}
      />
      <InterruptedTaskModal
        open={needsAttention && !dismissed} dismiss={() => setDismissed(true)} snapshot={snapshot}
        hasPartial={hasPartial} actionError={actionError} onResume={resume}
        onKeep={() => stop(true)} onDiscard={() => { void materialImportStore.discardTask(); }}
        onSettings={() => { setDismissed(true); requestOpenApiSettings(); }}
      />
    </>
  );
}
