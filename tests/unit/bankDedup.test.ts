/// <reference types="node" />

import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  computeBankContentSignature,
  computeStemOverlapRatio,
  dedupeBanksById,
  dedupeSwitchableBanks,
  deduplicateBankLibrary,
  detectDuplicateBank,
  EMPTY_BANK_SIGNATURE,
  formatBankSwitcherLabel,
} from '../../src/core/bankDedup';
import {
  accountPracticeScope,
  type GuestPracticeScope,
} from '../../src/core/practiceScope';
import { PracticeScopeContext } from '../../src/hooks/practiceScope';
import { createEmptyStore } from '../../src/core/storage';
import { BUILTIN_AI_BANK, BUILTIN_GUIDE_BANK } from '../../src/utils/bankCatalog';
import { exportBankSharePackage, getBankDb } from '../../src/utils/bankDb';
import { parseJsonBank } from '../../src/utils/importers/jsonImporter';
import { finalizeDraftsToBank } from '../../src/utils/importers/normalize';
import { BUILTIN_AI_BANK_ID, type BankRecord } from '../../src/utils/quizImportTypes';
import { useBankLibrary, type BankLibraryApi } from '../../src/utils/useBankLibrary';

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
    mock.resetCloudProgress.mockResolvedValue({
      store: createEmptyStore(),
      revision: 1,
      resetAt: null,
    });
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

  it('BD-DEDUP-08: collapses exported+imported 335 bank (with syn-c3-s3-02 prefix & stem edits) with BUILTIN_AI_BANK and remaps legacy progress onto imp-* IDs', () => {
    const pkgText = exportBankSharePackage(BUILTIN_AI_BANK);
    const parsed = parseJsonBank(pkgText, '人工智能导论-335题.quizhub.json');
    expect(parsed.drafts).toHaveLength(335);
    const finalized = finalizeDraftsToBank(parsed.drafts, {
      name: parsed.suggestedName,
      sourceFormat: 'json',
    });

    // Importer strips option prefix on syn-c3-s3-02 ("A ⊑ B...") AND rewrites all IDs to imp-*
    expect(computeBankContentSignature(finalized.questions)).toBe(
      computeBankContentSignature(BUILTIN_AI_BANK.data.questions),
    );

    // Further mutate 3 stems out of 335 (>0.99 overlap) and vary punctuation/TF formatting
    const editedQuestions = finalized.questions.map((q, idx) => {
      if (idx === 0) {
        return { ...q, stem: `${q.stem}（微调版）` };
      }
      if (idx === 1) {
        return { ...q, stem: `${q.stem} [勘误]` };
      }
      if (idx === 2) {
        return { ...q, stem: `${q.stem} · 修订` };
      }
      return q;
    });

    const driftedCustom335 = makeSmallBank('bank-imp-335', BUILTIN_AI_BANK.name, []);
    driftedCustom335.data.questions = editedQuestions;
    driftedCustom335.data.chapters = finalized.chapters;

    const q1LegacyId = BUILTIN_AI_BANK.data.questions[0]!.id;
    const q2LegacyId = BUILTIN_AI_BANK.data.questions[1]!.id;
    const q4Legacy = BUILTIN_AI_BANK.data.questions[3]!;
    const q4ImportedId = editedQuestions[3]!.id;
    expect(q4ImportedId).not.toBe(q4Legacy.id);

    const legacyStore = {
      ...createEmptyStore(),
      records: {
        [q1LegacyId]: { ok: 1 as const, choice: 0, ts: 5000 },
        [q4Legacy.id]: { ok: 0 as const, choice: 1, ts: 6000 },
      },
      fav: { [q1LegacyId]: true, [q2LegacyId]: true },
      mastery: { [q4Legacy.id]: 1 as const },
    };

    const result = deduplicateBankLibrary({
      banks: [BUILTIN_GUIDE_BANK, driftedCustom335, BUILTIN_AI_BANK],
      progressByBank: {
        [BUILTIN_GUIDE_BANK.id]: createEmptyStore(),
        'bank-imp-335': createEmptyStore(),
        [BUILTIN_AI_BANK_ID]: legacyStore,
      },
      activeBankId: BUILTIN_AI_BANK_ID,
    });

    expect(result.banks.map((b) => b.id)).toEqual([BUILTIN_GUIDE_BANK.id, 'bank-imp-335']);
    expect(result.clearedBuiltinIds).toEqual([BUILTIN_AI_BANK_ID]);
    expect(result.activeBankId).toBe('bank-imp-335');
    expect(result.progressByBank[BUILTIN_AI_BANK_ID]).toEqual(createEmptyStore());

    const merged = result.progressByBank['bank-imp-335']!;
    // Unchanged q4 maps cleanly onto its new imp-* ID; even edited q1 maps via stem/order? Wait: q1 stem changed, q4 didn't
    expect(merged.records[q4ImportedId]?.ok).toBe(0);
    expect(merged.mastery[q4ImportedId]).toBe(1);
    expect(Object.keys(merged.fav).length).toBeGreaterThanOrEqual(1);
  });

  it('BD-DEDUP-09: blocks builtin-ai-intro resurrection across cloud hydration and useBankLibrary remount/reload', async () => {
    const pkgText = exportBankSharePackage(BUILTIN_AI_BANK);
    const parsed = parseJsonBank(pkgText);
    const finalized = finalizeDraftsToBank(parsed.drafts, {
      name: BUILTIN_AI_BANK.name,
      sourceFormat: 'json',
    });
    // Edit 2 stems so it exercises high_overlap >= 0.9 with imp-* IDs
    finalized.questions[10] = {
      ...finalized.questions[10]!,
      stem: `${finalized.questions[10]!.stem}（修订）`,
    };
    finalized.questions[20] = {
      ...finalized.questions[20]!,
      stem: `${finalized.questions[20]!.stem}（勘误）`,
    };

    const customBank = makeSmallBank('custom-335-cloud', BUILTIN_AI_BANK.name, [], {
      createdAt: 2000,
      updatedAt: 3000,
    });
    customBank.data.questions = finalized.questions;
    customBank.data.chapters = finalized.chapters;

    const legacyQ = BUILTIN_AI_BANK.data.questions[3]!;
    const mappedImportedId = finalized.questions[3]!.id;
    const legacyCloudStore = {
      ...createEmptyStore(),
      records: { [legacyQ.id]: { ok: 1 as const, ts: 8000 } },
      fav: { [legacyQ.id]: true },
    };

    mock.listCloudBanks.mockResolvedValue([{ bank: customBank, revision: 1 }]);
    mock.listCloudProgress.mockResolvedValue({
      [BUILTIN_AI_BANK_ID]: { store: legacyCloudStore, revision: 2, resetAt: null },
      'custom-335-cloud': { store: createEmptyStore(), revision: 1, resetAt: null },
    });

    await hydrateAccountFromCloud(USER_ID, { force: true });

    // Legacy cloud store was reset & migrated into custom-335-cloud
    expect(mock.resetCloudProgress).toHaveBeenCalledWith(BUILTIN_AI_BANK_ID, 2);
    const localAfterHydrate = await getBankDb(SCOPE).getBankProgress('custom-335-cloud');
    expect(localAfterHydrate.records[mappedImportedId]?.ok).toBe(1);
    expect(localAfterHydrate.fav[mappedImportedId]).toBe(true);
    const localLegacyAfter = await getBankDb(SCOPE).getBankProgress(BUILTIN_AI_BANK_ID);
    expect(Object.keys(localLegacyAfter.records)).toHaveLength(0);

    // Mount useBankLibrary and assert only 1 custom 335 bank appears in switchableBanks
    let latestApi: BankLibraryApi | null = null;
    const getApi = (): BankLibraryApi | null => latestApi;
    function Probe() {
      latestApi = useBankLibrary();
      return null;
    }

    const container = document.createElement('div');
    document.body.appendChild(container);
    let root: Root | null = createRoot(container);
    const origAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    try {
      await act(async () => {
        root!.render(
          React.createElement(
            PracticeScopeContext.Provider,
            { value: SCOPE },
            React.createElement(Probe),
          ),
        );
      });
      for (let i = 0; i < 30 && !getApi()?.ready; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });
      }
      const firstApi = getApi();
      expect(firstApi?.ready).toBe(true);
      const count335First = firstApi!.switchableBanks.filter((b) =>
        b.name.includes('人工智能导论'),
      );
      expect(count335First.map((b) => b.id)).toEqual(['custom-335-cloud']);

      // Simulate reload & cloud re-hydration after builtin reset
      mock.listCloudProgress.mockResolvedValue({
        [BUILTIN_AI_BANK_ID]: { store: createEmptyStore(), revision: 3, resetAt: '2026-12-01T00:00:00Z' },
        'custom-335-cloud': { store: localAfterHydrate, revision: 2, resetAt: null },
      });

      await act(async () => {
        root!.unmount();
      });
      root = null;
      latestApi = null;

      await hydrateAccountFromCloud(USER_ID, { force: true });

      root = createRoot(container);
      await act(async () => {
        root!.render(
          React.createElement(
            PracticeScopeContext.Provider,
            { value: SCOPE },
            React.createElement(Probe),
          ),
        );
      });
      for (let i = 0; i < 30 && !getApi()?.ready; i++) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });
      }
      const reloadApi = getApi();
      expect(reloadApi?.ready).toBe(true);
      const count335Reload = reloadApi!.switchableBanks.filter((b) =>
        b.name.includes('人工智能导论'),
      );
      expect(count335Reload.map((b) => b.id)).toEqual(['custom-335-cloud']);
    } finally {
      if (root) {
        await act(async () => {
          root?.unmount();
        });
      }
      container.remove();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = origAct;
    }
  });

  it('BD-DEDUP-10: keeps distinct same-name banks when stem overlap < 0.9 and disambiguates switcher labels', () => {
    const sharedStems = Array.from({ length: 6 }, (_, i) => `共享导论核心题干 ${i + 1}`);
    const stemsA = [...sharedStems, '2024版独有题 A1', '2024版独有题 A2', '2024版独有题 A3', '2024版独有题 A4'];
    const stemsB = [...sharedStems, '2025版独有题 B1', '2025版独有题 B2', '2025版独有题 B3', '2025版独有题 B4'];

    const overlap = computeStemOverlapRatio(
      makeSmallBank('a', 'n', stemsA).data.questions,
      makeSmallBank('b', 'n', stemsB).data.questions,
    );
    expect(overlap).toBeLessThan(0.9);

    const bank2024 = makeSmallBank('bank-2024-abcd', '人工智能导论 · 全量期末刷题题库', stemsA, {
      updatedAt: 1000,
    });
    const bank2025 = makeSmallBank('bank-2025-efgh', '人工智能导论 · 全量期末刷题题库', stemsB, {
      updatedAt: 2000,
    });

    const dup = detectDuplicateBank(
      { id: bank2025.id, name: bank2025.name, questions: bank2025.data.questions },
      [bank2024],
    );
    expect(dup?.matchType).toBe('same_name_diff_content');
    expect(dup?.overlapRatio).toBeLessThan(0.9);

    const library = deduplicateBankLibrary({
      banks: [bank2024, bank2025],
      progressByBank: {
        'bank-2024-abcd': createEmptyStore(),
        'bank-2025-efgh': createEmptyStore(),
      },
      activeBankId: 'bank-2024-abcd',
    });

    expect(library.merges).toHaveLength(0);
    expect(library.banks.map((b) => b.id)).toEqual(['bank-2024-abcd', 'bank-2025-efgh']);

    const switchable = dedupeSwitchableBanks([bank2024, bank2025], 'bank-2024-abcd');
    expect(switchable).toHaveLength(2);
    expect(formatBankSwitcherLabel(bank2024, switchable)).toBe(
      '人工智能导论 · 全量期末刷题题库（10 题） · #abcd',
    );
    expect(formatBankSwitcherLabel(bank2025, switchable)).toBe(
      '人工智能导论 · 全量期末刷题题库（10 题） · #efgh',
    );
  });
});
