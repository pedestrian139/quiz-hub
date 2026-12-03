import { formatElapsed, isObjectiveQuestion } from '../../core/questionUtils';
import { gradeObjectiveQuestion } from '../../core/quizEngine';
import type { ChapterMeta, Question, UserRecord, UserStore } from '../../types/quiz';

export const MOCK_EXAM_MIN_MINUTES = 5;
export const MOCK_EXAM_MAX_MINUTES = 180;
export const MOCK_EXAM_DEFAULT_MINUTES = 60;
export const MOCK_EXAM_DURATION_PRESETS = [30, 60, 90] as const;
export const MOCK_EXAM_LIMIT_PRESETS = [20, 50, 0] as const;

export interface MockExamConfig {
  durationMinutes: number;
  questionLimit: number;
}

export type MockExamDraftChoice = number | number[] | boolean;
export type CountdownUrgency = 'normal' | 'warning' | 'critical';

export interface ChapterDiagnosis {
  chapterId: number;
  title: string;
  shortTitle: string;
  totalCount: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  accuracyPct: number;
  wrongQuestionIds: string[];
}

export interface MockExamReportData {
  totalCount: number;
  answeredCount: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  accuracyPct: number;
  elapsedMs: number;
  elapsedFormatted: string;
  wrongQuestionIds: string[];
  chapters: ChapterDiagnosis[];
}

export function clampMockExamDuration(minutes: number): number {
  if (!Number.isFinite(minutes)) return MOCK_EXAM_DEFAULT_MINUTES;
  return Math.min(MOCK_EXAM_MAX_MINUTES, Math.max(MOCK_EXAM_MIN_MINUTES, Math.round(minutes)));
}

export function formatCountdown(remainingMs: number): string {
  const safeMs = Number.isFinite(remainingMs) && remainingMs > 0 ? remainingMs : 0;
  const totalSeconds = Math.ceil(safeMs / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function getCountdownUrgency(remainingMs: number): CountdownUrgency {
  const safeMs = Number.isFinite(remainingMs) ? remainingMs : 0;
  if (safeMs <= 60_000) return 'critical';
  if (safeMs < 5 * 60_000) return 'warning';
  return 'normal';
}

export function gradeMockExamDrafts(
  queue: readonly Question[],
  objectiveChoices: Record<string, MockExamDraftChoice>,
  subjectiveDrafts: Record<string, string>,
  ts: number = Date.now(),
): Record<string, UserRecord> {
  const answers: Record<string, UserRecord> = {};
  for (const q of queue) {
    if (isObjectiveQuestion(q.type)) {
      if (!Object.prototype.hasOwnProperty.call(objectiveChoices, q.id)) continue;
      const rawChoice = objectiveChoices[q.id];
      if (rawChoice === undefined) continue;
      if (q.type === 'multi' && (!Array.isArray(rawChoice) || rawChoice.length === 0)) continue;
      const { isCorrect } = gradeObjectiveQuestion(q, rawChoice);
      const normalizedChoice = Array.isArray(rawChoice)
        ? Array.from(new Set(rawChoice)).sort((a, b) => a - b)
        : rawChoice;
      answers[q.id] = {
        ok: isCorrect ? 1 : 0,
        choice: normalizedChoice,
        ts,
      };
    } else {
      const draft = (subjectiveDrafts[q.id] ?? '').trim();
      if (draft.length === 0) continue;
      // Subjective answers in blind mock exam require post-exam self/AI review, so include them in reviewable list.
      answers[q.id] = { ok: 0, ts };
    }
  }
  return answers;
}

export function buildMockExamReport(
  queue: readonly Question[],
  answers: Record<string, UserRecord>,
  elapsedMs: number,
  chapterById?: ReadonlyMap<number, ChapterMeta>,
): MockExamReportData {
  const totalCount = queue.length;
  let answeredCount = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  const wrongQuestionIds: string[] = [];

  const byChapter = new Map<
    number,
    {
      totalCount: number;
      answeredCount: number;
      correctCount: number;
      wrongCount: number;
      unansweredCount: number;
      wrongQuestionIds: string[];
    }
  >();

  for (const q of queue) {
    const chId = q.chapter;
    let bucket = byChapter.get(chId);
    if (!bucket) {
      bucket = {
        totalCount: 0,
        answeredCount: 0,
        correctCount: 0,
        wrongCount: 0,
        unansweredCount: 0,
        wrongQuestionIds: [],
      };
      byChapter.set(chId, bucket);
    }
    bucket.totalCount += 1;

    const rec = Object.prototype.hasOwnProperty.call(answers, q.id) ? answers[q.id] : undefined;
    if (!rec) {
      answeredCount += 0;
      unansweredCount += 1;
      wrongCount += 1;
      wrongQuestionIds.push(q.id);
      bucket.unansweredCount += 1;
      bucket.wrongCount += 1;
      bucket.wrongQuestionIds.push(q.id);
      continue;
    }

    answeredCount += 1;
    bucket.answeredCount += 1;
    if (rec.ok === 1) {
      correctCount += 1;
      bucket.correctCount += 1;
    } else {
      wrongCount += 1;
      wrongQuestionIds.push(q.id);
      bucket.wrongCount += 1;
      bucket.wrongQuestionIds.push(q.id);
    }
  }

  const chapters: ChapterDiagnosis[] = Array.from(byChapter.entries())
    .map(([chapterId, bucket]) => {
      const meta = chapterById?.get(chapterId);
      const accuracyPct =
        bucket.totalCount > 0 ? Math.round((bucket.correctCount / bucket.totalCount) * 100) : 0;
      return {
        chapterId,
        title: meta?.title || `第 ${chapterId} 章`,
        shortTitle: meta?.short || `第 ${chapterId} 章`,
        ...bucket,
        accuracyPct,
      };
    })
    .sort((a, b) => a.accuracyPct - b.accuracyPct || b.wrongCount - a.wrongCount || a.chapterId - b.chapterId);

  const accuracyPct = totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const safeElapsedMs = Number.isFinite(elapsedMs) && elapsedMs > 0 ? Math.floor(elapsedMs) : 0;

  return {
    totalCount,
    answeredCount,
    correctCount,
    wrongCount,
    unansweredCount,
    accuracyPct,
    elapsedMs: safeElapsedMs,
    elapsedFormatted: formatElapsed(safeElapsedMs),
    wrongQuestionIds,
    chapters,
  };
}

export function mergeMockWrongToStore(
  store: UserStore,
  wrongQuestions: readonly Question[],
  mockAnswers: Record<string, UserRecord>,
  ts: number = Date.now(),
): { store: UserStore; addedCount: number; alreadyInWrongCount: number } {
  const nextRecords: Record<string, UserRecord> = { ...store.records };
  const nextMastery = { ...store.mastery };
  let addedCount = 0;
  let alreadyInWrongCount = 0;

  for (const q of wrongQuestions) {
    if (nextRecords[q.id]?.ok === 0) {
      alreadyInWrongCount += 1;
      continue;
    }
    const prior = Object.prototype.hasOwnProperty.call(mockAnswers, q.id)
      ? mockAnswers[q.id]
      : undefined;
    nextRecords[q.id] = prior ? { ...prior, ok: 0, ts } : { ok: 0, ts };
    if (!isObjectiveQuestion(q.type) && nextMastery[q.id] === undefined) {
      nextMastery[q.id] = 0;
    }
    addedCount += 1;
  }

  const preservedAi =
    store.aiExplanations && Object.keys(store.aiExplanations).length > 0
      ? { aiExplanations: { ...store.aiExplanations } }
      : {};

  return {
    store: {
      records: nextRecords,
      fav: { ...store.fav },
      mastery: nextMastery,
      ...preservedAi,
    },
    addedCount,
    alreadyInWrongCount,
  };
}
