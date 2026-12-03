import { isAccountPracticeScope, type PracticeScope } from '../../core/practiceScope';
import { queueCloudStudyNoteSave } from '../../services/cloudSync';
import type { ChapterMeta, Question } from '../../types/quiz';
import { computeV1BankCounts } from '../../utils/bankCatalog';
import { saveStudyNote, type StudyNoteInput } from '../../utils/useStudyNotes';
import type { BankRecord } from '../../utils/quizImportTypes';
import { readAccountStudyNote, writeAccountStudyNote } from '../../features/study-notes/studyNotesSyncStorage';
import { materialChapterKey } from '../../features/material-import/components/materialChapters';

export function appendMaterialQuestions(target: BankRecord, chapters: ChapterMeta[], questions: Question[]): BankRecord {
  const nextChapters = [...target.data.chapters];
  const names = new Map<string, number>();
  for (const chapter of nextChapters) {
    for (const label of [chapter.title, chapter.short]) {
      const key = materialChapterKey(label);
      const prior = names.get(key);
      names.set(key, prior === undefined || prior === chapter.id ? chapter.id : 0);
    }
  }

  let lastId = nextChapters.reduce((max, { id }) => Math.max(max, id), 0);
  for (const { chapter } of target.data.questions) lastId = Math.max(lastId, chapter);
  const chaptersById = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const remapped = new Map<number, number>();
  const existingIds = new Set(target.data.questions.map(({ id }) => id));
  const appended: Question[] = [];

  for (const question of questions) {
    if (existingIds.has(question.id)) continue;
    const chapter = chaptersById.get(question.chapter);
    if (!chapter) throw new Error('题目缺少章节，请重新生成资料。');
    const key = materialChapterKey(chapter.title);
    let id = remapped.get(chapter.id) || names.get(key);
    if (!id) {
      id = ++lastId;
      nextChapters.push({ ...chapter, id });
      names.set(key, id);
    }
    remapped.set(chapter.id, id);
    existingIds.add(question.id);
    appended.push({ ...question, chapter: id });
  }
  if (!appended.length) return target;
  const allQuestions = [...target.data.questions, ...appended];
  return {
    ...target,
    data: {
      ...target.data,
      chapters: nextChapters,
      questions: allQuestions,
      meta: { ...target.data.meta, counts: computeV1BankCounts(allQuestions) },
    },
  };
}

export function saveMaterialStudyNote(bankId: string, input: StudyNoteInput, scope: PracticeScope): void {
  const previous = isAccountPracticeScope(scope) ? readAccountStudyNote(scope, bankId) : null;
  const saved = saveStudyNote(bankId, input, scope);
  if (isAccountPracticeScope(scope)) {
    if (previous && previous.updatedAt >= saved.updatedAt) {
      writeAccountStudyNote(scope, { ...saved, updatedAt: previous.updatedAt + 1 });
    }
    queueCloudStudyNoteSave(scope, bankId);
  }
}
