import type { Question, UserStore } from '../types/quiz';
import { isStoreNonEmpty, mergeUserStores, sanitizeUserStore } from '../utils/bankDb';
import {
  BUILTIN_AI_BANK_ID,
  isBuiltinBankId,
  type BankRecord,
} from '../utils/quizImportTypes';

export const EMPTY_BANK_SIGNATURE = 'empty-bank';
export const HIGH_OVERLAP_THRESHOLD = 0.9;

const TF_TRUE_VALUES = new Set([
  '1',
  't',
  'true',
  'y',
  'yes',
  '对',
  '正确',
  '是',
  '对的',
  '真',
  '√',
  '✓',
  '✔',
]);

const TF_FALSE_VALUES = new Set([
  '0',
  'f',
  'false',
  'n',
  'no',
  '错',
  '错误',
  '否',
  '错的',
  '假',
  '×',
  '✗',
  '✘',
  'x',
]);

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
  reason: 'same_id' | 'exact_content' | 'high_overlap';
  signature: string;
}

export interface BankLibraryDeduplicationResult {
  banks: BankRecord[];
  progressByBank: Record<string, UserStore>;
  activeBankId: string;
  merges: BankMergePlan[];
  mergedBanksToSave: BankRecord[];
  changedBankIds: Set<string>;
  clearedBuiltinIds: string[];
}

/**
 * Normalize bank title for loose human-facing comparison.
 */
export function normalizeBankName(name: string): string {
  return name
    .normalize('NFKC')
    .trim()
    .replace(/[\s\u3000\u00a0]+/g, ' ')
    .toLowerCase();
}

/**
 * Normalize question stem/text across full-width/half-width CJK punctuation, blanks, and whitespace.
 */
export function normalizeQuestionStem(stem: string): string {
  return stem
    .normalize('NFKC')
    .replace(/[，、]/g, ',')
    .replace(/[。．]/g, '.')
    .replace(/[：]/g, ':')
    .replace(/[；]/g, ';')
    .replace(/[？]/g, '?')
    .replace(/[！]/g, '!')
    .replace(/[（【〔]/g, '(')
    .replace(/[）】〕]/g, ')')
    .replace(/[“”„‟「」『』]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[—–―─━－]/g, '-')
    .replace(/[\s\u3000\u00a0]+/g, ' ')
    .replace(/\(\s*\)/g, '()')
    .replace(/\s*([,.:;?!()\-])\s*/g, '$1')
    .trim()
    .toLowerCase();
}

function stripOptionPrefixForDedup(opt: string): string {
  return opt
    .replace(
      /^\s*(?:[(\[（【]?\s*[A-Za-z]\s*[)\]）】.、:：\s]|[(\[（【]?\d{1,2}[)\]）】.、:：])\s*/u,
      '',
    )
    .trim();
}

function normalizeOptionsListForDedup(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  return options
    .map((opt) => normalizeQuestionStem(stripOptionPrefixForDedup(String(opt ?? ''))))
    .filter(Boolean);
}

function normalizeQuestionTypeForDedup(rawType: unknown): string {
  const t = normalizeQuestionStem(String(rawType ?? ''));
  if (!t) return '';
  if (/^(?:multi|multiple|checkbox)$/.test(t) || /(多选|多项|不定项|multi|multiple|checkbox)/.test(t)) {
    return 'multi';
  }
  if (/^(?:tf|boolean|bool)$/.test(t) || /(判断|是非|正误|对错|true\s*\/?\s*false)/.test(t)) {
    return 'tf';
  }
  if (/^(?:choice|single|radio)$/.test(t) || /(单选|单项|选择)/.test(t)) {
    return 'choice';
  }
  if (/^(?:analysis|essay|case)$/.test(t) || /(综合|案例|分析|论述|材料)/.test(t)) {
    return 'analysis';
  }
  if (
    /^(?:short|qa|fill|blank|term)$/.test(t) ||
    /(简答|问答|填空|名词解释|主观|背诵|概念)/.test(t)
  ) {
    return 'short';
  }
  return t;
}

function normalizeChoiceSingleToken(token: unknown, normOptions: string[]): string {
  if (typeof token === 'number' && Number.isInteger(token) && token >= 0) {
    return String(token);
  }
  const raw = String(token ?? '').normalize('NFKC').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) {
    return String(Number.parseInt(raw, 10));
  }
  if (/^[A-Ha-h]$/.test(raw)) {
    return String(raw.toUpperCase().charCodeAt(0) - 65);
  }
  const stripped = normalizeQuestionStem(stripOptionPrefixForDedup(raw));
  if (stripped) {
    const optIdx = normOptions.indexOf(stripped);
    if (optIdx >= 0) {
      return String(optIdx);
    }
  }
  return normalizeQuestionStem(raw);
}

function normalizeAnswerValue(
  type: string,
  answer: unknown,
  rawOptions: unknown,
): string {
  if (answer === null || answer === undefined) {
    return '';
  }

  if (type === 'tf') {
    if (typeof answer === 'boolean') {
      return answer ? 'true' : 'false';
    }
    const norm = normalizeQuestionStem(String(answer));
    if (TF_TRUE_VALUES.has(norm)) return 'true';
    if (TF_FALSE_VALUES.has(norm)) return 'false';
    return norm;
  }

  if (type === 'choice' || type === 'multi') {
    const normOptions = normalizeOptionsListForDedup(rawOptions);
    if (Array.isArray(answer)) {
      const normalizedItems = answer
        .map((item) => normalizeChoiceSingleToken(item, normOptions))
        .filter(Boolean);
      return Array.from(new Set(normalizedItems)).sort().join('|');
    }
    if (typeof answer === 'string') {
      const trimmed = answer.normalize('NFKC').trim();
      if (/^[A-Ha-h](?:[\s,;|\-/]*[A-Ha-h])+$/.test(trimmed)) {
        const letters = trimmed.toUpperCase().match(/[A-H]/g) ?? [];
        const indices = letters.map((ch) => String(ch.charCodeAt(0) - 65));
        return Array.from(new Set(indices)).sort().join('|');
      }
      return normalizeChoiceSingleToken(trimmed, normOptions);
    }
    if (typeof answer === 'number' && Number.isInteger(answer)) {
      return String(answer);
    }
  }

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
  return normalizeQuestionStem(String(answer));
}

/**
 * Build a deterministic, question-ID-independent content token for a question.
 */
export function buildQuestionContentToken(question: Question): string {
  const type = normalizeQuestionTypeForDedup((question as { type?: unknown }).type);
  const stem = normalizeQuestionStem(String(question.stem ?? ''));
  const rawOptions = (question as { options?: unknown }).options;
  const options = normalizeOptionsListForDedup(rawOptions).join('||');
  const answer = normalizeAnswerValue(type, (question as { answer?: unknown }).answer, rawOptions);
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

/**
 * Compute normalized question stem Jaccard overlap ratio between two banks.
 */
export function computeStemOverlapRatio(
  leftQuestions: readonly Question[],
  rightQuestions: readonly Question[],
): number {
  if (leftQuestions.length === 0 || rightQuestions.length === 0) return 0;
  const leftSet = new Set(
    leftQuestions.map((q) => normalizeQuestionStem(String(q.stem ?? ''))).filter(Boolean),
  );
  const rightSet = new Set(
    rightQuestions.map((q) => normalizeQuestionStem(String(q.stem ?? ''))).filter(Boolean),
  );
  if (leftSet.size === 0 || rightSet.size === 0) return 0;
  let intersection = 0;
  for (const stem of leftSet) {
    if (rightSet.has(stem)) {
      intersection += 1;
    }
  }
  const union = leftSet.size + rightSet.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Determine whether a custom bank is an exact or high-overlap (>= 0.9) clone of legacy BUILTIN_AI_BANK.
 */
export function isLegacyAiBankClone(
  bank: BankRecord,
  legacyQuestions: readonly Question[],
  threshold = HIGH_OVERLAP_THRESHOLD,
): boolean {
  if (bank.builtin || isBuiltinBankId(bank.id)) return false;
  if (bank.data.questions.length === 0 || legacyQuestions.length === 0) return false;
  if (computeBankContentSignature(bank.data.questions) === computeBankContentSignature(legacyQuestions)) {
    return true;
  }
  return computeStemOverlapRatio(bank.data.questions, legacyQuestions) >= threshold;
}

/**
 * Determine whether two non-empty banks are homologous duplicates that should be auto-merged:
 * - Identical normalized content signature, OR
 * - One is legacy `builtin-ai-intro` (or they share the same normalized bank name) AND stem Jaccard >= 0.9.
 * Same-name banks with < 0.9 overlap are NEVER considered clones.
 */
export function areHomologousBankClones(
  a: BankRecord,
  b: BankRecord,
  threshold = HIGH_OVERLAP_THRESHOLD,
): boolean {
  if (a.data.questions.length === 0 || b.data.questions.length === 0) {
    return false;
  }
  if (
    computeBankContentSignature(a.data.questions) === computeBankContentSignature(b.data.questions)
  ) {
    return true;
  }
  const isLegacyPair = (a.id === BUILTIN_AI_BANK_ID) !== (b.id === BUILTIN_AI_BANK_ID);
  const normA = normalizeBankName(a.name);
  const normB = normalizeBankName(b.name);
  const isSameName = Boolean(normA) && normA === normB;
  if (isLegacyPair || isSameName) {
    return computeStemOverlapRatio(a.data.questions, b.data.questions) >= threshold;
  }
  return false;
}

/**
 * Detect whether a candidate bank duplicates an existing bank in the library.
 * Priority:
 *  1. Same bank id (`same_id`)
 *  2. Exact question-content signature (`exact_content`, only for non-empty banks)
 *  3. Same normalized name or legacy-bank match with >= 0.9 stem overlap (`exact_content`)
 *  4. Same normalized name with < 0.9 overlap (`same_name_diff_content`)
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
          : computeStemOverlapRatio(candidate.questions, sameIdBank.data.questions);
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
  if (candidate.questions.length > 0) {
    let bestHomologous: { bank: BankRecord; ratio: number } | null = null;
    for (const bank of existingBanks) {
      if (bank.data.questions.length === 0) continue;
      const isComparable =
        bank.id === BUILTIN_AI_BANK_ID ||
        (normalizedCandidateName.length > 0 && normalizeBankName(bank.name) === normalizedCandidateName);
      if (!isComparable) continue;
      const ratio = computeStemOverlapRatio(candidate.questions, bank.data.questions);
      if (ratio >= HIGH_OVERLAP_THRESHOLD && (!bestHomologous || ratio > bestHomologous.ratio)) {
        bestHomologous = { bank, ratio };
      }
    }
    if (bestHomologous) {
      return {
        matchType: 'exact_content',
        existingBank: bestHomologous.bank,
        candidateSignature,
        existingSignature: computeBankContentSignature(bestHomologous.bank.data.questions),
        overlapRatio: bestHomologous.ratio,
      };
    }
  }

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
        overlapRatio: computeStemOverlapRatio(candidate.questions, sameNameBank.data.questions),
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

function buildCloneToPrimaryQuestionIdMap(
  primaryQuestions: readonly Question[],
  cloneQuestions: readonly Question[],
): Map<string, string> {
  const map = new Map<string, string>();
  const primaryIdSet = new Set(primaryQuestions.map((q) => q.id));
  const primaryByToken = new Map<string, string>();
  const primaryByTypeStem = new Map<string, string>();
  const primaryByStem = new Map<string, string>();

  for (const pq of primaryQuestions) {
    const token = buildQuestionContentToken(pq);
    if (!primaryByToken.has(token)) primaryByToken.set(token, pq.id);
    const stem = normalizeQuestionStem(String(pq.stem ?? ''));
    const type = normalizeQuestionTypeForDedup((pq as { type?: unknown }).type);
    if (stem) {
      const typeStemKey = `${type}::${stem}`;
      if (!primaryByTypeStem.has(typeStemKey)) primaryByTypeStem.set(typeStemKey, pq.id);
      if (!primaryByStem.has(stem)) primaryByStem.set(stem, pq.id);
    }
  }

  for (const cq of cloneQuestions) {
    if (primaryIdSet.has(cq.id)) {
      map.set(cq.id, cq.id);
      continue;
    }
    const byToken = primaryByToken.get(buildQuestionContentToken(cq));
    if (byToken) {
      map.set(cq.id, byToken);
      continue;
    }
    const stem = normalizeQuestionStem(String(cq.stem ?? ''));
    if (!stem) continue;
    const type = normalizeQuestionTypeForDedup((cq as { type?: unknown }).type);
    const mapped = primaryByTypeStem.get(`${type}::${stem}`) ?? primaryByStem.get(stem);
    if (mapped) {
      map.set(cq.id, mapped);
    }
  }

  return map;
}

function remapUserStoreQuestionIds(
  store: UserStore,
  idMap: ReadonlyMap<string, string>,
): UserStore {
  if (idMap.size === 0) return store;
  const records: UserStore['records'] = {};
  for (const [rawId, rec] of Object.entries(store.records)) {
    const targetId = idMap.get(rawId) ?? rawId;
    const prev = records[targetId];
    if (!prev || rec.ts >= prev.ts) {
      records[targetId] = rec;
    }
  }

  const fav: UserStore['fav'] = {};
  for (const [rawId, val] of Object.entries(store.fav)) {
    if (val !== true) continue;
    fav[idMap.get(rawId) ?? rawId] = true;
  }

  const mastery: UserStore['mastery'] = {};
  for (const [rawId, lvl] of Object.entries(store.mastery)) {
    const targetId = idMap.get(rawId) ?? rawId;
    const prev = mastery[targetId];
    if (prev === undefined || (store.records[rawId]?.ts ?? 0) > 0) {
      mastery[targetId] = lvl;
    }
  }

  const aiExplanations: NonNullable<UserStore['aiExplanations']> = {};
  if (store.aiExplanations) {
    for (const [rawId, item] of Object.entries(store.aiExplanations)) {
      const targetId = idMap.get(rawId) ?? rawId;
      const prev = aiExplanations[targetId];
      if (!prev || item.updatedAt >= prev.updatedAt) {
        aiExplanations[targetId] = item;
      }
    }
  }

  return {
    records,
    fav,
    mastery,
    ...(Object.keys(aiExplanations).length > 0 ? { aiExplanations } : {}),
  };
}

/**
 * Merge two progress stores belonging to content-cloned banks without losing progress, notes, or AI cache.
 * When question lists are supplied, records/fav/mastery/aiExplanations from mismatched IDs (e.g. legacy `qb-*` vs imported `imp-*`) are remapped cleanly onto primary IDs.
 */
export function mergeClonedBankProgress(
  primaryStore: UserStore | undefined,
  cloneStore: UserStore | undefined,
  options?: {
    primaryQuestions?: readonly Question[];
    cloneQuestions?: readonly Question[];
  },
): UserStore {
  const sanitizedPrimary = sanitizeUserStore(primaryStore);
  let sanitizedClone = sanitizeUserStore(cloneStore);
  if (
    options?.primaryQuestions &&
    options.cloneQuestions &&
    options.primaryQuestions.length > 0 &&
    options.cloneQuestions.length > 0
  ) {
    const idMap = buildCloneToPrimaryQuestionIdMap(
      options.primaryQuestions,
      options.cloneQuestions,
    );
    sanitizedClone = remapUserStoreQuestionIds(sanitizedClone, idMap);
  }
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
  const cloneByStem = new Map<string, QuestionWithMeta>();

  for (const q of cloneBank.data.questions as QuestionWithMeta[]) {
    cloneById.set(q.id, q);
    cloneByToken.set(buildQuestionContentToken(q), q);
    const normStem = normalizeQuestionStem(String(q.stem ?? ''));
    if (normStem && !cloneByStem.has(normStem)) {
      cloneByStem.set(normStem, q);
    }
  }

  let anyChanged = false;
  const nextQuestions = (primaryBank.data.questions as QuestionWithMeta[]).map((q) => {
    const peer =
      cloneById.get(q.id) ??
      cloneByToken.get(buildQuestionContentToken(q)) ??
      cloneByStem.get(normalizeQuestionStem(String(q.stem ?? '')));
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
  signature: string;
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
    // 4. Newer update / older creation / deterministic lexical ID tie-breaker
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
 * - Non-empty banks with identical content signatures OR homologous (>= 0.9 stem overlap across
 *   legacy builtin-ai-intro or same-name banks) are collapsed to one primary bank, remapping progress,
 *   merging AI analysis/explanations, redirecting `activeBankId`, and clearing merged `builtin-ai-intro` stores.
 * - Same-name banks with < 0.9 question stem overlap are NEVER merged.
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
  const clearedBuiltinIds: string[] = [];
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

  // Step 2: Cluster non-empty banks via exact signature AND >= 0.9 homologous clone detection
  const nonEmptyCandidates: RankedBankCandidate[] = [];
  const singletonBanks: Array<{ bank: BankRecord; order: number }> = [];

  uniqueByIdBanks.forEach((bank, index) => {
    const signature = computeBankContentSignature(bank.data.questions);
    if (signature === EMPTY_BANK_SIGNATURE) {
      singletonBanks.push({ bank, order: index });
      return;
    }
    const store = nextProgress[bank.id];
    nonEmptyCandidates.push({
      bank,
      index,
      signature,
      hasProgress: Boolean(store && isStoreNonEmpty(sanitizeUserStore(store))),
      isBuiltin: bank.builtin || isBuiltinBankId(bank.id) || bank.id === BUILTIN_AI_BANK_ID,
    });
  });

  const parent = nonEmptyCandidates.map((_, idx) => idx);
  const find = (idx: number): number => {
    let cur = idx;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]!]!;
      cur = parent[cur]!;
    }
    return cur;
  };
  const union = (aIdx: number, bIdx: number): void => {
    const ra = find(aIdx);
    const rb = find(bIdx);
    if (ra !== rb) {
      parent[rb] = ra;
    }
  };

  // Exact-signature fast union
  const firstIndexBySig = new Map<string, number>();
  for (let i = 0; i < nonEmptyCandidates.length; i += 1) {
    const sig = nonEmptyCandidates[i]!.signature;
    const prev = firstIndexBySig.get(sig);
    if (prev !== undefined) {
      union(prev, i);
    } else {
      firstIndexBySig.set(sig, i);
    }
  }

  // High-overlap union for distinct signatures sharing legacy identity or normalized bank name
  const hasDifferentSignaturesOverlap = new Set<number>();
  for (let i = 0; i < nonEmptyCandidates.length; i += 1) {
    for (let j = i + 1; j < nonEmptyCandidates.length; j += 1) {
      if (find(i) === find(j)) continue;
      const aBank = nonEmptyCandidates[i]!.bank;
      const bBank = nonEmptyCandidates[j]!.bank;
      if (areHomologousBankClones(aBank, bBank, HIGH_OVERLAP_THRESHOLD)) {
        union(i, j);
        hasDifferentSignaturesOverlap.add(find(i));
      }
    }
  }

  const clusters = new Map<number, RankedBankCandidate[]>();
  for (let i = 0; i < nonEmptyCandidates.length; i += 1) {
    const root = find(i);
    const list = clusters.get(root);
    if (!list) {
      clusters.set(root, [nonEmptyCandidates[i]!]);
    } else {
      list.push(nonEmptyCandidates[i]!);
    }
  }

  const resolvedBanks: Array<{ bank: BankRecord; order: number }> = [...singletonBanks];

  for (const group of clusters.values()) {
    if (group.length === 1) {
      resolvedBanks.push({ bank: group[0]!.bank, order: group[0]!.index });
      continue;
    }

    const signaturesInGroup = new Set(group.map((g) => g.signature));
    const mergeReason: BankMergePlan['reason'] =
      signaturesInGroup.size === 1 ? 'exact_content' : 'high_overlap';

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
        primaryStore = mergeClonedBankProgress(primaryStore, cloneStore, {
          primaryQuestions: primaryBank.data.questions,
          cloneQuestions: candidate.bank.data.questions,
        });
        progressUpdated = true;
      }

      if (cloneId === BUILTIN_AI_BANK_ID) {
        nextProgress[BUILTIN_AI_BANK_ID] = sanitizeUserStore(undefined);
        clearedBuiltinIds.push(BUILTIN_AI_BANK_ID);
        changedBankIds.add(BUILTIN_AI_BANK_ID);
      } else if (!isBuiltinBankId(cloneId)) {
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
      reason: mergeReason,
      signature: computeBankContentSignature(primaryBank.data.questions),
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
    clearedBuiltinIds,
  };
}

/**
 * UI-layer defensive deduplication for bank switcher lists so distinct-ID homologous clones
 * never appear side by side during transient renders.
 */
export function dedupeSwitchableBanks(
  banks: readonly BankRecord[],
  activeBankId = '',
): BankRecord[] {
  return deduplicateBankLibrary({
    banks,
    progressByBank: {},
    activeBankId,
  }).banks;
}

/**
 * Format dropdown label for a bank switcher option; appends a subtle disambiguator only when
 * two genuinely distinct (< 0.9 overlap) banks happen to share the exact same name and question count.
 */
export function formatBankSwitcherLabel(
  bank: BankRecord,
  allBanks: readonly BankRecord[],
): string {
  const base = `${bank.name}（${bank.data.questions.length} 题）`;
  const normName = normalizeBankName(bank.name);
  const collides = allBanks.some(
    (other) =>
      other.id !== bank.id &&
      other.data.questions.length === bank.data.questions.length &&
      normalizeBankName(other.name) === normName,
  );
  if (!collides) return base;
  const tag = bank.id === BUILTIN_AI_BANK_ID ? '旧版内置' : `#${bank.id.slice(-4)}`;
  return `${base} · ${tag}`;
}
