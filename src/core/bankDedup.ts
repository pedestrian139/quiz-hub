import type { Question, UserStore } from '../types/quiz';
import { isStoreNonEmpty, mergeUserStores, sanitizeUserStore } from '../utils/bankDb';
import {
  BUILTIN_AI_BANK_ID,
  isBuiltinBankId,
  type BankRecord,
} from '../utils/quizImportTypes';

export const EMPTY_BANK_SIGNATURE = 'empty-bank';

export type DuplicateMatchType =
  | 'same_id'
  | 'exact_content'
  | 'same_name_diff_content';

export interface DuplicateBankMatch {
  matchType: DuplicateMatchType;
  existingBank: BankRecord;
  candidateSignature: string;
  existingSignature: string;
  overlapRatio: number;
}

export interface DuplicateDetectionCandidate {
  id?: string;
  name: string;
  questions: readonly Question[];
}

export interface BankMergePlan {
  primaryId: string;
  removedIds: string[];
  reason: 'same_id' | 'exact_content';
  signature: string;
}

export interface BankLibraryDeduplicationResult {
  banks: BankRecord[];
  progressByBank: Record<string, UserStore>;
  activeBankId: string;
  merges: BankMergePlan[];
  mergedBanksToSave: BankRecord[];
  changedBankIds: Set<string>;
}

/**
 * Normalize bank title for loose human-facing comparison.
 */
export function normalizeBankName(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Normalize question stem (collapse whitespace, unify full-width chars, lowercase).
 */
export function normalizeQuestionStem(stem: string): string {
  return stem
    .normalize('NFKC')
    .trim()
    .replace(/[\s\u3000]+/g, ' ')
    .toLowerCase();
}

function normalizeAnswerValue(answer: unknown): string {
  if (Array.isArray(answer)) {
    return answer
      .map((item) => normalizeQuestionStem(String(item)))
      .filter(Boolean)
      .sort()
      .join('|');
  }
  if (typeof answer === 'boolean') {
    return answer ? 'true' : 'false';
  }
  if (answer === null || answer === undefined) {
    return '';
  }
  return normalizeQuestionStem(String(answer));
}

function normalizeOptionsValue(options: unknown): string {
  if (!Array.isArray(options)) return '';
  return options
    .map((opt) => normalizeQuestionStem(String(opt)))
    .join('||');
}

/**
 * Build a deterministic, question-ID-independent content token for a question.
 */
export function buildQuestionContentToken(question: Question): string {
  const type = normalizeQuestionStem(String(question.type ?? ''));
  const stem = normalizeQuestionStem(String(question.stem ?? ''));
  const options = normalizeOptionsValue((question as { options?: unknown }).options);
  const answer = normalizeAnswerValue((question as { answer?: unknown }).answer);
  return `${type}::${stem}::${options}::${answer}`;
}

function fnv1aHex(input: string, seed = 0x811c9dc5): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Compute an order-independent, metadata-independent content signature for a bank.
 * Empty banks always return EMPTY_BANK_SIGNATURE so they are never conflated by content.
 */
export function computeBankContentSignature(questions: readonly Question[]): string {
  if (!questions || questions.length === 0) {
    return EMPTY_BANK_SIGNATURE;
  }
  const tokens = questions.map(buildQuestionContentToken).sort();
  const payload = `${tokens.length}#${tokens.join('\n')}`;
  const h1 = fnv1aHex(payload, 0x811c9dc5);
  const h2 = fnv1aHex(payload, 0x9e3779b1);
  return `v1:${tokens.length}:${h1}${h2}`;
}

function computeTokenOverlapRatio(
  leftQuestions: readonly Question[],
  rightQuestions: readonly Question[],
): number {
  if (leftQuestions.length === 0 || rightQuestions.length === 0) return 0;
  const leftSet = new Set(leftQuestions.map(buildQuestionContentToken));
  const rightSet = new Set(rightQuestions.map(buildQuestionContentToken));
  let intersection = 0;
  for (const token of leftSet) {
    if (rightSet.has(token)) {
      intersection += 1;
    }
  }
  const union = leftSet.size + rightSet.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Detect whether a candidate bank duplicates an existing bank in the library.
 * Priority:
 *  1. Same bank id (`same_id`)
 *  2. Exact question-content signature (`exact_content`, only for non-empty banks)
 *  3. Same normalized name with different content (`same_name_diff_content`)
 */
export function detectDuplicateBank(
  candidate: DuplicateDetectionCandidate,
  existingBanks: readonly BankRecord[],
): DuplicateBankMatch | null {
  const candidateSignature = computeBankContentSignature(candidate.questions);

  if (candidate.id) {
    const sameIdBank = existingBanks.find((bank) => bank.id === candidate.id);
    if (sameIdBank) {
      const existingSignature = computeBankContentSignature(sameIdBank.data.questions);
      const overlapRatio =
        candidateSignature !== EMPTY_BANK_SIGNATURE && candidateSignature === existingSignature
          ? 1
          : computeTokenOverlapRatio(candidate.questions, sameIdBank.data.questions);
      return {
        matchType: 'same_id',
        existingBank: sameIdBank,
        candidateSignature,
        existingSignature,
        overlapRatio,
      };
    }
  }

  if (candidateSignature !== EMPTY_BANK_SIGNATURE) {
    const exactMatch = existingBanks.find(
      (bank) => computeBankContentSignature(bank.data.questions) === candidateSignature,
    );
    if (exactMatch) {
      return {
        matchType: 'exact_content',
        existingBank: exactMatch,
        candidateSignature,
        existingSignature: candidateSignature,
        overlapRatio: 1,
      };
    }
  }

  const normalizedCandidateName = normalizeBankName(candidate.name);
  if (normalizedCandidateName) {
    const sameNameBank = existingBanks.find(
      (bank) => normalizeBankName(bank.name) === normalizedCandidateName,
    );
    if (sameNameBank) {
      const existingSignature = computeBankContentSignature(sameNameBank.data.questions);
      return {
        matchType: 'same_name_diff_content',
        existingBank: sameNameBank,
        candidateSignature,
        existingSignature,
        overlapRatio: computeTokenOverlapRatio(candidate.questions, sameNameBank.data.questions),
      };
    }
  }

  return null;
}

/**
 * Deduplicate a bank array strictly by `id`, preserving the richer/newer record if repeated.
 */
export function dedupeBanksById(banks: readonly BankRecord[]): BankRecord[] {
  const byId = new Map<string, BankRecord>();
  const order: string[] = [];

  for (const bank of banks) {
    if (!bank?.id) continue;
    const prev = byId.get(bank.id);
    if (!prev) {
      order.push(bank.id);
      byId.set(bank.id, bank);
      continue;
    }
    const prevScore = (prev.updatedAt ?? 0) * 1000 + prev.data.questions.length;
    const nextScore = (bank.updatedAt ?? 0) * 1000 + bank.data.questions.length;
    if (nextScore >= prevScore) {
      byId.set(bank.id, bank);
    }
  }

  return order.map((id) => byId.get(id)!);
}

/**
 * Merge two progress stores belonging to content-cloned banks without losing progress, notes, or AI cache.
 */
export function mergeClonedBankProgress(
  primaryStore: UserStore | undefined,
  cloneStore: UserStore | undefined,
): UserStore {
  const sanitizedPrimary = sanitizeUserStore(primaryStore);
  const sanitizedClone = sanitizeUserStore(cloneStore);
  return mergeUserStores(sanitizedPrimary, sanitizedClone);
}

type QuestionWithMeta = Question & {
  explanation?: string;
  aiAnalysis?: string;
};

function mergeQuestionTextField(primaryVal?: string, cloneVal?: string): string | undefined {
  const a = typeof primaryVal === 'string' ? primaryVal.trim() : '';
  const b = typeof cloneVal === 'string' ? cloneVal.trim() : '';
  if (!a && !b) return undefined;
  if (!a) return cloneVal;
  if (!b) return primaryVal;
  return b.length > a.length ? cloneVal : primaryVal;
}

/**
 * Merge question-level AI analyses & explanations from a cloned bank into the primary bank.
 * Returns `{ bank, changed }` where `changed` indicates whether the primary bank object received new data.
 */
export function mergeClonedBankAnalysis(
  primaryBank: BankRecord,
  cloneBank: BankRecord,
): { bank: BankRecord; changed: boolean } {
  const cloneById = new Map<string, QuestionWithMeta>();
  const cloneByToken = new Map<string, QuestionWithMeta>();

  for (const q of cloneBank.data.questions as QuestionWithMeta[]) {
    cloneById.set(q.id, q);
    cloneByToken.set(buildQuestionContentToken(q), q);
  }

  let anyChanged = false;
  const nextQuestions = (primaryBank.data.questions as QuestionWithMeta[]).map((q) => {
    const peer = cloneById.get(q.id) ?? cloneByToken.get(buildQuestionContentToken(q));
    if (!peer) return q;

    const nextExplain = mergeQuestionTextField(q.explain, peer.explain);
    const nextExplanation = mergeQuestionTextField(q.explanation, peer.explanation);
    const nextAiAnalysis = mergeQuestionTextField(q.aiAnalysis, peer.aiAnalysis);

    if (
      nextExplain === q.explain &&
      nextExplanation === q.explanation &&
      nextAiAnalysis === q.aiAnalysis
    ) {
      return q;
    }

    anyChanged = true;
    const updated: QuestionWithMeta = { ...q };
    if (nextExplain !== undefined) updated.explain = nextExplain;
    if (nextExplanation !== undefined) updated.explanation = nextExplanation;
    if (nextAiAnalysis !== undefined) updated.aiAnalysis = nextAiAnalysis;
    return updated;
  });

  if (!anyChanged) {
    return { bank: primaryBank, changed: false };
  }

  return {
    bank: {
      ...primaryBank,
      updatedAt: Math.max(primaryBank.updatedAt, cloneBank.updatedAt),
      data: {
        ...primaryBank.data,
        questions: nextQuestions,
      },
    },
    changed: true,
  };
}

interface RankedBankCandidate {
  bank: BankRecord;
  index: number;
  hasProgress: boolean;
  isBuiltin: boolean;
}

function choosePrimaryCandidate(
  candidates: RankedBankCandidate[],
  activeBankId: string,
): RankedBankCandidate {
  const sorted = [...candidates].sort((a, b) => {
    // 1. Custom banks always beat legacy/builtin clones (e.g. builtin-ai-intro vs custom 335-bank)
    if (a.isBuiltin !== b.isBuiltin) {
      return a.isBuiltin ? 1 : -1;
    }
    // 2. Non-empty progress beats empty progress
    if (a.hasProgress !== b.hasProgress) {
      return a.hasProgress ? -1 : 1;
    }
    // 3. Currently active bank beats inactive peers with equal status
    const aActive = a.bank.id === activeBankId;
    const bActive = b.bank.id === activeBankId;
    if (aActive !== bActive) {
      return aActive ? -1 : 1;
    }
    // 4. Older creation / more recently updated / deterministic lexical ID tie-breaker
    if (a.bank.updatedAt !== b.bank.updatedAt) {
      return b.bank.updatedAt - a.bank.updatedAt;
    }
    if (a.bank.createdAt !== b.bank.createdAt) {
      return a.bank.createdAt - b.bank.createdAt;
    }
    if (a.bank.id !== b.bank.id) {
      return a.bank.id < b.bank.id ? -1 : 1;
    }
    return a.index - b.index;
  });

  return sorted[0];
}

/**
 * Deduplicate a library of banks + progress stores cleanly:
 * - Same-ID banks are collapsed deterministically.
 * - Non-empty banks with identical content signatures are collapsed to one primary bank,
 *   merging progress and question AI analysis/explanations, and redirecting `activeBankId`.
 * - Same-name banks with different question content are NEVER merged.
 */
export function deduplicateBankLibrary(params: {
  banks: readonly BankRecord[];
  progressByBank: Readonly<Record<string, UserStore>>;
  activeBankId: string;
}): BankLibraryDeduplicationResult {
  const { banks, progressByBank, activeBankId } = params;
  const nextProgress: Record<string, UserStore> = { ...progressByBank };
  const merges: BankMergePlan[] = [];
  const mergedBanksToSave: BankRecord[] = [];
  const changedBankIds = new Set<string>();
  const redirectMap = new Map<string, string>();

  // Step 1: Collapse identical IDs first
  const byIdGroups = new Map<string, BankRecord[]>();
  const idOrder: string[] = [];
  for (const bank of banks) {
    if (!bank?.id) continue;
    const list = byIdGroups.get(bank.id);
    if (!list) {
      idOrder.push(bank.id);
      byIdGroups.set(bank.id, [bank]);
    } else {
      list.push(bank);
    }
  }

  const uniqueByIdBanks: BankRecord[] = [];
  for (const id of idOrder) {
    const group = byIdGroups.get(id)!;
    if (group.length === 1) {
      uniqueByIdBanks.push(group[0]);
      continue;
    }
    let primary = dedupeBanksById(group)[0];
    let savedAnalysis = false;
    for (const item of group) {
      if (item === primary) continue;
      const mergedAnalysis = mergeClonedBankAnalysis(primary, item);
      if (mergedAnalysis.changed) {
        primary = mergedAnalysis.bank;
        savedAnalysis = true;
      }
    }
    if (savedAnalysis) {
      mergedBanksToSave.push(primary);
      changedBankIds.add(primary.id);
    }
    merges.push({
      primaryId: primary.id,
      removedIds: [],
      reason: 'same_id',
      signature: computeBankContentSignature(primary.data.questions),
    });
    uniqueByIdBanks.push(primary);
  }

  // Step 2: Group non-empty banks by exact content signature
  const signatureGroups = new Map<string, RankedBankCandidate[]>();
  const singletonBanks: BankRecord[] = [];
  const positionOfPrimary = new Map<string, number>();

  uniqueByIdBanks.forEach((bank, index) => {
    const sig = computeBankContentSignature(bank.data.questions);
    if (sig === EMPTY_BANK_SIGNATURE) {
      singletonBanks.push(bank);
      positionOfPrimary.set(bank.id, index);
      return;
    }
    const store = nextProgress[bank.id];
    const candidate: RankedBankCandidate = {
      bank,
      index,
      hasProgress: Boolean(store && isStoreNonEmpty(sanitizeUserStore(store))),
      isBuiltin: bank.builtin || isBuiltinBankId(bank.id) || bank.id === BUILTIN_AI_BANK_ID,
    };
    const group = signatureGroups.get(sig);
    if (!group) {
      signatureGroups.set(sig, [candidate]);
    } else {
      group.push(candidate);
    }
  });

  const resolvedBanks: Array<{ bank: BankRecord; order: number }> = singletonBanks.map((bank) => ({
    bank,
    order: positionOfPrimary.get(bank.id) ?? 0,
  }));

  for (const [signature, group] of signatureGroups.entries()) {
    if (group.length === 1) {
      resolvedBanks.push({ bank: group[0].bank, order: group[0].index });
      continue;
    }

    const primaryCandidate = choosePrimaryCandidate(group, activeBankId);
    let primaryBank = primaryCandidate.bank;
    let primaryStore = nextProgress[primaryBank.id];
    let analysisUpdated = false;
    let progressUpdated = false;
    const removedIds: string[] = [];

    for (const candidate of group) {
      if (candidate.bank.id === primaryBank.id) continue;
      const cloneId = candidate.bank.id;
      removedIds.push(cloneId);
      redirectMap.set(cloneId, primaryBank.id);

      const mergedAnalysis = mergeClonedBankAnalysis(primaryBank, candidate.bank);
      if (mergedAnalysis.changed) {
        primaryBank = mergedAnalysis.bank;
        analysisUpdated = true;
      }

      const cloneStore = nextProgress[cloneId];
      if (cloneStore && isStoreNonEmpty(sanitizeUserStore(cloneStore))) {
        primaryStore = mergeClonedBankProgress(primaryStore, cloneStore);
        progressUpdated = true;
      }
      if (!isBuiltinBankId(cloneId)) {
        delete nextProgress[cloneId];
      }
    }

    if (progressUpdated && primaryStore) {
      nextProgress[primaryBank.id] = primaryStore;
      changedBankIds.add(primaryBank.id);
    }
    if (analysisUpdated && !isBuiltinBankId(primaryBank.id)) {
      mergedBanksToSave.push(primaryBank);
      changedBankIds.add(primaryBank.id);
    }

    merges.push({
      primaryId: primaryBank.id,
      removedIds,
      reason: 'exact_content',
      signature,
    });

    resolvedBanks.push({
      bank: primaryBank,
      order: Math.min(...group.map((g) => g.index)),
    });
  }

  resolvedBanks.sort((a, b) => a.order - b.order);

  let nextActiveBankId = activeBankId;
  while (redirectMap.has(nextActiveBankId)) {
    const target = redirectMap.get(nextActiveBankId)!;
    if (target === nextActiveBankId) break;
    nextActiveBankId = target;
  }

  return {
    banks: resolvedBanks.map((entry) => entry.bank),
    progressByBank: nextProgress,
    activeBankId: nextActiveBankId,
    merges,
    mergedBanksToSave,
    changedBankIds,
  };
}
