import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BANK_LIBRARY_SYNCED_EVENT,
  BUILTIN_PROGRESS_SYNCED_EVENT,
  isAccountPracticeScope,
  notifyBuiltinProgressSynced,
  practiceStorageKey,
  type PracticeScope,
} from '../core/practiceScope';
import { applyQuestionEditToBankData, type QuestionEditPatch } from '../core/questionEdit';
import { createEmptyStore, resetStore, saveStore } from '../core/storage';
import type { StoreApi } from '../hooks/usePersistentStore';
import { usePracticeScope } from '../hooks/practiceScope';
import {
  queueCloudBankUpdate,
  queueCloudProgressSave,
  syncCloudBankCreate,
  syncCloudBankDelete,
  syncCloudBankUpdate,
  syncCloudProgressReset,
} from '../services/cloudSync';
import type { ChapterMeta, Question, UserStore } from '../types/quiz';
import {
  dedupeBanksById,
  dedupeSwitchableBanks,
  deduplicateBankLibrary,
  isLegacyAiBankClone,
  mergeClonedBankProgress,
} from '../core/bankDedup';
import { BUILTIN_AI_BANK, BUILTIN_GUIDE_BANK, buildBankViewModel, type BankViewModel } from './bankCatalog';
import { getBankDb, isStoreNonEmpty, sanitizeUserStore, type CreateCustomBankInput } from './bankDb';
import { BUILTIN_AI_BANK_ID, BUILTIN_GUIDE_BANK_ID, isBuiltinBankId, type BankRecord } from './quizImportTypes';

export interface BankLibraryApi {
  ready: boolean;
  loading: boolean;
  error: string | null;
  migratedFromV1: boolean;
  banks: BankRecord[];
  switchableBanks: BankRecord[];
  activeBank: BankRecord;
  activeBankId: string;
  activeViewModel: BankViewModel;
  progressByBank: Record<string, UserStore>;
  getProgressFor: (bankId: string) => UserStore;
  storeApiFor: (bankId: string) => StoreApi;
  switchBank: (bankId: string) => Promise<void>;
  selectBank: (bankId: string) => Promise<void>;
  importNewBank: (input: CreateCustomBankInput, activate?: boolean) => Promise<BankRecord>;
  saveBank: (bank: BankRecord) => Promise<BankRecord>;
  renameBank: (bankId: string, name: string, description?: string) => Promise<boolean>;
  deleteBank: (bankId: string) => Promise<boolean>;
  clearBankProgress: (bankId: string) => Promise<void>;
  updateActiveProgress: (fn: (prev: UserStore) => UserStore) => UserStore;
  saveQuestionAiAnalysis: (
    bankId: string,
    questionId: string,
    content: string,
    model?: string,
  ) => Promise<void>;
  updateQuestion: (
    bankId: string,
    questionId: string,
    patch: QuestionEditPatch,
  ) => Promise<Question>;
}

const BUILTIN_QUESTION_OVERRIDES_BASE_KEY = 'quizhub:builtin-question-overrides';

interface BuiltinBankOverride {
  questions: Record<string, Question>;
  chapters?: ChapterMeta[];
}

function loadBuiltinOverrides(scope: PracticeScope): Record<string, BuiltinBankOverride> {
  try {
    const key = practiceStorageKey(BUILTIN_QUESTION_OVERRIDES_BASE_KEY, scope);
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, BuiltinBankOverride>;
  } catch {
    return {};
  }
}

function saveBuiltinOverrides(
  scope: PracticeScope,
  overrides: Record<string, BuiltinBankOverride>,
): void {
  try {
    const key = practiceStorageKey(BUILTIN_QUESTION_OVERRIDES_BASE_KEY, scope);
    if (Object.keys(overrides).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(overrides));
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function applyBuiltinQuestionOverride(
  bank: BankRecord,
  override?: BuiltinBankOverride,
): BankRecord {
  if (!override) return bank;
  const nextQuestions = bank.data.questions.map((q) => override.questions[q.id] ?? q);
  const nextChapters = override.chapters ?? bank.data.chapters;
  return {
    ...bank,
    data: {
      ...bank.data,
      chapters: nextChapters,
      questions: nextQuestions,
    },
  };
}

function sortLibraryBanks(customBanks: BankRecord[]): BankRecord[] {
  const customSorted = dedupeBanksById(customBanks)
    .filter((b) => !isBuiltinBankId(b.id) && !b.builtin)
    .sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
  return [BUILTIN_GUIDE_BANK, ...customSorted];
}

const HISTORICAL_BANK_IDS = [BUILTIN_AI_BANK_ID];

function findCustomLegacyAiBank(banks: readonly BankRecord[]): BankRecord | undefined {
  return banks.find((b) => isLegacyAiBankClone(b, BUILTIN_AI_BANK.data.questions));
}

function canRestoreLegacyBank(scope: PracticeScope, store: UserStore | undefined): boolean {
  return isAccountPracticeScope(scope) && Boolean(store && BUILTIN_AI_BANK.data.questions.some(({ id }) =>
    Object.hasOwn(store.records, id) || store.fav[id] === true || Object.hasOwn(store.mastery, id),
  ));
}

export function useBankLibrary(): BankLibraryApi {
  const scope = usePracticeScope();
  const bankDb = getBankDb(scope);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [migratedFromV1, setMigratedFromV1] = useState(false);
  const [banks, setBanks] = useState<BankRecord[]>(() => [BUILTIN_GUIDE_BANK]);
  const [activeBankId, setActiveBankIdState] = useState<string>(BUILTIN_GUIDE_BANK_ID);
  const [progressByBank, setProgressByBank] = useState<Record<string, UserStore>>(() => ({
    [BUILTIN_GUIDE_BANK_ID]: createEmptyStore(),
  }));

  const activeBankIdRef = useRef<string>(activeBankId);
  const progressRef = useRef<Record<string, UserStore>>(progressByBank);
  const banksRef = useRef<BankRecord[]>(banks);
  const dirtyProgressRef = useRef<Set<string>>(new Set());
  const bankWriteQueuesRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const activeTouchedRef = useRef(false);
  const mountedRef = useRef(false);
  const [builtinOverrides, setBuiltinOverrides] = useState<Record<string, BuiltinBankOverride>>(() =>
    loadBuiltinOverrides(scope),
  );
  const builtinOverridesRef = useRef(builtinOverrides);
  builtinOverridesRef.current = builtinOverrides;

  useEffect(() => {
    const loaded = loadBuiltinOverrides(scope);
    builtinOverridesRef.current = loaded;
    setBuiltinOverrides(loaded);
  }, [scope]);

  const persistLegacyAiCleanup = useCallback(() => {
    dirtyProgressRef.current.delete(BUILTIN_AI_BANK_ID);
    const empty = createEmptyStore();
    resetStore(scope);
    void bankDb.resetBankProgress(BUILTIN_AI_BANK_ID);
    notifyBuiltinProgressSynced(scope, empty);
    if (isAccountPracticeScope(scope)) {
      void syncCloudProgressReset(scope, BUILTIN_AI_BANK_ID);
    }
  }, [bankDb, scope]);

  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;
    const reconcileLoadedLibrary = (
      rawBanks: BankRecord[],
      rawProgress: Record<string, UserStore>,
      candidateActiveBankId: string,
      allowLegacyMerge: boolean,
    ) => {
      const legacyStore = rawProgress[BUILTIN_AI_BANK_ID];
      const hasNonEmptyLegacyProgress = Boolean(
        legacyStore && isStoreNonEmpty(sanitizeUserStore(legacyStore)),
      );
      const hasLegacyClone = Boolean(findCustomLegacyAiBank(rawBanks));
      const legacyPresent = allowLegacyMerge && hasLegacyClone && hasNonEmptyLegacyProgress;
      const dedupInputBanks = legacyPresent ? [...rawBanks, BUILTIN_AI_BANK] : rawBanks;
      const deduped = deduplicateBankLibrary({
        banks: dedupInputBanks,
        progressByBank: rawProgress,
        activeBankId: candidateActiveBankId,
      });

      const finalBanks = sortLibraryBanks(deduped.banks);
      const finalProgress: Record<string, UserStore> = { ...deduped.progressByBank };
      for (const b of finalBanks) {
        if (!finalProgress[b.id]) {
          finalProgress[b.id] = createEmptyStore();
        }
      }

      if (deduped.merges.length > 0) {
        for (const bankToSave of deduped.mergedBanksToSave) {
          if (isBuiltinBankId(bankToSave.id)) continue;
          void bankDb.saveCustomBank(bankToSave);
          if (isAccountPracticeScope(scope)) {
            queueCloudBankUpdate(scope, bankToSave);
          }
        }
        for (const merge of deduped.merges) {
          const primaryStore = finalProgress[merge.primaryId];
          if (primaryStore && deduped.changedBankIds.has(merge.primaryId)) {
            void bankDb.saveBankProgress(merge.primaryId, primaryStore);
            if (isAccountPracticeScope(scope)) {
              queueCloudProgressSave(scope, merge.primaryId, primaryStore);
            }
          }
          for (const removedId of merge.removedIds) {
            if (isBuiltinBankId(removedId)) continue;
            if (bankWriteQueuesRef.current.has(removedId)) continue;
            void bankDb.deleteCustomBank(removedId);
            if (isAccountPracticeScope(scope)) {
              void syncCloudBankDelete(scope, removedId);
            }
          }
        }
        if (deduped.clearedBuiltinIds.includes(BUILTIN_AI_BANK_ID)) {
          finalProgress[BUILTIN_AI_BANK_ID] = createEmptyStore();
          persistLegacyAiCleanup();
        }
        if (deduped.activeBankId !== candidateActiveBankId) {
          void bankDb.setActiveBankId(deduped.activeBankId);
        }
      }

      return {
        banks: finalBanks,
        progressByBank: finalProgress,
        activeBankId: deduped.activeBankId,
        redirected: deduped.activeBankId !== candidateActiveBankId,
      };
    };

    void bankDb
      .initBankDb(BUILTIN_GUIDE_BANK, HISTORICAL_BANK_IDS)
      .then((res) => {
        if (cancelled) return;
        setError(null);

      const mergedBanksMap = new Map<string, BankRecord>();
      for (const b of res.banks) {
        mergedBanksMap.set(b.id, b);
      }
      for (const b of banksRef.current) {
        if (!mergedBanksMap.has(b.id)) {
          mergedBanksMap.set(b.id, b);
        }
      }
      const rawNextBanks = sortLibraryBanks(Array.from(mergedBanksMap.values()));

      const rawProgress: Record<string, UserStore> = { ...res.progressByBank };
      for (const dirtyId of dirtyProgressRef.current) {
        if (progressRef.current[dirtyId]) {
          rawProgress[dirtyId] = progressRef.current[dirtyId]!;
          void bankDb.saveBankProgress(dirtyId, rawProgress[dirtyId]!);
        }
      }

      const candidateActive = activeTouchedRef.current ? activeBankIdRef.current : res.activeBankId;
      const reconciled = reconcileLoadedLibrary(rawNextBanks, rawProgress, candidateActive, true);

      banksRef.current = reconciled.banks;
      setBanks(reconciled.banks);
      progressRef.current = reconciled.progressByBank;
      setProgressByBank(reconciled.progressByBank);

      if (!activeTouchedRef.current || reconciled.redirected) {
        const validIds = new Set(reconciled.banks.map((b) => b.id));
        const hasLegacyClone = Boolean(findCustomLegacyAiBank(reconciled.banks));
        const nextActive = validIds.has(reconciled.activeBankId) ||
          (!hasLegacyClone &&
            reconciled.activeBankId === BUILTIN_AI_BANK_ID &&
            canRestoreLegacyBank(scope, reconciled.progressByBank[BUILTIN_AI_BANK_ID]))
          ? reconciled.activeBankId
          : BUILTIN_GUIDE_BANK_ID;
        activeBankIdRef.current = nextActive;
        setActiveBankIdState(nextActive);
      }

      if (res.migratedFromV1) {
        setMigratedFromV1(true);
      }
      setReady(true);
    })
    .catch((err: unknown) => {
      if (cancelled) return;
      setError(err instanceof Error ? err.message : '加载本地题库失败');
      setReady(true);
    });

    const onBankLibrarySynced = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: PracticeScope }>).detail;
      if (detail?.scope !== scope) return;
      void bankDb.initBankDb(BUILTIN_GUIDE_BANK, HISTORICAL_BANK_IDS).then((res) => {
        if (cancelled) return;
        const syncedById = new Map(res.banks.map((b) => [b.id, b]));
        for (const [queuedId] of bankWriteQueuesRef.current) {
          const inFlight = banksRef.current.find((b) => b.id === queuedId);
          if (inFlight) {
            syncedById.set(queuedId, inFlight);
          } else {
            syncedById.delete(queuedId);
          }
        }
        const syncedRawBanks = sortLibraryBanks(Array.from(syncedById.values()));
        const reconciled = reconcileLoadedLibrary(
          syncedRawBanks,
          { ...res.progressByBank },
          activeBankIdRef.current,
          true,
        );

        banksRef.current = reconciled.banks;
        setBanks(reconciled.banks);
        progressRef.current = reconciled.progressByBank;
        setProgressByBank(reconciled.progressByBank);

        const validIds = new Set(reconciled.banks.map((b) => b.id));
        const hasLegacyClone = Boolean(findCustomLegacyAiBank(reconciled.banks));
        const nextCandidate = reconciled.activeBankId;
        if (!validIds.has(nextCandidate) &&
          !(
            !hasLegacyClone &&
            nextCandidate === BUILTIN_AI_BANK_ID &&
            canRestoreLegacyBank(scope, reconciled.progressByBank[BUILTIN_AI_BANK_ID])
          )) {
          activeBankIdRef.current = BUILTIN_GUIDE_BANK_ID;
          setActiveBankIdState(BUILTIN_GUIDE_BANK_ID);
        } else if (nextCandidate !== activeBankIdRef.current) {
          activeBankIdRef.current = nextCandidate;
          setActiveBankIdState(nextCandidate);
        }
      }).catch(() => {
        if (!cancelled) setError('无法更新本机题库，请刷新后重试。');
      });
    };

    const onBuiltinSynced = (event: Event) => {
      const detail = (event as CustomEvent<{ scope: PracticeScope; store: UserStore }>).detail;
      if (detail?.scope !== scope) return;
      const sanitizedDetail = sanitizeUserStore(detail.store);
      if (!isStoreNonEmpty(sanitizedDetail)) {
        const prev = progressRef.current[BUILTIN_AI_BANK_ID];
        if (prev && isStoreNonEmpty(sanitizeUserStore(prev))) {
          const nextMap = { ...progressRef.current, [BUILTIN_AI_BANK_ID]: createEmptyStore() };
          progressRef.current = nextMap;
          setProgressByBank(nextMap);
        }
        return;
      }

      const customClone = findCustomLegacyAiBank(banksRef.current);
      if (customClone) {
        const mergedCloneStore = mergeClonedBankProgress(
          progressRef.current[customClone.id],
          sanitizedDetail,
          {
            primaryQuestions: customClone.data.questions,
            cloneQuestions: BUILTIN_AI_BANK.data.questions,
          },
        );
        const nextMap = {
          ...progressRef.current,
          [customClone.id]: mergedCloneStore,
          [BUILTIN_AI_BANK_ID]: createEmptyStore(),
        };
        progressRef.current = nextMap;
        setProgressByBank(nextMap);
        dirtyProgressRef.current.add(customClone.id);
        void bankDb.saveBankProgress(customClone.id, mergedCloneStore);
        if (isAccountPracticeScope(scope)) {
          queueCloudProgressSave(scope, customClone.id, mergedCloneStore);
        }
        persistLegacyAiCleanup();
        return;
      }

      const nextMap = { ...progressRef.current, [BUILTIN_AI_BANK_ID]: sanitizedDetail };
      progressRef.current = nextMap;
      setProgressByBank(nextMap);
    };

    window.addEventListener(BANK_LIBRARY_SYNCED_EVENT, onBankLibrarySynced);
    window.addEventListener(BUILTIN_PROGRESS_SYNCED_EVENT, onBuiltinSynced);
    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.removeEventListener(BANK_LIBRARY_SYNCED_EVENT, onBankLibrarySynced);
      window.removeEventListener(BUILTIN_PROGRESS_SYNCED_EVENT, onBuiltinSynced);
    };
  }, [bankDb, persistLegacyAiCleanup, scope]);

  const getProgressFor = useCallback((bankId: string): UserStore => {
    return progressRef.current[bankId] ?? createEmptyStore();
  }, []);

  const persistProgressFor = useCallback((bankId: string, next: UserStore, requireStorage = false): Promise<boolean> => {
    dirtyProgressRef.current.add(bankId);
    const nextMap = { ...progressRef.current, [bankId]: next };
    progressRef.current = nextMap;
    setProgressByBank(nextMap);
    const saved = bankDb.saveBankProgress(bankId, next, requireStorage);
    if (bankId === BUILTIN_AI_BANK_ID) {
      saveStore(next, scope);
      notifyBuiltinProgressSynced(scope, next);
    }
    if (isAccountPracticeScope(scope)) {
      queueCloudProgressSave(scope, bankId, next);
    }
    return saved;
  }, [bankDb, scope]);

  const commitFor = useCallback((bankId: string, next: UserStore): boolean => {
    void persistProgressFor(bankId, next);
    return true;
  }, [persistProgressFor]);

  const updateFor = useCallback(
    (bankId: string, fn: (prev: UserStore) => UserStore): UserStore => {
      const current = progressRef.current[bankId] ?? createEmptyStore();
      const next = fn(current);
      commitFor(bankId, next);
      return next;
    },
    [commitFor],
  );

  const wipeLocalFor = useCallback((bankId: string): void => {
    dirtyProgressRef.current.add(bankId);
    const empty = createEmptyStore();
    const nextMap = { ...progressRef.current, [bankId]: empty };
    progressRef.current = nextMap;
    setProgressByBank(nextMap);
    void bankDb.resetBankProgress(bankId);
    if (bankId === BUILTIN_AI_BANK_ID) {
      resetStore(scope);
      notifyBuiltinProgressSynced(scope, empty);
      if (activeBankIdRef.current === bankId) {
        activeBankIdRef.current = BUILTIN_GUIDE_BANK_ID;
        setActiveBankIdState(BUILTIN_GUIDE_BANK_ID);
        void bankDb.setActiveBankId(BUILTIN_GUIDE_BANK_ID);
      }
    }
  }, [bankDb, scope]);

  const wipeFor = useCallback((bankId: string): void => {
    wipeLocalFor(bankId);
    if (isAccountPracticeScope(scope)) {
      void syncCloudProgressReset(scope, bankId);
    }
  }, [scope, wipeLocalFor]);

  const storeApiFor = useCallback(
    (bankId: string): StoreApi => ({
      store: progressByBank[bankId] ?? createEmptyStore(),
      getStore: () => getProgressFor(bankId),
      commit: (next) => commitFor(bankId, next),
      update: (fn) => updateFor(bankId, fn),
      wipe: () => wipeFor(bankId),
    }),
    [commitFor, getProgressFor, progressByBank, updateFor, wipeFor],
  );

  const switchBank = useCallback(async (bankId: string): Promise<void> => {
    const customLegacyClone =
      bankId === BUILTIN_AI_BANK_ID ? findCustomLegacyAiBank(banksRef.current) : undefined;
    const requestedId = customLegacyClone ? customLegacyClone.id : bankId;
    const exists = banksRef.current.some((b) => b.id === requestedId) ||
      (requestedId === BUILTIN_AI_BANK_ID && canRestoreLegacyBank(scope, progressRef.current[requestedId]));
    const targetId = exists ? requestedId : BUILTIN_GUIDE_BANK_ID;
    activeTouchedRef.current = true;
    activeBankIdRef.current = targetId;
    setActiveBankIdState(targetId);
    if (!progressRef.current[targetId]) {
      const nextMap = { ...progressRef.current, [targetId]: createEmptyStore() };
      progressRef.current = nextMap;
      setProgressByBank(nextMap);
    }
    await bankDb.setActiveBankId(targetId);
  }, [bankDb, scope]);

  const importNewBank = useCallback(
    async (input: CreateCustomBankInput, activate = true): Promise<BankRecord> => {
      const created = await bankDb.createCustomBank(input);
      const nextBanks = sortLibraryBanks([...banksRef.current, created]);
      banksRef.current = nextBanks;
      setBanks(nextBanks);

      const legacyStore = progressRef.current[BUILTIN_AI_BANK_ID];
      const shouldCarryLegacyProgress =
        isLegacyAiBankClone(created, BUILTIN_AI_BANK.data.questions) &&
        Boolean(legacyStore && isStoreNonEmpty(sanitizeUserStore(legacyStore)));
      const initialStore = shouldCarryLegacyProgress
        ? mergeClonedBankProgress(createEmptyStore(), legacyStore, {
            primaryQuestions: created.data.questions,
            cloneQuestions: BUILTIN_AI_BANK.data.questions,
          })
        : createEmptyStore();

      const nextProgress = {
        ...progressRef.current,
        [created.id]: initialStore,
        ...(shouldCarryLegacyProgress ? { [BUILTIN_AI_BANK_ID]: createEmptyStore() } : {}),
      };
      progressRef.current = nextProgress;
      setProgressByBank(nextProgress);

      if (shouldCarryLegacyProgress) {
        await bankDb.saveBankProgress(created.id, initialStore);
        persistLegacyAiCleanup();
      }

      if (activate) {
        activeTouchedRef.current = true;
        activeBankIdRef.current = created.id;
        setActiveBankIdState(created.id);
        await bankDb.setActiveBankId(created.id);
      }

      if (isAccountPracticeScope(scope)) {
        await syncCloudBankCreate(scope, created);
        if (shouldCarryLegacyProgress) {
          queueCloudProgressSave(scope, created.id, initialStore);
        }
      }

      return created;
    },
    [bankDb, persistLegacyAiCleanup, scope],
  );

  const enqueueBankJob = useCallback(<T>(bankId: string, task: () => Promise<T>): Promise<T> => {
    const prev = bankWriteQueuesRef.current.get(bankId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    bankWriteQueuesRef.current.set(bankId, next);
    return next.finally(() => {
      if (bankWriteQueuesRef.current.get(bankId) === next) {
        bankWriteQueuesRef.current.delete(bankId);
      }
    });
  }, []);

  const saveBank = useCallback(
    async (bank: BankRecord): Promise<BankRecord> => {
      if (isBuiltinBankId(bank.id) || bank.builtin) {
        throw new Error('Cannot overwrite built-in example bank');
      }

      return enqueueBankJob(bank.id, async () => {
        const latest = banksRef.current.find((b) => b.id === bank.id);
        const optimistic: BankRecord = {
          ...bank,
          builtin: false,
          updatedAt: Math.max(Date.now(), bank.updatedAt || 0, (latest?.updatedAt ?? 0) + 1),
        };
        const nextBanks = sortLibraryBanks(
          latest
            ? banksRef.current.map((b) => (b.id === optimistic.id ? optimistic : b))
            : [...banksRef.current, optimistic],
        );
        banksRef.current = nextBanks;
        setBanks(nextBanks);

        const saved = await bankDb.saveCustomBank(optimistic);
        const syncedList = sortLibraryBanks(
          banksRef.current.some((b) => b.id === saved.id)
            ? banksRef.current.map((b) => (b.id === saved.id ? saved : b))
            : [...banksRef.current, saved],
        );
        banksRef.current = syncedList;
        setBanks(syncedList);
        if (isAccountPracticeScope(scope)) {
          queueCloudBankUpdate(scope, saved);
        }
        return saved;
      });
    },
    [bankDb, enqueueBankJob, scope],
  );

  const renameBank = useCallback(
    async (bankId: string, name: string, description?: string): Promise<boolean> => {
      if (isBuiltinBankId(bankId)) {
        return false;
      }
      const trimmed = name.trim();
      if (!trimmed) {
        return false;
      }

      return enqueueBankJob(bankId, async () => {
        let target = banksRef.current.find((b) => b.id === bankId);
        if (!target) {
          const fromDb = await bankDb.listCustomBanks();
          target = fromDb.find((b) => b.id === bankId);
        }
        if (!target || target.builtin) {
          return false;
        }

        const patched: BankRecord = {
          ...target,
          name: trimmed,
          description:
            description !== undefined ? description.trim() || undefined : target.description,
          updatedAt: Math.max(Date.now(), target.updatedAt + 1),
          data: {
            ...target.data,
            meta: {
              ...target.data.meta,
              title: trimmed,
            },
          },
        };
        const nextBanks = sortLibraryBanks(
          banksRef.current.some((b) => b.id === bankId)
            ? banksRef.current.map((b) => (b.id === bankId ? patched : b))
            : [...banksRef.current, patched],
        );
        banksRef.current = nextBanks;
        setBanks(nextBanks);

        const saved = await bankDb.saveCustomBank(patched);
        const syncedList = sortLibraryBanks(
          banksRef.current.some((b) => b.id === saved.id)
            ? banksRef.current.map((b) => (b.id === saved.id ? saved : b))
            : [...banksRef.current, saved],
        );
        banksRef.current = syncedList;
        setBanks(syncedList);
        if (isAccountPracticeScope(scope)) {
          await syncCloudBankUpdate(scope, saved);
        }
        return true;
      });
    },
    [bankDb, enqueueBankJob, scope],
  );

  const deleteBank = useCallback(async (bankId: string): Promise<boolean> => {
    if (isBuiltinBankId(bankId)) {
      return false;
    }
    return enqueueBankJob(bankId, async () => {
      const ok = await bankDb.deleteCustomBank(bankId);

      const nextBanks = banksRef.current.filter((b) => b.id !== bankId);
      banksRef.current = nextBanks;
      setBanks(nextBanks);

      if (!ok) return false;

      const nextProgress = { ...progressRef.current };
      delete nextProgress[bankId];
      progressRef.current = nextProgress;
      setProgressByBank(nextProgress);

      if (activeBankIdRef.current === bankId) {
        activeTouchedRef.current = true;
        activeBankIdRef.current = BUILTIN_GUIDE_BANK_ID;
        setActiveBankIdState(BUILTIN_GUIDE_BANK_ID);
        await bankDb.setActiveBankId(BUILTIN_GUIDE_BANK_ID);
      }
      if (isAccountPracticeScope(scope)) {
        await syncCloudBankDelete(scope, bankId);
      }
      return true;
    });
  }, [bankDb, enqueueBankJob, scope]);

  const clearBankProgress = useCallback(
    async (bankId: string): Promise<void> => {
      wipeLocalFor(bankId);
      if (isAccountPracticeScope(scope)) {
        await syncCloudProgressReset(scope, bankId);
      }
    },
    [scope, wipeLocalFor],
  );

  const updateActiveProgress = useCallback(
    (fn: (prev: UserStore) => UserStore): UserStore => {
      return updateFor(activeBankIdRef.current, fn);
    },
    [updateFor],
  );

  const saveQuestionAiAnalysis = useCallback(
    async (
      bankId: string,
      questionId: string,
      content: string,
      model?: string,
    ): Promise<void> => {
      const trimmed = content.trim();
      if (!trimmed || !mountedRef.current) return;

      if (isBuiltinBankId(bankId)) {
        const cleanModel = model?.trim() || undefined;
        const prev = progressRef.current[bankId] ?? createEmptyStore();
        const saved = await persistProgressFor(bankId, {
          ...prev,
          aiExplanations: {
            ...(prev.aiExplanations ?? {}),
            [questionId]: {
              content,
              updatedAt: Date.now(),
              ...(cleanModel ? { model: cleanModel } : {}),
            },
          },
        }, true);
        if (!saved) throw new Error('无法保存本机解析。');
        return;
      }

      await enqueueBankJob(bankId, async () => {
        const latestInRef = banksRef.current.find((b) => b.id === bankId);
        if (!mountedRef.current) return;
        if (!latestInRef || latestInRef.builtin) throw new Error('题库已不存在。');

        let changed = false;
        const nextQuestions = latestInRef.data.questions.map((q) => {
          if (q.id !== questionId) return q;
          changed = true;
          return {
            ...q,
            aiAnalysis: content,
            explanation: q.explanation && q.explanation.trim().length > 0 ? q.explanation : content,
          };
        });
        if (!changed) throw new Error('题目已不存在。');

        const nextBank: BankRecord = {
          ...latestInRef,
          updatedAt: Math.max(Date.now(), latestInRef.updatedAt + 1),
          data: {
            ...latestInRef.data,
            questions: nextQuestions,
          },
        };

        const saved = await bankDb.saveCustomBank(nextBank, { requireStorage: true });
        if (!mountedRef.current) return;
        const syncedList = sortLibraryBanks(
          banksRef.current.map((b) => (b.id === saved.id ? saved : b)),
        );
        banksRef.current = syncedList;
        setBanks(syncedList);
        if (isAccountPracticeScope(scope)) {
          queueCloudBankUpdate(scope, saved);
        }
      });
    },
    [bankDb, enqueueBankJob, persistProgressFor, scope],
  );

  const updateQuestion = useCallback(
    async (
      bankId: string,
      questionId: string,
      patch: QuestionEditPatch,
    ): Promise<Question> => {
      if (isBuiltinBankId(bankId)) {
        const baseRecord = bankId === BUILTIN_AI_BANK_ID ? BUILTIN_AI_BANK : BUILTIN_GUIDE_BANK;
        const effectiveRecord = applyBuiltinQuestionOverride(
          baseRecord,
          builtinOverridesRef.current[bankId],
        );
        const edited = applyQuestionEditToBankData(effectiveRecord.data, questionId, patch);
        const prevBankOverride = builtinOverridesRef.current[bankId] ?? { questions: {} };
        const nextOverrides: Record<string, BuiltinBankOverride> = {
          ...builtinOverridesRef.current,
          [bankId]: {
            questions: {
              ...prevBankOverride.questions,
              [questionId]: edited.question,
            },
            chapters: edited.bankData.chapters,
          },
        };
        builtinOverridesRef.current = nextOverrides;
        setBuiltinOverrides(nextOverrides);
        saveBuiltinOverrides(scope, nextOverrides);
        return edited.question;
      }

      return enqueueBankJob(bankId, async () => {
        const latestInRef = banksRef.current.find((b) => b.id === bankId);
        if (!latestInRef || latestInRef.builtin) {
          throw new Error('题库已不存在。');
        }
        const edited = applyQuestionEditToBankData(latestInRef.data, questionId, patch);
        const nextBank: BankRecord = {
          ...latestInRef,
          updatedAt: Math.max(Date.now(), latestInRef.updatedAt + 1),
          data: edited.bankData,
        };
        const saved = await bankDb.saveCustomBank(nextBank, { requireStorage: true });
        if (mountedRef.current) {
          const syncedList = sortLibraryBanks(
            banksRef.current.map((b) => (b.id === saved.id ? saved : b)),
          );
          banksRef.current = syncedList;
          setBanks(syncedList);
        }
        if (isAccountPracticeScope(scope)) {
          queueCloudBankUpdate(scope, saved);
        }
        return edited.question;
      });
    },
    [bankDb, enqueueBankJob, scope],
  );

  const hasCustomLegacyAiClone = useMemo(
    () => Boolean(findCustomLegacyAiBank(banks)),
    [banks],
  );
  const legacyAvailable =
    !hasCustomLegacyAiClone && canRestoreLegacyBank(scope, progressByBank[BUILTIN_AI_BANK_ID]);
  const switchableBanks = useMemo(() => {
    const raw = dedupeSwitchableBanks(legacyAvailable ? [...banks, BUILTIN_AI_BANK] : banks, activeBankId);
    if (Object.keys(builtinOverrides).length === 0) return raw;
    return raw.map((b) => (isBuiltinBankId(b.id) ? applyBuiltinQuestionOverride(b, builtinOverrides[b.id]) : b));
  }, [activeBankId, banks, builtinOverrides, legacyAvailable]);
  const activeBank = useMemo(
    () => switchableBanks.find((b) => b.id === activeBankId) ?? BUILTIN_GUIDE_BANK,
    [activeBankId, switchableBanks],
  );

  const activeViewModel = useMemo(() => buildBankViewModel(activeBank), [activeBank]);

  return {
    ready,
    loading: !ready,
    error,
    migratedFromV1,
    banks,
    switchableBanks,
    activeBank,
    activeBankId: activeBank.id,
    activeViewModel,
    progressByBank,
    getProgressFor,
    storeApiFor,
    switchBank,
    selectBank: switchBank,
    importNewBank,
    saveBank,
    renameBank,
    deleteBank,
    clearBankProgress,
    updateActiveProgress,
    saveQuestionAiAnalysis,
    updateQuestion,
  };
}
