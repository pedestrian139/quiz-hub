import { useMemo } from 'react';
import { getOriginLabel } from '../../core/questionUtils';
import type { QuestionOrigin } from '../../types/quiz';
import type { BankViewModel } from '../../utils/bankCatalog';
import type { QuizHomeFilters } from '../../pages/QuizHome';
import { ChapterFilter } from './ChapterFilter';
import { FluidSelect, type FluidOption } from './FluidSelect';
import { defaultWorkbenchFilters, hasWorkbenchFilters } from './workbenchFilters';

const origins: readonly QuestionOrigin[] = ['comprehensive_bank', 'video_popup', 'review_notes_synthesized'];
const amounts: readonly FluidOption<QuizHomeFilters['count']>[] = [
  { value: 10, label: '10 题 / 组' }, { value: 20, label: '20 题 / 组' },
  { value: 30, label: '30 题 / 组' }, { value: 0, label: '全部题目' },
];
const order: readonly FluidOption<QuizHomeFilters['order']>[] = [
  { value: 'random', label: '随机乱序' }, { value: 'seq', label: '顺序刷题' },
];

export function WorkbenchFilterBar({ viewModel, filters, onChange, matchingCount }: {
  viewModel: BankViewModel;
  filters: QuizHomeFilters;
  onChange: (filters: QuizHomeFilters) => void;
  matchingCount: number;
}) {
  const { chapters, allChapterIds, questions, counts } = viewModel;
  const chapterCounts = useMemo(() => {
    const totals = new Map<number, number>();
    for (const question of questions) {
      if (filters.origin === 'all' || question.source.origin === filters.origin) {
        totals.set(question.chapter, (totals.get(question.chapter) ?? 0) + 1);
      }
    }
    return totals;
  }, [questions, filters.origin]);
  const sources: FluidOption<QuizHomeFilters['origin']>[] = [
    { value: 'all', label: '全部来源', count: counts.total },
    ...origins.map((origin) => ({ value: origin, label: getOriginLabel(origin), count: counts.byOrigin[origin] })),
  ];
  const reset = () => onChange(defaultWorkbenchFilters(allChapterIds));

  return (
    <>
      <div className="workbench-filters" data-testid="workbench-filters">
        <div className="workbench-filters__controls">
          <ChapterFilter chapters={chapters} selection={filters.chapters} onChange={(ids) => onChange({ ...filters, chapters: ids })} counts={chapterCounts} matchingCount={matchingCount} />
          <FluidSelect testId="filter-origin" label="题目来源" value={filters.origin} options={sources} onChange={(origin) => onChange({ ...filters, origin })} />
          <FluidSelect testId="filter-count" label="单次题量" value={filters.count} options={amounts} onChange={(count) => onChange({ ...filters, count })} />
          <FluidSelect testId="filter-order" label="出题顺序" value={filters.order} options={order} onChange={(nextOrder) => onChange({ ...filters, order: nextOrder })} />
        </div>
        <div className="workbench-filters__summary">
          <span aria-live="polite">匹配 <strong>{matchingCount}</strong> 题</span>
          {hasWorkbenchFilters(filters, allChapterIds) && <button type="button" onClick={reset}>重置</button>}
        </div>
      </div>
      {matchingCount === 0 && (
        <div className="workbench-filters__empty" role="status">
          <span>当前筛选范围暂无匹配题目</span>
          <button type="button" onClick={reset}>重置筛选</button>
        </div>
      )}
    </>
  );
}
