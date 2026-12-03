import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Icon } from '../../../components/ui/Icons';
import { EASE_EXIT, SPRING_SNAPPY } from '../../../components/motion';
import type { MaterialImportSnapshot } from '../engine/materialImportStore';

export function BackgroundImportCapsule({ snapshot, hidden, summary, onOpen, onAbort }: {
  snapshot: MaterialImportSnapshot | null;
  hidden: boolean;
  summary: string;
  onOpen: () => void;
  onAbort: () => void;
}) {
  const reduced = useReducedMotion();
  const status = snapshot?.status;
  const running = status === 'running';
  const review = status === 'completed' || (status === 'aborted' && Boolean(summary));
  const pending = status === 'paused_error' || status === 'interrupted' || status === 'ready';
  const progress = snapshot && snapshot.totalChunks ? snapshot.completedChunks / snapshot.totalChunks : 0;
  let title = '整理已中断 · 点击处理';
  if (running && snapshot) title = `正在整理资料 · ${snapshot.completedChunks}/${snapshot.totalChunks} 段`;
  else if (status === 'ready') title = '资料已解析 · 点击继续';
  else if (review) title = `${status === 'aborted' ? '已保留整理结果' : '整理完成'} · ${summary || '无可入库内容'}`;
  return (
    <AnimatePresence>
      {!hidden && (running || review || pending) && (
        <motion.aside
          className="material-capsule" data-testid="bg-import-capsule"
          data-state={running ? 'running' : review ? 'completed' : 'interrupted'}
          aria-label="后台资料整理"
          initial={{ opacity: 0, y: 12, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, transition: EASE_EXIT }}
          transition={SPRING_SNAPPY}
        >
          <button type="button" className="material-capsule__main" onClick={onOpen}>
            <motion.span
              className="material-capsule__dot" aria-hidden="true"
              animate={running && !reduced ? { opacity: [1, 0.45, 1] } : { opacity: 1 }}
              transition={running && !reduced ? { duration: 1.8, repeat: Infinity } : undefined}
            />
            <span className="material-capsule__copy">
              <span role="status">{title}</span>
              {review && <small>点击审核入库</small>}
              {running && (
                <span
                  className="material-progress material-progress--compact" role="progressbar" aria-label="后台整理进度"
                  aria-valuenow={Math.round(progress * 100)}
                >
                  <motion.span initial={false} animate={{ scaleX: progress }} />
                </span>
              )}
            </span>
          </button>
          {running && (
            <button type="button" className="material-capsule__abort" aria-label="终止整理"
              data-testid="bg-capsule-abort-btn" onClick={onAbort}>
              <Icon name="x" size={16} />
            </button>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
