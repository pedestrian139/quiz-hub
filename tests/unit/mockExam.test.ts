import { describe, expect, it } from 'vitest';
import {
  buildMockExamReport,
  clampMockExamDuration,
  formatCountdown,
  getCountdownUrgency,
  gradeMockExamDrafts,
  mergeMockWrongToStore,
} from '../../src/features/mock-exam';
import { createEmptyStore } from '../../src/core/storage';
import type { ChapterMeta, Question, UserRecord } from '../../src/types/quiz';

const SAMPLE_QUESTIONS: Question[] = [
  {
    id: 'm-ch1-1',
    type: 'choice',
    chapter: 1,
    stem: '第一章单选 1',
    options: ['A', 'B', 'C', 'D'],
    answer: 0,
    explain: '解析 1',
    source: { origin: 'comprehensive_bank', file: 'test', ref: 'c1-1' },
  },
  {
    id: 'm-ch1-2',
    type: 'tf',
    chapter: 1,
    stem: '第一章判断 2',
    answer: true,
    explain: '解析 2',
    source: { origin: 'comprehensive_bank', file: 'test', ref: 'c1-2' },
  },
  {
    id: 'm-ch2-1',
    type: 'choice',
    chapter: 2,
    stem: '第二章单选 1',
    options: ['A', 'B', 'C', 'D'],
    answer: 1,
    explain: '解析 3',
    source: { origin: 'comprehensive_bank', file: 'test', ref: 'c2-1' },
  },
  {
    id: 'm-ch2-2',
    type: 'multi',
    chapter: 2,
    stem: '第二章多选 2',
    options: ['A', 'B', 'C', 'D'],
    answer: [0, 2],
    explain: '解析 4',
    source: { origin: 'comprehensive_bank', file: 'test', ref: 'c2-2' },
  },
  {
    id: 'm-ch3-1',
    type: 'choice',
    chapter: 3,
    stem: '第三章单选 1',
    options: ['A', 'B', 'C', 'D'],
    answer: 2,
    explain: '解析 5',
    source: { origin: 'comprehensive_bank', file: 'test', ref: 'c3-1' },
  },
  {
    id: 'm-ch3-2',
    type: 'short',
    chapter: 3,
    stem: '第三章简答 2',
    answer: '参考要点',
    explain: '解析 6',
    source: { origin: 'comprehensive_bank', file: 'test', ref: 'c3-2' },
  },
];

const CHAPTER_META = new Map<number, ChapterMeta>([
  [1, { id: 1, short: '计算基础', title: '第一章 计算基础' }],
  [2, { id: 2, short: '数据结构', title: '第二章 数据结构' }],
  [3, { id: 3, short: '搜索策略', title: '第三章 搜索策略' }],
]);

describe('Mock Exam pure engine (Phase 6C-1)', () => {
  it('ME-01: clamps duration to 5..180, formats countdown MM:SS, and classifies <5m warning & <=1m critical', () => {
    expect(clampMockExamDuration(Number.NaN)).toBe(60);
    expect(clampMockExamDuration(2)).toBe(5);
    expect(clampMockExamDuration(240)).toBe(180);
    expect(clampMockExamDuration(45.6)).toBe(46);

    expect(formatCountdown(60 * 60_000)).toBe('60:00');
    expect(formatCountdown(5 * 60_000 - 1)).toBe('05:00');
    expect(formatCountdown(4 * 60_000 + 1)).toBe('04:01');
    expect(formatCountdown(100)).toBe('00:01');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-5000)).toBe('00:00');

    expect(getCountdownUrgency(5 * 60_000)).toBe('normal');
    expect(getCountdownUrgency(5 * 60_000 - 1)).toBe('warning');
    expect(getCountdownUrgency(61_000)).toBe('warning');
    expect(getCountdownUrgency(60_000)).toBe('critical');
    expect(getCountdownUrgency(0)).toBe('critical');
  });

  it('ME-02: counts unanswered questions as wrong, computes total & per-chapter accuracy, and sorts weakest chapter first', () => {
    // Chapter 1: 2/2 correct -> 100%
    // Chapter 2: 1/2 correct (1 answered wrong) -> 50%
    // Chapter 3: 0/2 correct (m-ch3-1 unanswered -> counted as wrong, m-ch3-2 short draft -> 0) -> 0%
    const answers = gradeMockExamDrafts(
      SAMPLE_QUESTIONS,
      {
        'm-ch1-1': 0,
        'm-ch1-2': true,
        'm-ch2-1': 0, // wrong (answer is 1)
        'm-ch2-2': [0, 2],
        // m-ch3-1 left unanswered
      },
      {
        'm-ch3-2': '写了部分要点',
      },
      1000,
    );

    expect(Object.keys(answers)).toHaveLength(5);
    expect(answers['m-ch3-1']).toBeUndefined();

    const report = buildMockExamReport(SAMPLE_QUESTIONS, answers, 125_000, CHAPTER_META);

    expect(report.totalCount).toBe(6);
    expect(report.answeredCount).toBe(5);
    expect(report.unansweredCount).toBe(1);
    expect(report.correctCount).toBe(3);
    expect(report.wrongCount).toBe(3);
    expect(report.accuracyPct).toBe(50);
    expect(report.elapsedFormatted).toBe('2:05');
    expect(report.wrongQuestionIds).toEqual(['m-ch2-1', 'm-ch3-1', 'm-ch3-2']);

    // Weakest chapter sorted first: Chapter 3 (0%) -> Chapter 2 (50%) -> Chapter 1 (100%)
    expect(report.chapters.map((c) => [c.chapterId, c.accuracyPct, c.shortTitle])).toEqual([
      [3, 0, '搜索策略'],
      [2, 50, '数据结构'],
      [1, 100, '计算基础'],
    ]);
    expect(report.chapters[0]?.unansweredCount).toBe(1);
    expect(report.chapters[0]?.wrongCount).toBe(2);
  });

  it('ME-03: handles boundary cases (zero errors = 100%, all wrong/unanswered = 0%, empty queue)', () => {
    const objectiveOnly = SAMPLE_QUESTIONS.slice(0, 5);
    const allCorrectAnswers: Record<string, UserRecord> = {
      'm-ch1-1': { ok: 1, choice: 0, ts: 1 },
      'm-ch1-2': { ok: 1, choice: true, ts: 1 },
      'm-ch2-1': { ok: 1, choice: 1, ts: 1 },
      'm-ch2-2': { ok: 1, choice: [0, 2], ts: 1 },
      'm-ch3-1': { ok: 1, choice: 2, ts: 1 },
    };

    const perfectReport = buildMockExamReport(objectiveOnly, allCorrectAnswers, 60_000, CHAPTER_META);
    expect(perfectReport.accuracyPct).toBe(100);
    expect(perfectReport.wrongCount).toBe(0);
    expect(perfectReport.wrongQuestionIds).toEqual([]);
    expect(perfectReport.chapters.every((c) => c.accuracyPct === 100)).toBe(true);

    const allUnansweredReport = buildMockExamReport(objectiveOnly, {}, 10_000, CHAPTER_META);
    expect(allUnansweredReport.accuracyPct).toBe(0);
    expect(allUnansweredReport.answeredCount).toBe(0);
    expect(allUnansweredReport.unansweredCount).toBe(5);
    expect(allUnansweredReport.wrongCount).toBe(5);
    expect(allUnansweredReport.wrongQuestionIds).toHaveLength(5);

    const emptyReport = buildMockExamReport([], {}, 0, CHAPTER_META);
    expect(emptyReport.totalCount).toBe(0);
    expect(emptyReport.accuracyPct).toBe(0);
    expect(emptyReport.chapters).toEqual([]);
  });

  it('ME-04: mergeMockWrongToStore batch-adds wrong questions and deduplicates existing wrong-book entries', () => {
    const initial = createEmptyStore();
    initial.records['m-ch2-1'] = { ok: 0, choice: 3, ts: 500 }; // already in wrong book
    initial.fav['m-ch1-1'] = true;

    const wrongQuestions = [SAMPLE_QUESTIONS[2]!, SAMPLE_QUESTIONS[4]!, SAMPLE_QUESTIONS[5]!];
    const mockAnswers: Record<string, UserRecord> = {
      'm-ch2-1': { ok: 0, choice: 0, ts: 2000 },
      'm-ch3-2': { ok: 0, ts: 2000 },
      // m-ch3-1 was unanswered
    };

    const merged = mergeMockWrongToStore(initial, wrongQuestions, mockAnswers, 3000);
    expect(merged.addedCount).toBe(2);
    expect(merged.alreadyInWrongCount).toBe(1);
    // Existing wrong-book entry kept without duplicating/overwriting
    expect(merged.store.records['m-ch2-1']).toEqual({ ok: 0, choice: 3, ts: 500 });
    expect(merged.store.records['m-ch3-1']).toEqual({ ok: 0, ts: 3000 });
    expect(merged.store.records['m-ch3-2']).toEqual({ ok: 0, ts: 3000 });
    expect(merged.store.mastery['m-ch3-2']).toBe(0);
    expect(merged.store.fav['m-ch1-1']).toBe(true);
  });
});
