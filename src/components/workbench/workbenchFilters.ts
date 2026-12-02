import type { ChapterMeta, Question, QuestionType } from '../../types/quiz';
import type { FilterState } from '../../pages/quizTypes';

type WorkbenchFilters = Omit<FilterState, 'search'>;
export type FilterChapter = Pick<ChapterMeta, 'id' | 'short' | 'title'>;

export function defaultWorkbenchFilters(chapters: readonly number[]): WorkbenchFilters {
  return { chapters: [...chapters], origin: 'all', count: 20, order: 'random' };
}

export function hasWorkbenchFilters(filters: Omit<WorkbenchFilters, 'chapters'> & { chapters: readonly number[] }, chapters: readonly number[]): boolean {
  return filters.origin !== 'all' || filters.count !== 20 || filters.order !== 'random'
    || chapters.length !== filters.chapters.length || chapters.some((id) => !filters.chapters.includes(id));
}

export function chapterSelectionLabel(chapters: readonly FilterChapter[], selection: readonly number[]): string {
  const selected = chapters.filter(({ id }) => selection.includes(id));
  if (selected.length === chapters.length) return `全部章节 (${chapters.length})`;
  if (selected.length === 1) return selected[0].short || selected[0].title;
  return `已选 ${selected.length} / ${chapters.length} 章`;
}

export function invertChapters(chapters: readonly number[], selection: readonly number[]): number[] {
  const inverse = chapters.filter((id) => !selection.includes(id));
  return inverse.length ? inverse : [...selection];
}

export function matchingModes(
  questions: readonly { chapter: number; type: QuestionType; source: Pick<Question['source'], 'origin'> }[],
  filters: Pick<WorkbenchFilters, 'origin'> & { chapters: readonly number[] },
): Record<'all' | QuestionType, number> {
  const counts = { all: 0, choice: 0, multi: 0, tf: 0, short: 0, analysis: 0 };
  const chapters = new Set(filters.chapters);
  for (const question of questions) {
    if (!chapters.has(question.chapter)) continue;
    if (filters.origin !== 'all' && question.source.origin !== filters.origin) continue;
    counts.all += 1;
    counts[question.type] += 1;
  }
  return counts;
}
