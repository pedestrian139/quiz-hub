import type { ChapterMeta, Question } from '../../../types/quiz';

export function materialChapterKey(label: string): string {
  return label.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

export function matchMaterialChapters(headings: readonly string[], chapters: readonly ChapterMeta[], questions: readonly Question[]) {
  const used = new Set(questions.map(({ chapter }) => chapter));
  return [...new Set(headings)].flatMap((label) => {
    const key = materialChapterKey(label);
    const matches = chapters.filter(({ id, title, short }) =>
      used.has(id) && [title, short].some((name) => materialChapterKey(name) === key));
    return matches.length === 1 ? [{ id: matches[0].id, label }] : [];
  });
}
