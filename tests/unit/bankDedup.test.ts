/// <reference types="node" />

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeBankContentSignature,
  dedupeBanksById,
  deduplicateBankLibrary,
  detectDuplicateBank,
  EMPTY_BANK_SIGNATURE,
} from '../../src/core/bankDedup';
import {
  accountPracticeScope,
  type GuestPracticeScope,
} from '../../src/core/practiceScope';
import { createEmptyStore } from '../../src/core/storage';
import { BUILTIN_AI_BANK, BUILTIN_GUIDE_BANK } from '../../src/utils/bankCatalog';
import { getBankDb } from '../../src/utils/bankDb';
import { BUILTIN_AI_BANK_ID, type BankRecord } from '../../src/utils/quizImportTypes';

const mock = vi.hoisted(() => ({
  listCloudBanks: vi.fn(),
  listCloudProgress: vi.fn(),
  restoreCloudApiConfig: vi.fn(),
  saveCloudApiConfig: vi.fn(),
  clearCloudApiConfig: vi.fn(),
  saveCloudBank: vi.fn(),
  deleteCloudBank: vi.fn(),
  loadCloudProgress: vi.fn(),
  saveCloudProgress: vi.fn(),
  resetCloudProgress: vi.fn(),
}));

vi.mock('../../src/services/db/client', () => ({
  isDatabaseConfigured: () => true,
  getDatabaseClient: vi.fn(),
  invokeDatabaseFunction: vi.fn(),
}));

vi.mock('../../src/services/db/cloudData', () => ({
  listCloudBanks: mock.listCloudBanks,
  listCloudProgress: mock.listCloudProgress,
  restoreCloudApiConfig: mock.restoreCloudApiConfig,
  saveCloudApiConfig: mock.saveCloudApiConfig,
  clearCloudApiConfig: mock.clearCloudApiConfig,
  saveCloudBank: mock.saveCloudBank,
  deleteCloudBank: mock.deleteCloudBank,
  loadCloudProgress: mock.loadCloudProgress,
  saveCloudProgress: mock.saveCloudProgress,
  resetCloudProgress: mock.resetCloudProgress,
}));

import {
  clearCloudSyncSession,
  hydrateAccountFromCloud,
  setCloudSyncDebounceMs,
} from '../../src/services/cloudSync';
import { adoptGuestData, readGuestData } from '../../src/services/db/guestData';

const USER_ID = 'user-dedup-test';
const SCOPE = accountPracticeScope(USER_ID);
const GUEST_SCOPE: GuestPracticeScope = 'guest:00000000-0000-4000-8000-000000000001';

function cloneAsCustomBank(
  id: string,
  name: string,
  source: BankRecord = BUILTIN_AI_BANK,
  overrides: Partial<BankRecord> = {},
): BankRecord {
  const data = structuredClone(source.data);
  data.meta.title = name;
  return {
    id,
    name,
    builtin: false,
    sourceFormat: 'json',
    createdAt: 1000,
    updatedAt: 1000,
    data,
    ...overrides,
  };
}

function makeSmallBank(
  id: string,
  name: string,
  stems: string[],
  overrides: Partial<BankRecord> = {},
): BankRecord {
  const questions = stems.map((stem, idx) => ({
    id: `${id}-q-${idx + 1}`,
    chapter: 1,
    type: 'choice' as const,
    stem,
    options: ['A. 正确项', 'B. 干扰项'],
    answer: 0,
    explain: `解析 ${idx + 1}`,
    source: {
      origin: 'comprehensive_bank' as const,
      file: 'test.json',
      ref: `q-${idx + 1}`,
    },
  }));
  return {
    id,
    name,
    builtin: false,
    sourceFormat: 'json',
    createdAt: 1000,
    updatedAt: 1000,
    data: {
      meta: {
        title: name,
        version: '2.0.0',
        generatedAt: '2026-12-01T00:00:00Z',
        counts: {
          total: questions.length,
          byType: { choice: questions.length, multi: 0, tf: 0, short: 0, analysis: 0 },
          byOrigin: {
            comprehensive_bank: questions.length,
            video_popup: 0,
            review_notes_synthesized: 0,
          },
        },
      },
      chapters: [{ id: 1, short: '第1章', title: '第1章' }],
      questions,
    },
    ...overrides,
  };
}

describe('bankDedup (content fingerprinting, clone deduplication, sync & migration)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('indexedDB', new IDBFactory());
    localStorage.clear();
    sessionStorage.clear();
    setCloudSyncDebounceMs(0);
    clearCloudSyncSession(USER_ID);

    mock.listCloudBanks.mockResolvedValue([]);
    mock.listCloudProgress.mockResolvedValue({});
    mock.restoreCloudApiConfig.mockResolvedValue(null);
    mock.deleteCloudBank.mockResolvedValue(undefined);
    mock.saveCloudBank.mockImplementation(async (bank: BankRecord, rev: number) => ({
      bank,
      revision: rev + 1,
    }));
    mock.saveCloudProgress.mockImplementation(async (_bankId: string, store, rev: number) => ({
      store,
      revision: rev + 1,
    }));
  });

  afterEach(() => {
    clearCloudSyncSession(USER_ID);
    getBankDb(SCOPE).closeQuizHubDb();
    getBankDb(GUEST_SCOPE).closeQuizHubDb();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('BD-DEDUP-01: computeBankContentSignature is order/id-invariant, handles empty banks, and detects content edits', () => {
    expect(computeBankContentSignature([])).toBe(EMPTY_BANK_SIGNATURE);

    const sigOriginal = computeBankContentSignature(BUILTIN_AI_BANK.data.questions);
    expect(sigOriginal).not.toBe(EMPTY_BANK_SIGNATURE);

    // Reversed question order and rewritten question IDs + chapter metadata -> identical signature
    const reordered = [...BUILTIN_AI_BANK.data.questions]
      .reverse()
      .map((q, index) => ({
        ...q,
        id: `rewritten-${index}`,
        chapter: 99,
        chapterTitle: '重命名章节',
        explain: '完全不同的解析不应影响题库内容指纹',
      }));
    expect(computeBankContentSignature(reordered)).toBe(sigOriginal);

    // Mutate one question stem -> signature changes
    const editedStem = structuredClone(BUILTIN_AI_BANK.data.questions);
    editedStem[0] = { ...editedStem[0]!, stem: `${editedStem[0]!.stem}（修订）` };
    expect(computeBankContentSignature(editedStem)).not.toBe(sigOriginal);

    // Mutate one answer -> signature changes
    const editedAnswer = structuredClone(BUILTIN_AI_BANK.data.questions);
    editedAnswer[0] = { ...editedAnswer[0]!, answer: 'ZZZZ-DIFF' };
    expect(computeBankContentSignature(editedAnswer)).not.toBe(sigOriginal);
  });

  it('BD-DEDUP-02: detectDuplicateBank handles same_id, exact_content, same_name_diff_content, null, and empty banks', () => {
    const bankA = cloneAsCustomBank('bank-a', '人工智能导论（335题）');
    const bankEmpty = makeSmallBank('bank-empty', '空题库模板', []);
    const existing = [BUILTIN_GUIDE_BANK, bankA, bankEmpty];

    // 1. same_id
    const sameIdMatch = detectDuplicateBank(
      { id: 'bank-a', name: '改名后', questions: bankA.data.questions },
      existing,
    );
    expect(sameIdMatch?.matchType).toBe('same_id');
    expect(sameIdMatch?.existingBank.id).toBe('bank-a');
    expect(sameIdMatch?.overlapRatio).toBe(1);

    // 2. exact_content with different id and even slightly different name spacing/case
    const exactMatch = detectDuplicateBank(
      { id: 'bank-b', name: 'AI导论导入副本', questions: [...bankA.data.questions].reverse() },
      existing,
    );
    expect(exactMatch?.matchType).toBe('exact_content');
    expect(exactMatch?.existingBank.id).toBe('bank-a');
    expect(exactMatch?.overlapRatio).toBe(1);

    // 3. same_name_diff_content
    const diffContent = makeSmallBank('bank-c', '  人工智能导论（335题） ', ['全新题干 A', '全新题干 B']);
    const sameNameMatch = detectDuplicateBank(
      { id: diffContent.id, name: diffContent.name, questions: diffContent.data.questions },
      existing,
    );
    expect(sameNameMatch?.matchType).toBe('same_name_diff_content');
    expect(sameNameMatch?.existingBank.id).toBe('bank-a');
    expect(sameNameMatch?.overlapRatio).toBe(0);

    // 4. empty bank candidate never collides by content with existing empty bank
    const emptyCandidateMatch = detectDuplicateBank(
      { id: 'bank-empty-2', name: '另一个空题库', questions: [] },
      existing,
    );
    expect(emptyCandidateMatch).toBeNull();

    // 5. distinct bank -> null
    const distinct = makeSmallBank('bank-distinct', '操作系统期末', ['什么是进程调度？']);
    expect(
      detectDuplicateBank(
        { id: distinct.id, name: distinct.name, questions: distinct.data.questions },
        existing,
      ),
    ).toBeNull();
  });

  it('BD-DEDUP-03: dedupeBanksById removes identical IDs while preferring newer/richer bank', () => {
    const olderEmpty = makeSmallBank('dup-id', '旧空版本', [], { updatedAt: 100 });
    const newerFull = makeSmallBank('dup-id', '新完整版本', ['题1', '题2'], { updatedAt: 200 });
    const other = makeSmallBank('other-id', '其他题库', ['题3'], { updatedAt: 150 });

    const deduped = dedupeBanksById([olderEmpty, other, newerFull]);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((b) => b.id)).toEqual(['dup-id', 'other-id']);
    expect(deduped[0]!.name).toBe('新完整版本');
    expect(deduped[0]!.data.questions).toHaveLength(2);
  });

  it('BD-DEDUP-04: deduplicateBankLibrary collapses 335-question clones cleanly and keeps same-name different-content banks', () => {
    const firstQId = BUILTIN_AI_BANK.data.questions[0]!.id;
    const secondQId = BUILTIN_AI_BANK.data.questions[1]!.id;

    const cloneWithProgress = cloneAsCustomBank('bank-custom-1', '人工智能导论', BUILTIN_AI_BANK, {
      createdAt: 1000,
      updatedAt: 2000,
    });
    const cloneWithAiNote = cloneAsCustomBank('bank-custom-2', '人工智能导论', BUILTIN_AI_BANK, {
      createdAt: 1500,
      updatedAt: 2500,
    });
    (cloneWithAiNote.data.questions[0] as { aiAnalysis?: string }).aiAnalysis = 'AI 深度解析正文';

    const sameNameDiff = makeSmallBank('bank-diff-content', '人工智能导论', ['完全不同的新题目'], {
      updatedAt: 3000,
    });

    const store1 = {
      ...createEmptyStore(),
      records: { [firstQId]: { ok: 1 as const, ts: 5000 } },
      fav: { [firstQId]: true },
    };
    const store2 = {
      ...createEmptyStore(),
      records: { [secondQId]: { ok: 0 as const, ts: 6000 } },
      mastery: { [secondQId]: 1 as const },
    };

    const result = deduplicateBankLibrary({
      banks: [cloneWithProgress, cloneWithAiNote, sameNameDiff],
      progressByBank: {
        'bank-custom-1': store1,
        'bank-custom-2': store2,
        'bank-diff-content': createEmptyStore(),
      },
      activeBankId: 'bank-custom-2',
    });

    // Only 2 banks remain: merged 335-question bank + same-name-different-content bank
    expect(result.banks).toHaveLength(2);
    expect(result.merges).toHaveLength(1);
    const mergedPrimaryId = result.merges[0]!.primaryId;
    const removedCloneId = result.merges[0]!.removedIds[0]!;
    expect(result.banks.map((b) => b.id)).toContain('bank-diff-content');
    expect(result.banks.map((b) => b.id)).not.toContain(removedCloneId);
    expect(result.activeBankId).toBe(mergedPrimaryId);

    // Merged store retains answers & fav & mastery from both clones
    const mergedStore = result.progressByBank[mergedPrimaryId]!;
    expect(mergedStore.records[firstQId]?.ok).toBe(1);
    expect(mergedStore.fav[firstQId]).toBe(true);
    expect(mergedStore.records[secondQId]?.ok).toBe(0);
    expect(mergedStore.mastery[secondQId]).toBe(1);

    // Merged bank preserves AI analysis from clone-2
    const primaryBank = result.banks.find((b) => b.id === mergedPrimaryId)!;
    expect((primaryBank.data.questions[0] as { aiAnalysis?: string }).aiAnalysis).toBe('AI 深度解析正文');
  });

  it('BD-DEDUP-05: hydrateAccountFromCloud deduplicates cloned cloud banks, deletes clone remotely & locally, and preserves merged progress', async () => {
    const q1 = BUILTIN_AI_BANK.data.questions[0]!.id;
    const cloudPrimary = cloneAsCustomBank('cloud-ai-checked', '人工智能导论', BUILTIN_AI_BANK, {
      createdAt: 1000,
      updatedAt: 2000,
    });
    const cloudUncheckedClone = cloneAsCustomBank('cloud-ai-unchecked', '人工智能导论', BUILTIN_AI_BANK, {
      createdAt: 3000,
      updatedAt: 4000,
    });
    const progressStore = {
      ...createEmptyStore(),
      records: { [q1]: { ok: 1 as const, ts: 9000 } },
      fav: { [q1]: true },
    };

    await getBankDb(SCOPE).setActiveBankId('cloud-ai-unchecked');
    mock.listCloudBanks.mockResolvedValue([
      { bank: cloudPrimary, revision: 2 },
      { bank: cloudUncheckedClone, revision: 1 },
    ]);
    mock.listCloudProgress.mockResolvedValue({
      'cloud-ai-checked': { store: progressStore, revision: 3, resetAt: null },
      'cloud-ai-unchecked': { store: createEmptyStore(), revision: 1, resetAt: null },
    });

    await hydrateAccountFromCloud(USER_ID, { force: true });

    // Local IndexedDB only keeps the single primary 335-question bank
    const localBanks = await getBankDb(SCOPE).listCustomBanks();
    expect(localBanks.map((b) => b.id)).toEqual(['cloud-ai-checked']);

    // Cloud clone was deleted via deleteCloudBank
    expect(mock.deleteCloudBank).toHaveBeenCalledTimes(1);
    expect(mock.deleteCloudBank).toHaveBeenCalledWith('cloud-ai-unchecked', 1);

    // Active bank ID redirected from deleted clone to primary bank
    expect(await getBankDb(SCOPE).getActiveBankId()).toBe('cloud-ai-checked');

    // Progress preserved
    const savedProgress = await getBankDb(SCOPE).getBankProgress('cloud-ai-checked');
    expect(savedProgress.records[q1]?.ok).toBe(1);
    expect(savedProgress.fav[q1]).toBe(true);
  });

  it('BD-DEDUP-06: adoptGuestData merges guest bank clone & progress into existing account bank with identical content', async () => {
    const accountBank = cloneAsCustomBank('acc-ai-bank', '人工智能导论（账号版）', BUILTIN_AI_BANK, {
      updatedAt: 2000,
    });
    const guestClone = cloneAsCustomBank('guest-ai-bank', '人工智能导论（游客导入）', BUILTIN_AI_BANK, {
      updatedAt: 3000,
    });
    (guestClone.data.questions[0] as { aiAnalysis?: string }).aiAnalysis = '游客端缓存解析';

    const q1 = BUILTIN_AI_BANK.data.questions[0]!.id;
    const q2 = BUILTIN_AI_BANK.data.questions[1]!.id;

    const targetDb = getBankDb(SCOPE);
    await targetDb.saveCustomBank(accountBank);
    await targetDb.saveBankProgress('acc-ai-bank', {
      ...createEmptyStore(),
      records: { [q1]: { ok: 1 as const, ts: 1000 } },
    });

    const guestDb = getBankDb(GUEST_SCOPE);
    await guestDb.saveCustomBank(guestClone);
    await guestDb.saveBankProgress('guest-ai-bank', {
      ...createEmptyStore(),
      records: { [q2]: { ok: 1 as const, ts: 2000 } },
      fav: { [q2]: true },
    });

    const snapshot = await readGuestData(GUEST_SCOPE);
    await adoptGuestData(snapshot, GUEST_SCOPE, SCOPE);

    // No duplicate bank created in target account DB
    const targetBanks = await targetDb.listCustomBanks();
    expect(targetBanks.map((b) => b.id)).toEqual(['acc-ai-bank']);
    expect((targetBanks[0]!.data.questions[0] as { aiAnalysis?: string }).aiAnalysis).toBe(
      '游客端缓存解析',
    );

    // Guest progress merged into existing account bank ID
    const mergedProgress = await targetDb.getBankProgress('acc-ai-bank');
    expect(mergedProgress.records[q1]?.ok).toBe(1);
    expect(mergedProgress.records[q2]?.ok).toBe(1);
    expect(mergedProgress.fav[q2]).toBe(true);
  });

  it('BD-DEDUP-07: deduplicateBankLibrary merges legacy BUILTIN_AI_BANK into custom 335-question clone and redirects activeBankId', () => {
    const custom335 = cloneAsCustomBank('custom-335-id', '人工智能导论（335题）', BUILTIN_AI_BANK, {
      createdAt: 5000,
      updatedAt: 5000,
    });
    const q1 = BUILTIN_AI_BANK.data.questions[0]!.id;
    const legacyStore = {
      ...createEmptyStore(),
      records: { [q1]: { ok: 1 as const, ts: 12345 } },
      fav: { [q1]: true },
    };

    const withClone = deduplicateBankLibrary({
      banks: [custom335, BUILTIN_AI_BANK],
      progressByBank: {
        'custom-335-id': createEmptyStore(),
        [BUILTIN_AI_BANK_ID]: legacyStore,
      },
      activeBankId: BUILTIN_AI_BANK_ID,
    });

    expect(withClone.banks.map((b) => b.id)).toEqual(['custom-335-id']);
    expect(withClone.activeBankId).toBe('custom-335-id');
    expect(withClone.progressByBank['custom-335-id']!.records[q1]?.ok).toBe(1);
    expect(withClone.progressByBank['custom-335-id']!.fav[q1]).toBe(true);

    // Without custom 335 clone, BUILTIN_AI_BANK stays available
    const legacyOnly = deduplicateBankLibrary({
      banks: [BUILTIN_GUIDE_BANK, BUILTIN_AI_BANK],
      progressByBank: {
        [BUILTIN_GUIDE_BANK.id]: createEmptyStore(),
        [BUILTIN_AI_BANK_ID]: legacyStore,
      },
      activeBankId: BUILTIN_AI_BANK_ID,
    });
    expect(legacyOnly.banks.map((b) => b.id)).toEqual([BUILTIN_GUIDE_BANK.id, BUILTIN_AI_BANK_ID]);
    expect(legacyOnly.activeBankId).toBe(BUILTIN_AI_BANK_ID);
  });
});
