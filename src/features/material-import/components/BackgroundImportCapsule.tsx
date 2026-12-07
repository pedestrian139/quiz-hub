import { DynamicIsland } from '../../../components/motion';
import type { MaterialImportSnapshot } from '../engine/materialImportStore';

function stageDescription(snapshot: MaterialImportSnapshot | null, running: boolean, review: boolean): string {
  if (review) {
    return snapshot?.status === 'aborted' ? '已保留整理草稿，点击可审核入库' : '整理完成，点击审核并导入题库';
  }
  if (!running) {
    if (snapshot?.status === 'ready') return '资料已分片解析就绪，等待继续';
    if (snapshot?.status === 'paused_error') return snapshot.lastError?.message || '请求暂歇，点击查看详情并重试';
    return '整理任务已暂停，可保留已提取内容或继续';
  }
  switch (snapshot?.currentStage) {
    case 'outline':
      return '提取文档目录结构与章节骨架';
    case 'notes':
      return '提炼核心知识点与概念手册';
    case 'quiz':
      return 'AI 拆解单选、多选与解析草稿';
    default:
      return '正在整理资料与题目结构…';
  }
}

export function BackgroundImportCapsule({ snapshot, hidden, summary, extractedCount = 0, onOpen, onAbort }: {
  snapshot: MaterialImportSnapshot | null;
  hidden: boolean;
  summary: string;
  extractedCount?: number;
  onOpen: () => void;
  onAbort: () => void;
}) {
  const status = snapshot?.status;
  const running = status === 'running';
  const review = status === 'completed' || (status === 'aborted' && Boolean(summary));
  const pending = status === 'paused_error' || status === 'interrupted' || status === 'ready';
  const visible = !hidden && (running || review || pending);
  const progress = snapshot && snapshot.totalChunks ? snapshot.completedChunks / snapshot.totalChunks : 0;
  const progressPercent = review ? 100 : Math.round(progress * 100);

  let title = '整理已中断 · 点击处理';
  if (running && snapshot) {
    title = `正在整理资料 · ${progressPercent}%`;
  } else if (status === 'ready') {
    title = '资料已解析 · 点击继续';
  } else if (review) {
    title = `${status === 'aborted' ? '已保留整理结果' : '整理完成'} · ${summary || '点击审核入库'}`;
  }

  const fileName = snapshot?.options?.title?.trim() || '后台资料整理';
  const stageLabel = stageDescription(snapshot, running, review);
  const metaLabel = extractedCount > 0
    ? `已提取 ${extractedCount} 道题`
    : `${snapshot?.completedChunks ?? 0} / ${snapshot?.totalChunks ?? 0} 分段`;

  return (
    <DynamicIsland
      visible={visible}
      state={running ? 'running' : review ? 'completed' : 'interrupted'}
      title={title}
      fileName={fileName}
      stageLabel={stageLabel}
      progressPercent={progressPercent}
      metaLabel={metaLabel}
      primaryActionLabel={review ? '点击审核' : pending ? '继续处理' : '查看详情'}
      onPrimaryAction={onOpen}
      onAbort={running ? onAbort : undefined}
    />
  );
}
