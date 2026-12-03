// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyQuestionEditToBankData,
  resolveChapterInput,
  validateQuestionEdit,
  type QuestionEditPatch,
} from '../../src/core/questionEdit';
import { createEmptyStore } from '../../src/core/storage';
import {
  accountPracticeScope,
  LEGACY_GUEST_SCOPE,
  type PracticeScope,
} from '../../src/core/practiceScope';
import { PracticeScopeContext } from '../../src/hooks/practiceScope';
import * as cloudSync from '../../src/services/cloudSync';
import type { BankData, ChapterMeta, Question } from '../../src/types/quiz';
import { closeQuizHubDb, resetFallbackMemoryDb } from '../../src/utils/bankDb';
import { BUILTIN_GUIDE_BANK_ID } from '../../src/utils/quizImportTypes';
import { useBankLibrary, type BankLibraryApi } from '../../src/utils/useBankLibrary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function createSampleBankData(): BankData {
  const chapters: ChapterMeta[] = [
    { id: 1, short: '离散基础', title: '第 1 章 离散数学基础' },
    { id: 2, short: '微积分', title: '第 2 章 极限与微积分' },
  ];
  const questions: Question[] = [
    {
      id: 'q-choice-1',
      type: 'choice',
      chapter: 1,
      stem: '原题干：已知集合 $A = \\{1, 2\\}$，求 $|A|$。',
      options: ['1', '2', '3', '4'],
      answer: 1,
      explain: '原始单选解析',
      explanation: '原始单选解析',
      source: { origin: 'comprehensive_bank', file: 'test.json', ref: 'C1' },
    },
    {
      id: 'q-multi-1',
      type: 'multi',
      chapter: 1,
      stem: '原多选题干：下列哪些数为偶数？',
      options: ['2', '3', '4', '5'],
      answer: [0, 2],
      explain: '原始多选解析',
      source: { origin: 'comprehensive_bank', file: 'test.json', ref: 'M1' },
    },
    {
      id: 'q-tf-1',
      type: 'tf',
      chapter: 2,
      stem: '原判断题干：$e^{i\\pi} + 1 = 0$。',
      answer: true,
      explain: '原始判断解析',
      source: { origin: 'comprehensive_bank', file: 'test.json', ref: 'T1' },
    },
    {
      id: 'q-short-1',
      type: 'short',
      chapter: 2,
      stem: '原简答题干：简述牛顿-莱布尼茨公式。',
      answer: '原参考答案内容',
      explain: '原始简答解析',
      source: { origin: 'comprehensive_bank', file: 'test.json', ref: 'S1' },
    },
  ];
  return {
    meta: {
      title: '单元测试题库',
      version: '2.0.0',
      generatedAt: '2026-12-01T00:00:00Z',
      counts: {
        total: questions.length,
        byType: { choice: 1, multi: 1, tf: 1, short: 1, analysis: 0 },
        byOrigin: { comprehensive_bank: 4, video_popup: 0, review_notes_synthesized: 0 },
      },
    },
    chapters,
    questions,
  };
}

async function mountBankLibrary(scope: PracticeScope): Promise<{
  getApi: () => BankLibraryApi;
  unmount: () => Promise<void>;
}> {
  let latestApi: BankLibraryApi | null = null;
  const readApi = (): BankLibraryApi | null => latestApi;
  function Probe() {
    latestApi = useBankLibrary();
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        PracticeScopeContext.Provider,
        { value: scope },
        React.createElement(Probe),
      ),
    );
  });

  // Wait for async IndexedDB hydration inside useBankLibrary
  for (let i = 0; i < 40; i += 1) {
    if (readApi()?.ready) break;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  expect(readApi()?.ready).toBe(true);

  return {
    getApi: () => readApi()!,
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('Phase 6C-2: questionEdit pure helpers & useBankLibrary persistence', () => {
  beforeEach(() => {
    closeQuizHubDb();
    resetFallbackMemoryDb();
    globalThis.indexedDB = new IDBFactory();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeQuizHubDb();
    resetFallbackMemoryDb();
    window.localStorage.clear();
  });

  it('validateQuestionEdit enforces non-empty stem, valid options, and type-safe answer across all question types', () => {
    expect(
      validateQuestionEdit(
        { type: 'choice' },
        { stem: '   ', options: ['A', 'B'], answer: 0, explanation: '' },
      ),
    ).toEqual({ valid: false, error: '题干不能为空' });

    expect(
      validateQuestionEdit(
        { type: 'choice' },
        { stem: '题干', options: ['A', '  '], answer: 0, explanation: '' },
      ),
    ).toEqual({ valid: false, error: '请填写完整的选项内容' });

    expect(
      validateQuestionEdit(
        { type: 'choice' },
        { stem: '题干', options: ['A', 'B'], answer: 5, explanation: '' },
      ),
    ).toEqual({ valid: false, error: '请选择一个正确选项' });

    expect(
      validateQuestionEdit(
        { type: 'multi' },
        { stem: '题干', options: ['A', 'B', 'C'], answer: [], explanation: '' },
      ),
    ).toEqual({ valid: false, error: '多选题请至少勾选一个正确选项' });

    expect(
      validateQuestionEdit(
        { type: 'tf' },
        { stem: '判断题', answer: 'true' as unknown as boolean, explanation: '' },
      ),
    ).toEqual({ valid: false, error: '请选择正确的判断结果' });

    expect(
      validateQuestionEdit(
        { type: 'short' },
        { stem: '简答题', answer: '   ', explanation: '' },
      ),
    ).toEqual({ valid: false, error: '正确答案不能为空' });

    expect(
      validateQuestionEdit(
        { type: 'analysis' },
        { stem: '分析题：$x^2 + y^2 = z^2$', answer: '勾股定理推导完成', explanation: '解析内容' },
      ),
    ).toEqual({ valid: true });
  });

  it('resolveChapterInput handles matching existing chapters, numbered chapters, custom chapters, and blank fallback', () => {
    const base: ChapterMeta[] = [
      { id: 1, short: '离散基础', title: '第 1 章 离散数学基础' },
      { id: 2, short: '微积分', title: '第 2 章 极限与微积分' },
    ];

    expect(resolveChapterInput(base, 1, '  ').chapterId).toBe(1);
    expect(resolveChapterInput(base, 1, '微积分')).toEqual({
      chapterId: 2,
      chapters: base,
    });
    expect(resolveChapterInput(base, 1, '第 2 章')).toEqual({
      chapterId: 2,
      chapters: base,
    });

    const numberedNew = resolveChapterInput(base, 1, '第 4 章 · 线性代数');
    expect(numberedNew.chapterId).toBe(4);
    expect(numberedNew.chapters.find((c) => c.id === 4)).toEqual({
      id: 4,
      short: '线性代数',
      title: '第 4 章 线性代数',
    });

    const labelNew = resolveChapterInput(base, 1, '概率论补充');
    expect(labelNew.chapterId).toBe(3);
    expect(labelNew.chapters.find((c) => c.id === 3)).toEqual({
      id: 3,
      short: '概率论补充',
      title: '概率论补充',
    });
  });

  it('applyQuestionEditToBankData updates choice/multi/tf/short in place, preserves LaTeX & sibling items, and rejects invalid/missing edits', () => {
    const bankData = createSampleBankData();

    // Update choice question with LaTeX and chapter switch
    const choiceEdited = applyQuestionEditToBankData(bankData, 'q-choice-1', {
      stem: '修正单选：已知 $\\int_0^1 x\\,dx = ?$',
      options: ['0', '$1/2$', '1', '2'],
      answer: 1,
      explanation: '幂函数积分公式：$\\int_0^1 x\\,dx = \\frac{1}{2}$。',
      chapterInput: '微积分',
    });
    expect(choiceEdited.question.stem).toBe('修正单选：已知 $\\int_0^1 x\\,dx = ?$');
    expect(choiceEdited.question.chapter).toBe(2);
    expect(choiceEdited.question.options).toEqual(['0', '$1/2$', '1', '2']);
    expect(choiceEdited.question.explain).toContain('\\frac{1}{2}');
    expect(choiceEdited.question.explanation).toBe(choiceEdited.question.explain);
    // Sibling untouched
    expect(choiceEdited.bankData.questions.find((q) => q.id === 'q-multi-1')).toEqual(
      bankData.questions[1],
    );

    // Multi dedupes and sorts answer indices
    const multiEdited = applyQuestionEditToBankData(choiceEdited.bankData, 'q-multi-1', {
      stem: '修正多选：',
      options: ['A', 'B', 'C', 'D'],
      answer: [3, 0, 3],
      explanation: '选 A 和 D',
    });
    expect(multiEdited.question.answer).toEqual([0, 3]);

    // TF answer update
    const tfEdited = applyQuestionEditToBankData(multiEdited.bankData, 'q-tf-1', {
      stem: '修正判断',
      answer: false,
      explanation: '判断错误',
    });
    expect(tfEdited.question.answer).toBe(false);

    // Short answer update
    const shortEdited = applyQuestionEditToBankData(tfEdited.bankData, 'q-short-1', {
      stem: '修正简答',
      answer: '新参考答案',
      explanation: '新解析',
    });
    expect(shortEdited.question.answer).toBe('新参考答案');
    expect(shortEdited.bankData.meta.counts.total).toBe(4);

    expect(() =>
      applyQuestionEditToBankData(bankData, 'non-existent-id', {
        stem: '有效题干',
        answer: 0,
        explanation: '',
      }),
    ).toThrow('题目已不存在');
  });

  it('useBankLibrary.updateQuestion persists custom bank edits across remount and queues cloud sync for signed-in users', async () => {
    const accountScope = accountPracticeScope('u-edit-test');
    const syncCreateSpy = vi
      .spyOn(cloudSync, 'syncCloudBankCreate')
      .mockResolvedValue(undefined);
    const queueCloudSpy = vi
      .spyOn(cloudSync, 'queueCloudBankUpdate')
      .mockImplementation(() => undefined);

    const sampleData = createSampleBankData();
    const mount1 = await mountBankLibrary(accountScope);
    let createdBankId = '';

    await act(async () => {
      const created = await mount1.getApi().importNewBank(
        {
          name: '云同步编辑测试题库',
          sourceFormat: 'json',
          chapters: sampleData.chapters,
          questions: sampleData.questions,
        },
        true,
      );
      createdBankId = created.id;
    });
    expect(syncCreateSpy).toHaveBeenCalledTimes(1);

    // Seed existing user answer progress to verify it stays intact after editing the question
    await act(async () => {
      mount1.getApi().storeApiFor(createdBankId).commit({
        ...createEmptyStore(),
        records: { 'q-choice-1': { ok: 0, choice: 0, ts: 123456 } },
      });
    });

    const patch: QuestionEditPatch = {
      stem: '云端纠错后的题干：$\\alpha + \\beta = \\pi$',
      options: ['错误项', '正确修正项', '干扰 C', '干扰 D'],
      answer: 1,
      explanation: '纠错后的最新解析',
      chapterInput: '微积分',
    };

    let updatedQ: Question | undefined;
    const readUpdatedQ = (): Question | undefined => updatedQ;
    await act(async () => {
      updatedQ = await mount1.getApi().updateQuestion(createdBankId, 'q-choice-1', patch);
    });
    expect(readUpdatedQ()?.answer).toBe(1);
    expect(queueCloudSpy).toHaveBeenCalledTimes(1);
    expect(queueCloudSpy.mock.calls[0]?.[0]).toEqual(accountScope);
    expect(queueCloudSpy.mock.calls[0]?.[1].id).toBe(createdBankId);

    const activeAfterEdit = mount1.getApi().switchableBanks.find((b) => b.id === createdBankId)!;
    const editedInMemory = activeAfterEdit.data.questions.find((q) => q.id === 'q-choice-1')!;
    expect(editedInMemory.stem).toBe(patch.stem);
    expect(editedInMemory.answer).toBe(1);
    expect(editedInMemory.chapter).toBe(2);
    expect(mount1.getApi().getProgressFor(createdBankId).records['q-choice-1']?.choice).toBe(0);

    await mount1.unmount();

    // Fresh remount must load edited question from IndexedDB
    const mount2 = await mountBankLibrary(accountScope);
    const reloadedBank = mount2.getApi().switchableBanks.find((b) => b.id === createdBankId)!;
    const reloadedQ = reloadedBank.data.questions.find((q) => q.id === 'q-choice-1')!;
    expect(reloadedQ.stem).toBe(patch.stem);
    expect(reloadedQ.options).toEqual(patch.options);
    expect(reloadedQ.answer).toBe(1);
    expect(reloadedQ.explain).toBe('纠错后的最新解析');
    await mount2.unmount();
  });

  it('useBankLibrary.updateQuestion stores scoped overrides for builtin banks and persists across remount', async () => {
    const guestScope = LEGACY_GUEST_SCOPE;
    const mount1 = await mountBankLibrary(guestScope);

    const guideBank = mount1.getApi().switchableBanks.find((b) => b.id === BUILTIN_GUIDE_BANK_ID)!;
    const firstQ = guideBank.data.questions[0]!;
    expect(firstQ).toBeDefined();

    await act(async () => {
      await mount1.getApi().updateQuestion(BUILTIN_GUIDE_BANK_ID, firstQ.id, {
        stem: '内置指南修订题干：$x^2$',
        options: firstQ.options ? [...firstQ.options] : undefined,
        answer: firstQ.answer,
        explanation: '内置指南补充解析',
      });
    });

    const updatedGuide = mount1.getApi().switchableBanks.find((b) => b.id === BUILTIN_GUIDE_BANK_ID)!;
    expect(updatedGuide.data.questions[0]!.stem).toBe('内置指南修订题干：$x^2$');
    expect(updatedGuide.data.questions[0]!.explain).toBe('内置指南补充解析');
    await mount1.unmount();

    const mount2 = await mountBankLibrary(guestScope);
    const reloadedGuide = mount2.getApi().switchableBanks.find((b) => b.id === BUILTIN_GUIDE_BANK_ID)!;
    expect(reloadedGuide.data.questions[0]!.stem).toBe('内置指南修订题干：$x^2$');
    expect(reloadedGuide.data.questions[0]!.explain).toBe('内置指南补充解析');
    await mount2.unmount();
  });
});
