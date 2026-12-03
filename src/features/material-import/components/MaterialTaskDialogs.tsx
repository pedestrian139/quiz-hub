import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FluidModal, FluidModalSurface, useModalFocus } from '../../../components/motion';
import type { MaterialImportSnapshot } from '../engine/materialImportStore';

interface DialogProps {
  open: boolean;
  dismiss: () => void;
  snapshot: MaterialImportSnapshot | null;
}

function MaterialDialog({ open, dismiss, title, testId, children }: DialogProps & {
  title: string;
  testId: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const ref = useModalFocus(open);
  return createPortal(
    <FluidModal open={open} className="material-overlay" onClick={(event) => {
      if (event.target === event.currentTarget) dismiss();
    }}>
      <FluidModalSurface
        ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="material-dialog" data-testid={testId} onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          dismiss();
        }}
      >
        <h2 id={titleId}>{title}</h2>
        {children}
      </FluidModalSurface>
    </FluidModal>,
    document.body,
  );
}

export function AbortConfirmModal({ snapshot, hasPartial, questionCount, onAbort, ...props }: DialogProps & {
  hasPartial: boolean;
  questionCount: number;
  onAbort: (keepPartial: boolean) => void;
}) {
  return (
    <MaterialDialog {...props} snapshot={snapshot} title="终止资料整理？" testId="material-abort-dialog">
      <p className="material-warning">
        <strong>主动终止整理后，本次已调用 API 消耗的 Token 费用不返还。</strong>
      </p>
      <p>已完成 {snapshot?.completedChunks ?? 0}/{snapshot?.totalChunks ?? 0} 段{questionCount > 0 && `，暂存 ${questionCount} 道题`}。</p>
      <div className="material-actions">
        <button type="button" className="material-button material-button--primary" onClick={props.dismiss}>继续整理</button>
        {hasPartial && (
          <button type="button" className="material-button" onClick={() => onAbort(true)}>终止并保留已完成内容</button>
        )}
        <button type="button" className="material-button material-button--danger" onClick={() => onAbort(false)}>
          {hasPartial ? '彻底终止并丢弃' : '确认终止'}
        </button>
      </div>
    </MaterialDialog>
  );
}

const INTERRUPTED_TEXT = {
  reload: '上次整理因页面关闭或刷新而中止。',
  network: '模型接口暂时无法连接。',
  authentication: '模型接口鉴权失败，请检查 API 设置。',
  quota: '模型接口限流或额度不足。',
  scope_changed: '上次整理因切换账号而中止。',
};

export function InterruptedTaskModal({
  snapshot, hasPartial, onResume, onKeep, onDiscard, onSettings, actionError, ...props
}: DialogProps & {
  hasPartial: boolean;
  onResume: () => void;
  onKeep: () => void;
  onDiscard: () => void;
  onSettings: () => void;
  actionError: string;
}) {
  const ready = snapshot?.status === 'ready';
  const reason = snapshot?.interruptedReason;
  const description = snapshot?.lastError?.message ?? (reason ? INTERRUPTED_TEXT[reason] :
    ready ? '已找到上次解析完成、等待确认的资料。' : '上次整理未完成，可以从保存的进度继续。');
  return (
    <MaterialDialog {...props} snapshot={snapshot} title={ready ? '恢复资料整理' : '资料整理已中断'} testId="material-interrupted-dialog">
      <p>{description}</p>
      <p>
        {snapshot?.storageMode === 'memory' ? '已在当前页面暂存' : '已安全保存进度'} ·
        已完成 {snapshot?.completedChunks ?? 0}/{snapshot?.totalChunks ?? 0} 段。
      </p>
      {actionError && <p className="material-warning" role="alert">{actionError}</p>}
      <div className="material-actions">
        <button type="button" className="material-button material-button--primary" onClick={onResume}>
          {snapshot?.status === 'paused_error' ? '重试失败段' : ready ? '开始后台整理' : '从断点继续'}
        </button>
        {hasPartial && <button type="button" className="material-button" onClick={onKeep}>先保存已完成部分</button>}
        {(reason === 'authentication' || actionError) && (
          <button type="button" className="material-button" onClick={onSettings}>前往 API 设置</button>
        )}
        <button type="button" className="material-button material-button--danger" onClick={onDiscard}>放弃此任务</button>
        <button type="button" className="material-button material-button--quiet" onClick={props.dismiss}>稍后处理</button>
      </div>
    </MaterialDialog>
  );
}
