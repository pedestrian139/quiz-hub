import type { BankData, ChapterMeta, Question, QuestionType } from '../types/quiz';

export interface QuestionEditPatch {
  stem: string;
  options?: string[];
  answer: number | number[] | boolean | string;
  explanation: string;
  chapterInput?: string | number;
}

export type QuestionEditValidationResult =
  | { valid: true }
  | { valid: false; error: string };

export function validateQuestionEdit(
  question: Pick<Question, 'type'>,
  patch: QuestionEditPatch,
): QuestionEditValidationResult {
  if (!patch.stem || patch.stem.trim().length === 0) {
    return { valid: false, error: '题干不能为空' };
  }

  if (question.type === 'choice' || question.type === 'multi') {
    const opts = patch.options ?? [];
    if (opts.length < 2 || opts.some((opt) => opt.trim().length === 0)) {
      return { valid: false, error: '请填写完整的选项内容' };
    }
    if (question.type === 'choice') {
      if (
        typeof patch.answer !== 'number' ||
        !Number.isInteger(patch.answer) ||
        patch.answer < 0 ||
        patch.answer >= opts.length
      ) {
        return { valid: false, error: '请选择一个正确选项' };
      }
      return { valid: true };
    }
    if (
      !Array.isArray(patch.answer) ||
      patch.answer.length === 0 ||
      patch.answer.some(
        (idx) => typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= opts.length,
      )
    ) {
      return { valid: false, error: '多选题请至少勾选一个正确选项' };
    }
    return { valid: true };
  }

  if (question.type === 'tf') {
    if (typeof patch.answer !== 'boolean') {
      return { valid: false, error: '请选择正确的判断结果' };
    }
    return { valid: true };
  }

  if (typeof patch.answer !== 'string' || patch.answer.trim().length === 0) {
    return { valid: false, error: '正确答案不能为空' };
  }
  return { valid: true };
}

export function resolveChapterInput(
  chapters: readonly ChapterMeta[],
  currentChapter: number,
  chapterInput?: string | number,
): { chapterId: number; chapters: ChapterMeta[] } {
  const raw = typeof chapterInput === 'number' ? String(chapterInput) : (chapterInput ?? '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return { chapterId: currentChapter, chapters: [...chapters] };
  }

  const normalized = trimmed.toLowerCase();
  const exactMatch = chapters.find(
    (ch) => ch.short.trim().toLowerCase() === normalized || ch.title.trim().toLowerCase() === normalized,
  );
  if (exactMatch) {
    return { chapterId: exactMatch.id, chapters: [...chapters] };
  }

  const numMatch = trimmed.match(/^(?:第\s*)?(\d+)(?:\s*章(?:\s*[·:：\-]\s*(.+))?)?$/);
  if (numMatch) {
    const id = Number(numMatch[1]);
    if (Number.isInteger(id) && id > 0) {
      const byId = chapters.find((ch) => ch.id === id);
      if (byId) {
        return { chapterId: byId.id, chapters: [...chapters] };
      }
      const customLabel = (numMatch[2] ?? '').trim();
      const added: ChapterMeta = {
        id,
        short: customLabel || `第 ${id} 章`,
        title: customLabel ? `第 ${id} 章 ${customLabel}` : `第 ${id} 章`,
      };
      return {
        chapterId: id,
        chapters: [...chapters, added].sort((a, b) => a.id - b.id),
      };
    }
  }

  const nextId = chapters.reduce((max, ch) => Math.max(max, ch.id), 0) + 1;
  return {
    chapterId: nextId,
    chapters: [...chapters, { id: nextId, short: trimmed, title: trimmed }],
  };
}

function buildUpdatedMetaCounts(
  questions: readonly Question[],
  existingCounts: BankData['meta']['counts'],
): BankData['meta']['counts'] {
  const byType: Record<QuestionType, number> = {
    choice: 0,
    multi: 0,
    tf: 0,
    short: 0,
    analysis: 0,
  };
  for (const q of questions) {
    byType[q.type] += 1;
  }
  return {
    total: questions.length,
    byType,
    byOrigin: { ...existingCounts.byOrigin },
  };
}

export function applyQuestionEditToBankData(
  bankData: BankData,
  questionId: string,
  patch: QuestionEditPatch,
): { bankData: BankData; question: Question } {
  const target = bankData.questions.find((q) => q.id === questionId);
  if (!target) {
    throw new Error('题目已不存在。');
  }

  const validation = validateQuestionEdit(target, patch);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const resolvedChapter = resolveChapterInput(bankData.chapters, target.chapter, patch.chapterInput);
  const cleanExplain = patch.explanation.trim();

  let normalizedAnswer: Question['answer'];
  if (target.type === 'multi') {
    normalizedAnswer = Array.from(new Set(patch.answer as number[])).sort((a, b) => a - b);
  } else if (target.type === 'choice' || target.type === 'tf') {
    normalizedAnswer = patch.answer;
  } else {
    normalizedAnswer = (patch.answer as string).trim();
  }

  const updatedQuestion: Question = {
    ...target,
    chapter: resolvedChapter.chapterId,
    stem: patch.stem.trim(),
    ...(target.type === 'choice' || target.type === 'multi'
      ? { options: (patch.options ?? []).map((opt) => opt.trim()) }
      : {}),
    answer: normalizedAnswer,
    explain: cleanExplain,
    explanation: cleanExplain,
  };

  const nextQuestions = bankData.questions.map((q) => (q.id === questionId ? updatedQuestion : q));

  return {
    bankData: {
      ...bankData,
      meta: {
        ...bankData.meta,
        counts: buildUpdatedMetaCounts(nextQuestions, bankData.meta.counts),
      },
      chapters: resolvedChapter.chapters,
      questions: nextQuestions,
    },
    question: updatedQuestion,
  };
}
