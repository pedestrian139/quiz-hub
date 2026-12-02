import { describe, expect, it } from 'vitest';
import {
  formatAnswerText,
  formatElapsed,
  getAccuracyTone,
  getOptionLabel,
  getOriginLabel,
  getQuestionAiExplanation,
  getTypeLabel,
  isObjectiveQuestion,
  sanitizeQuestionNote,
} from '../../src/core/questionUtils';
import type { Question, UserStore } from '../../src/types/quiz';
import { finalizeDraftsToBank } from '../../src/utils/importers/normalize';
import { MOCK_QUESTIONS } from './fixtures/mockBank';

describe('questionUtils', () => {
  it('QU-01: formatAnswerText handles all 5 question types and out-of-bounds options safely', () => {
    // choice normal
    expect(formatAnswerText(MOCK_QUESTIONS[0])).toBe('B. 1956年');

    // choice out-of-bounds option index
    const oobChoice: Question = {
      ...MOCK_QUESTIONS[0],
      options: ['仅一个选项'],
      answer: 3,
    };
    expect(formatAnswerText(oobChoice)).toBe('D');
    expect(formatAnswerText(oobChoice)).not.toContain('undefined');

    // multi unsorted & duplicate normalization
    const multiDup: Question = {
      ...MOCK_QUESTIONS[3],
      answer: [2, 0, 2],
    };
    expect(formatAnswerText(multiDup)).toBe('A、C');

    // tf true & false
    expect(formatAnswerText(MOCK_QUESTIONS[1])).toBe('正确');
    expect(formatAnswerText(MOCK_QUESTIONS[2])).toBe('错误');

    // short & analysis
    expect(formatAnswerText(MOCK_QUESTIONS[6])).toBe(MOCK_QUESTIONS[6].answer);
    expect(formatAnswerText(MOCK_QUESTIONS[9])).toBe(MOCK_QUESTIONS[9].answer);
  });

  it('QU-02: getTypeLabel maps all 5 QuestionType values', () => {
    expect(getTypeLabel('choice')).toBe('单选');
    expect(getTypeLabel('multi')).toBe('多选');
    expect(getTypeLabel('tf')).toBe('判断');
    expect(getTypeLabel('short')).toBe('简答');
    expect(getTypeLabel('analysis')).toBe('分析');
  });

  it('QU-03: getOriginLabel maps all 3 QuestionOrigin values', () => {
    expect(getOriginLabel('comprehensive_bank')).toBe('标准题库');
    expect(getOriginLabel('video_popup')).toBe('AI 洗题 / 精选');
    expect(getOriginLabel('review_notes_synthesized')).toBe('引导与提炼');
  });

  it('QU-04: getOptionLabel maps 0..25 to A..Z and safely handles >=26 and invalid indices', () => {
    expect(getOptionLabel(0)).toBe('A');
    expect(getOptionLabel(1)).toBe('B');
    expect(getOptionLabel(25)).toBe('Z');
    expect(getOptionLabel(26)).toBe('27');
    expect(getOptionLabel(-1)).toBe('?');
    expect(getOptionLabel(1.5)).toBe('?');
    expect(getOptionLabel(Number.NaN)).toBe('?');
  });

  it('QU-05: formatElapsed formats milliseconds to m:ss and clamps negative/NaN to 0:00', () => {
    expect(formatElapsed(-100)).toBe('0:00');
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(59999)).toBe('0:59');
    expect(formatElapsed(65000)).toBe('1:05');
    expect(formatElapsed(3661000)).toBe('61:01');
    expect(formatElapsed(Number.NaN)).toBe('0:00');
    expect(formatElapsed(Number.POSITIVE_INFINITY)).toBe('0:00');
  });

  it('QU-06: isObjectiveQuestion distinguishes objective vs subjective types', () => {
    expect(isObjectiveQuestion('choice')).toBe(true);
    expect(isObjectiveQuestion('multi')).toBe(true);
    expect(isObjectiveQuestion('tf')).toBe(true);
    expect(isObjectiveQuestion('short')).toBe(false);
    expect(isObjectiveQuestion('analysis')).toBe(false);
  });

  it('QU-07: getQuestionAiExplanation resolves store cache -> aiAnalysis -> explanation -> explain', () => {
    const baseQ: Question = {
      ...MOCK_QUESTIONS[0],
      explain: '原始解析',
      explanation: '规范解析',
      aiAnalysis: 'AI 深度解析',
    };
    const store: UserStore = {
      records: {},
      fav: {},
      mastery: {},
      aiExplanations: {
        [baseQ.id]: { content: '缓存 AI 解析', updatedAt: 1000 },
      },
    };

    expect(getQuestionAiExplanation(baseQ, store)).toBe('缓存 AI 解析');
    expect(getQuestionAiExplanation(baseQ)).toBe('AI 深度解析');
    expect(getQuestionAiExplanation({ ...baseQ, aiAnalysis: '   ' })).toBe('规范解析');
    expect(
      getQuestionAiExplanation({ ...baseQ, aiAnalysis: undefined, explanation: '' }),
    ).toBe('原始解析');
    expect(
      getQuestionAiExplanation({
        ...baseQ,
        aiAnalysis: undefined,
        explanation: undefined,
        explain: undefined as unknown as string,
      }),
    ).toBe('');
  });

  it('QU-08: getAccuracyTone classifies unanswered and 85/70/60 accuracy thresholds accurately', () => {
    expect(getAccuracyTone(null, 0)).toBe('empty');
    expect(getAccuracyTone(null, 5)).toBe('empty');
    expect(getAccuracyTone(0, 0)).toBe('empty');
    expect(getAccuracyTone(100, 0)).toBe('empty');

    expect(getAccuracyTone(0, 1)).toBe('low');
    expect(getAccuracyTone(50, 2)).toBe('low');
    expect(getAccuracyTone(59, 10)).toBe('low');

    expect(getAccuracyTone(60, 10)).toBe('fair');
    expect(getAccuracyTone(69, 10)).toBe('fair');

    expect(getAccuracyTone(70, 10)).toBe('good');
    expect(getAccuracyTone(84, 10)).toBe('good');

    expect(getAccuracyTone(85, 10)).toBe('excellent');
    expect(getAccuracyTone(100, 10)).toBe('excellent');
  });

  it('QU-09: sanitizeQuestionNote strips boilerplate import-channel notes and placeholders while keeping genuine teaching notes', () => {
    const dirtyNotes = [
      'JSON 导入',
      'json导入',
      '  JSON 导入  ',
      '来源格式：JSON 导入',
      '补充说明：Excel 导入',
      'CSV/TSV 导入',
      'Word 导入',
      'TXT 导入',
      '文本导入',
      'Markdown 导入',
      'MD 导入',
      'AI 洗题',
      'AI 智能洗题',
      'AI 洗题（含 AI 推断答案）',
      '批量导入',
      '手动导入',
      '手动录入',
      '本地导入',
      '文件导入',
      '内置题库',
      '默认题库',
      '无',
      '暂无',
      '暂无说明',
      'N/A',
      'null',
      'undefined',
      '',
      '   ',
      null,
      undefined,
    ];
    for (const note of dirtyNotes) {
      expect(sanitizeQuestionNote(note)).toBeNull();
    }

    expect(sanitizeQuestionNote('注意区分过拟合与欠拟合')).toBe('注意区分过拟合与欠拟合');
    expect(sanitizeQuestionNote('  详见教材 p.44 定理 2.1  ')).toBe('详见教材 p.44 定理 2.1');
    expect(sanitizeQuestionNote('题库原答案判定为对(t)；实际在技术伦理与安全上需审慎监管')).toBe(
      '题库原答案判定为对(t)；实际在技术伦理与安全上需审慎监管',
    );
  });

  it('QU-10: finalizeDraftsToBank never writes channel boilerplate into source.note while preserving real notes', () => {
    const bank = finalizeDraftsToBank(
      [
        {
          tempId: 'd1',
          sourceLoc: '第 1 项',
          sourceFormat: 'json',
          type: 'choice',
          chapter: 1,
          chapterName: '第 1 章',
          stem: 'JSON 渠道备注应被拦截？',
          options: ['正确', '错误'],
          answer: 0,
          rawAnswer: 'A',
          explain: '解析',
          keyPoints: [],
          tags: [],
          sourceRef: '#1',
          sourceNote: 'JSON 导入',
          issues: [],
          included: true,
        },
        {
          tempId: 'd2',
          sourceLoc: '第 2 项',
          sourceFormat: 'json',
          type: 'choice',
          chapter: 1,
          chapterName: '第 1 章',
          stem: '真实教学备注应保留？',
          options: ['正确', '错误'],
          answer: 0,
          rawAnswer: 'A',
          explain: '解析',
          keyPoints: [],
          tags: [],
          sourceRef: '#2',
          sourceNote: '注意边界条件推导（教材 p.44）',
          issues: [],
          included: true,
        },
      ],
      { name: '测试写入隔离', sourceFormat: 'json' },
    );

    expect(bank.questions[0]?.source.note).toBeUndefined();
    expect(bank.questions[1]?.source.note).toBe('注意边界条件推导（教材 p.44）');
  });
});
