import { motion, useReducedMotionConfig } from 'motion/react';
import {
  FluidExpand,
  FluidModal,
  FluidModalSurface,
  PHASE7D_REDUCED_MS,
  PHASE7D_SWITCH_MS,
  PHASE7D_SWITCH_PX,
  QuestionSheetDrawer,
  RollingNumber,
  SkeletonShimmer,
  SPRING_SNAPPY,
  SPRING_TACTILE,
  useModalFocus,
} from '../components/motion';
import { ElasticTabCapsule } from '../components/motion/ElasticTabCapsule';
import { switchTabPanel } from '../components/motion/tabPanelTransition';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChapterMeta, MasteryLevel, Question, UserRecord, UserStore } from '../types/quiz';
import {
  formatAnswerText,
  formatElapsed,
  getOptionLabel,
  getOriginLabel,
  isObjectiveQuestion,
  sanitizeQuestionNote,
} from '../core/questionUtils';
import { computeSessionResult } from '../core/quizEngine';
import type { QuestionEditPatch } from '../core/questionEdit';
import { TYPE_NAME } from '../data/catalog';
import { Icon, type IconName } from '../components/Icons';
import { QuestionEditModal } from '../components/QuizEdit/QuestionEditModal';
import {
  FlagIcon,
  formatCountdown,
  getCountdownUrgency,
  gradeMockExamDrafts,
  type MockExamDraftChoice,
} from '../features/mock-exam';
import {
  AiExplainDrawer,
  AiTutorInlinePanel,
  useAiQuestionTutor,
} from '../components/ApiSettings/AiQuestionTutor';
import { RichContent } from '../components/RichContent';
import { usePracticeScope } from '../hooks/practiceScope';
import { type ShortAnswerMode, useWorkspacePrefs } from '../hooks/useWorkspacePrefs';
import {
  isApiConfigReady,
  loadApiConfig,
  requestOpenApiSettings,
  subscribeApiConfig,
  type ApiConfig,
} from '../services/apiConfig';
import { LlmApiError } from '../services/llmClient';
import { gradeShortAnswer, type SubjectiveGradeFeedback } from '../services/quizAiService';
import type { Notify, QuizActions, ResultSpec, SessionSpec } from './quizTypes';

interface QuizSessionProps {
  spec: SessionSpec;
  bankId?: string;
  bankName?: string;
  chapters?: readonly ChapterMeta[];
  chapterById?: ReadonlyMap<number, ChapterMeta>;
  questionsById?: ReadonlyMap<string, Question>;
  store: UserStore;
  actions: QuizActions;
  onSaveAiAnalysis?: (questionId: string, content: string, model?: string) => Promise<void> | void;
  onUpdateQuestion?: (questionId: string, patch: QuestionEditPatch) => Promise<void> | void;
  onNotify?: Notify;
  onExit: () => void;
  onFinish: (resultSpec: ResultSpec) => void;
}

type SheetFilter = 'all' | 'unanswered' | 'wrong' | 'fav' | 'flagged' | 'answered';

const FALLBACK_QUESTION: Question = {
  id: '__empty__',
  type: 'choice',
  chapter: 1,
  stem: '',
  options: [],
  answer: 0,
  explain: '',
  source: { origin: 'comprehensive_bank', file: '', ref: '' },
};

const MASTERY_OPTIONS: {
  level: MasteryLevel;
  label: string;
  hint: string;
  icon: IconName;
  tone: string;
}[] = [
  { level: 2, label: '完全会', hint: '计入已掌握', icon: 'circleCheck', tone: 'ok' },
  { level: 1, label: '有点模糊', hint: '归入错题本', icon: 'circleHelp', tone: 'warn' },
  { level: 0, label: '不会', hint: '重点攻克', icon: 'circleX', tone: 'bad' },
];

function formatUserChoiceText(q: Question, choice: number | number[] | boolean | undefined): string {
  if (choice === undefined) return '未作答';
  if (q.type === 'choice' && typeof choice === 'number') {
    return getOptionLabel(choice);
  }
  if (q.type === 'multi' && Array.isArray(choice)) {
    return choice.map((i) => getOptionLabel(i)).join('、');
  }
  if (q.type === 'tf' && typeof choice === 'boolean') {
    return choice ? '正确' : '错误';
  }
  return String(choice);
}

export function QuizSession({
  spec,
  bankName = 'QuizHub 题库',
  chapters = [],
  chapterById,
  questionsById,
  store,
  actions,
  onSaveAiAnalysis,
  onUpdateQuestion,
  onNotify,
  onExit,
  onFinish,
}: QuizSessionProps) {
  const { queue, config } = spec;
  const total = queue.length;
  const isMockExam = config.mode === 'mock_exam' || config.kind === 'mock_exam';
  const isMockReview = config.mode === 'mock_review' || config.kind === 'mock_review';

  const [reciteMode, setReciteMode] = useState<boolean>(
    () => !isMockExam && (config.mode === 'recite' || config.kind === 'recite'),
  );
  const isRecite = !isMockExam && reciteMode;
  const [editModalOpen, setEditModalOpen] = useState(false);

  const [currentIndex, setCurrentIndex] = useState(0);
  const navigationIndex = useRef(0);
  const finished = useRef(false);
  const reducedMotion = useReducedMotionConfig();
  const primaryTap = reducedMotion ? undefined : { scale: 0.97 };
  const qStageRef = useRef<HTMLDivElement>(null);
  const qSlideRef = useRef<HTMLElement>(null);
  const navDirRef = useRef<1 | -1 | 0>(0);
  const switchSeqRef = useRef(0);
  const activeAnimsRef = useRef<Animation[]>([]);
  const activeGhostRef = useRef<HTMLElement | null>(null);
  const pendingGhostRef = useRef<HTMLElement | null>(null);
  const pendingPrevHeightRef = useRef(0);
  const [sessionAnswers, setSessionAnswers] = useState<Record<string, UserRecord>>(() => {
    const base: Record<string, UserRecord> = { ...(spec.initialAnswers ?? {}) };
    if (isMockReview) {
      const reviewTs = Date.now();
      for (const item of queue) {
        if (isObjectiveQuestion(item.type) && !Object.prototype.hasOwnProperty.call(base, item.id)) {
          base[item.id] = { ok: 0, ts: reviewTs };
        }
      }
    }
    return base;
  });
  const [sessionMastery, setSessionMastery] = useState<Record<string, MasteryLevel>>({});
  const [multiDrafts, setMultiDrafts] = useState<Record<string, number[]>>({});
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>(() => {
    if (!isMockReview) return {};
    const initial: Record<string, boolean> = {};
    for (const item of queue) {
      if (!isObjectiveQuestion(item.type)) {
        initial[item.id] = true;
      }
    }
    return initial;
  });
  const [mockChoices, setMockChoices] = useState<Record<string, MockExamDraftChoice>>({});
  const [flaggedMap, setFlaggedMap] = useState<Record<string, boolean>>({});
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const confirmModalRef = useModalFocus(confirmSubmitOpen);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetFilter, setSheetFilter] = useState<SheetFilter>('all');

  const practiceScope = usePracticeScope();
  const { prefs, setAutoExplainOnWrong, setShortAnswerMode } = useWorkspacePrefs();
  const [apiConfig, setApiConfig] = useState<ApiConfig>(() => loadApiConfig(practiceScope));
  const [shortDrafts, setShortDrafts] = useState<Record<string, string>>(() => ({
    ...(spec.initialSubjectiveDrafts ?? {}),
  }));
  const [shortAiResults, setShortAiResults] = useState<Record<string, SubjectiveGradeFeedback>>({});
  const [shortAiLoading, setShortAiLoading] = useState(false);
  const [shortAiError, setShortAiError] = useState<{
    kind: 'missing-key' | 'api-error';
    message: string;
  } | null>(null);
  const shortAiAbortRef = useRef<AbortController | null>(null);
  const shortAiInFlightRef = useRef(false);
  const activeShortQuestionIdRef = useRef<string>('');
  const shortAiTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setApiConfig(loadApiConfig(practiceScope));
    return subscribeApiConfig(setApiConfig, practiceScope);
  }, [practiceScope]);

  useEffect(() => {
    if (shortAiError?.kind === 'missing-key' && isApiConfigReady(apiConfig)) {
      setShortAiError(null);
    }
  }, [apiConfig, shortAiError]);

  const isShortAiMode = prefs.shortAnswerMode === 'ai';

  const startedAtRef = useRef<number>(Date.now());
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAtRef.current));
    }, 250);
    return () => window.clearInterval(id);
  }, [spec.id]);

  const safeIndex = Math.min(Math.max(0, currentIndex), Math.max(0, total - 1));
  const rawQ: Question | undefined = queue[safeIndex];
  const q: Question | undefined = rawQ ? (questionsById?.get(rawQ.id) ?? rawQ) : undefined;

  const currentRecord: UserRecord | undefined =
    q && Object.prototype.hasOwnProperty.call(sessionAnswers, q.id)
      ? sessionAnswers[q.id]
      : undefined;
  const isGraded = currentRecord !== undefined;
  const isRevealed = q ? Boolean(revealedIds[q.id]) : false;
  const currentMastery: MasteryLevel | undefined =
    q && Object.prototype.hasOwnProperty.call(sessionMastery, q.id)
      ? sessionMastery[q.id]
      : undefined;
  const isFav = q ? store.fav[q.id] === true : false;
  const isLast = safeIndex >= total - 1;

  const chMeta = q ? chapterById?.get(q.chapter) : undefined;

  const mockChoicesRef = useRef(mockChoices);
  mockChoicesRef.current = mockChoices;
  const multiDraftsRef = useRef(multiDrafts);
  multiDraftsRef.current = multiDrafts;
  const shortDraftsRef = useRef(shortDrafts);
  shortDraftsRef.current = shortDrafts;
  const flaggedMapRef = useRef(flaggedMap);
  flaggedMapRef.current = flaggedMap;

  const isMockQuestionAnswered = useCallback(
    (item: Question): boolean => {
      if (item.type === 'choice' || item.type === 'tf') {
        return (
          Object.prototype.hasOwnProperty.call(mockChoicesRef.current, item.id) &&
          mockChoicesRef.current[item.id] !== undefined
        );
      }
      if (item.type === 'multi') {
        return (multiDraftsRef.current[item.id]?.length ?? 0) > 0;
      }
      return (shortDraftsRef.current[item.id] ?? '').trim().length > 0;
    },
    [],
  );

  const submitMockExam = useCallback(
    (timedOut: boolean) => {
      if (finished.current) return;
      finished.current = true;
      setConfirmSubmitOpen(false);
      const combinedObjective: Record<string, MockExamDraftChoice> = { ...mockChoicesRef.current };
      for (const [qId, picked] of Object.entries(multiDraftsRef.current)) {
        if (picked.length > 0) {
          combinedObjective[qId] = picked;
        }
      }
      const nowTs = Date.now();
      const gradedAnswers = gradeMockExamDrafts(
        queue,
        combinedObjective,
        shortDraftsRef.current,
        nowTs,
      );
      const finalElapsed = Math.max(0, nowTs - startedAtRef.current);
      const totalCount = queue.length;
      let answeredCountLocal = 0;
      let correctCount = 0;
      let wrongCount = 0;
      let unansweredCount = 0;
      const wrongQuestionIds: string[] = [];
      for (const item of queue) {
        const rec = Object.prototype.hasOwnProperty.call(gradedAnswers, item.id)
          ? gradedAnswers[item.id]
          : undefined;
        if (!rec) {
          unansweredCount += 1;
          wrongCount += 1;
          wrongQuestionIds.push(item.id);
        } else {
          answeredCountLocal += 1;
          if (rec.ok === 1) {
            correctCount += 1;
          } else {
            wrongCount += 1;
            wrongQuestionIds.push(item.id);
          }
        }
      }
      const result = {
        totalCount,
        answeredCount: answeredCountLocal,
        correctCount,
        wrongCount,
        unansweredCount,
        accuracyPct: totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0,
        completionPct: totalCount > 0 ? Math.round((answeredCountLocal / totalCount) * 100) : 0,
        elapsedMs: finalElapsed,
        elapsedFormatted: formatElapsed(finalElapsed),
        wrongQuestionIds,
      };
      const flaggedIds = queue
        .filter((item) => flaggedMapRef.current[item.id] === true)
        .map((item) => item.id);
      onFinish({
        id: spec.id,
        config,
        queue,
        answers: gradedAnswers,
        mastery: {},
        result,
        mockExam: {
          durationMinutes: config.mockExam?.durationMinutes ?? 60,
          timedOut,
          flaggedIds,
          subjectiveDrafts: { ...shortDraftsRef.current },
        },
      });
    },
    [config, onFinish, queue, spec.id],
  );

  const requestFinishMockExam = useCallback(() => {
    if (finished.current) return;
    const hasUnanswered = queue.some((item) => !isMockQuestionAnswered(item));
    const hasFlagged = queue.some((item) => flaggedMapRef.current[item.id] === true);
    if (hasUnanswered || hasFlagged) {
      setConfirmSubmitOpen(true);
      return;
    }
    submitMockExam(false);
  }, [isMockQuestionAnswered, queue, submitMockExam]);

  const totalMockDurationMs = Math.max(1, (config.mockExam?.durationMinutes ?? 60) * 60_000);
  const remainingMockMs = Math.max(0, totalMockDurationMs - elapsedMs);
  const countdownUrgency = getCountdownUrgency(remainingMockMs);

  useEffect(() => {
    if (!isMockExam || remainingMockMs > 0 || finished.current) return;
    onNotify?.('考试时间到，已自动交卷', 'info');
    submitMockExam(true);
  }, [isMockExam, onNotify, remainingMockMs, submitMockExam]);

  useEffect(() => {
    if (!confirmSubmitOpen) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setConfirmSubmitOpen(false);
      }
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [confirmSubmitOpen]);

  const finishSession = useCallback(
    (latestAnswers: Record<string, UserRecord>, latestMastery: Record<string, MasteryLevel>) => {
      if (finished.current) return;
      finished.current = true;
      const finalElapsed = Math.max(0, Date.now() - startedAtRef.current);
      const result = computeSessionResult(queue, latestAnswers, finalElapsed);
      onFinish({
        id: spec.id,
        config,
        queue,
        answers: latestAnswers,
        mastery: latestMastery,
        result,
      });
    },
    [config, onFinish, queue, spec.id],
  );

  const navigateToIndex = useCallback(
    (targetIdx: number) => {
      const clamped = Math.min(Math.max(0, targetIdx), Math.max(0, total - 1));
      if (clamped === navigationIndex.current) return;
      navDirRef.current = clamped > navigationIndex.current ? 1 : -1;

      const stage = qStageRef.current;
      const slide = qSlideRef.current;
      if (stage && slide && typeof slide.animate === 'function') {
        const clone = slide.cloneNode(true) as HTMLElement;
        clone.removeAttribute('id');
        clone.removeAttribute('data-testid');
        clone.querySelectorAll('[id], [data-testid]').forEach((el) => {
          el.removeAttribute('id');
          el.removeAttribute('data-testid');
        });
        clone.classList.add('q-stage__ghost');
        clone.setAttribute('aria-hidden', 'true');
        clone.setAttribute('inert', '');
        pendingGhostRef.current = clone;
        pendingPrevHeightRef.current = stage.getBoundingClientRect().height;
      }

      navigationIndex.current = clamped;
      setCurrentIndex(clamped);
    },
    [total],
  );

  const handlePrev = useCallback(() => {
    navigateToIndex(navigationIndex.current - 1);
  }, [navigateToIndex]);

  const handleNext = useCallback(() => {
    if (navigationIndex.current < total - 1) {
      navigateToIndex(navigationIndex.current + 1);
    } else if (isMockExam) {
      requestFinishMockExam();
    } else if (
      isMockReview ||
      (isRecite &&
        Object.keys(sessionAnswers).length === 0 &&
        Object.keys(sessionMastery).length === 0)
    ) {
      onExit();
    } else {
      finishSession(sessionAnswers, sessionMastery);
    }
  }, [
    finishSession,
    isMockExam,
    isMockReview,
    isRecite,
    onExit,
    requestFinishMockExam,
    sessionAnswers,
    sessionMastery,
    total,
  ]);

  const handleSelfCheck = useCallback(
    (level: MasteryLevel) => {
      if (!q) return;
      const record = actions.rateSubjective(q.id, level);
      setRevealedIds((prev) => (prev[q.id] ? prev : { ...prev, [q.id]: true }));
      setSessionMastery((prev) => ({ ...prev, [q.id]: level }));
      setSessionAnswers((prev) => ({ ...prev, [q.id]: record }));
    },
    [actions, q],
  );

  useLayoutEffect(() => {
    const seq = ++switchSeqRef.current;
    activeAnimsRef.current.forEach((anim) => {
      try {
        anim.cancel();
      } catch {
        // Ignore cancelled Web Animations
      }
    });
    activeAnimsRef.current = [];
    if (activeGhostRef.current?.parentNode) {
      activeGhostRef.current.parentNode.removeChild(activeGhostRef.current);
    }
    activeGhostRef.current = null;

    const stage = qStageRef.current;
    const slide = qSlideRef.current;
    const ghost = pendingGhostRef.current;
    const prevHeight = pendingPrevHeightRef.current;
    pendingGhostRef.current = null;
    pendingPrevHeightRef.current = 0;

    if (!stage || !slide || !ghost || typeof slide.animate !== 'function') {
      if (stage) stage.style.height = '';
      return;
    }

    stage.appendChild(ghost);
    activeGhostRef.current = ghost;

    const nextHeight = slide.getBoundingClientRect().height;
    if (prevHeight > 0 && Math.abs(nextHeight - prevHeight) > 1) {
      stage.style.height = `${prevHeight}px`;
      void stage.offsetHeight;
      stage.style.height = `${nextHeight}px`;
    }

    const dir = navDirRef.current || 1;
    const dur = reducedMotion ? PHASE7D_REDUCED_MS : PHASE7D_SWITCH_MS;
    const dist = reducedMotion ? 0 : PHASE7D_SWITCH_PX;
    const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';

    const outAnim = ghost.animate(
      [
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
        { transform: `translate3d(${-dir * dist * 0.45}px, 0, 0)`, opacity: 0, offset: 0.35 },
        { transform: `translate3d(${-dir * dist}px, 0, 0)`, opacity: 0 },
      ],
      { duration: dur, easing, fill: 'forwards' },
    );

    const inAnim = slide.animate(
      [
        { transform: `translate3d(${dir * dist}px, 0, 0)`, opacity: 0 },
        { transform: `translate3d(${dir * dist * 0.55}px, 0, 0)`, opacity: 0, offset: 0.22 },
        { transform: 'translate3d(0, 0, 0)', opacity: 1 },
      ],
      { duration: dur, easing, fill: 'forwards' },
    );

    activeAnimsRef.current = [outAnim, inAnim];

    const cleanup = () => {
      if (seq !== switchSeqRef.current) return;
      if (activeGhostRef.current?.parentNode) {
        activeGhostRef.current.parentNode.removeChild(activeGhostRef.current);
      }
      activeGhostRef.current = null;
      activeAnimsRef.current = [];
      stage.style.height = '';
    };

    inAnim.onfinish = cleanup;
    inAnim.oncancel = cleanup;
  }, [q?.id, reducedMotion]);

  useEffect(() => {
    return () => {
      activeAnimsRef.current.forEach((anim) => {
        try {
          anim.cancel();
        } catch {
          // Ignore
        }
      });
      activeAnimsRef.current = [];
      if (activeGhostRef.current?.parentNode) {
        activeGhostRef.current.parentNode.removeChild(activeGhostRef.current);
      }
      activeGhostRef.current = null;
    };
  }, []);

  useEffect(() => {
    activeShortQuestionIdRef.current = q?.id ?? '';
    shortAiAbortRef.current?.abort();
    shortAiAbortRef.current = null;
    shortAiInFlightRef.current = false;
    setShortAiLoading(false);
    setShortAiError(null);
  }, [q?.id]);

  useEffect(() => {
    return () => {
      shortAiAbortRef.current?.abort();
      shortAiAbortRef.current = null;
      shortAiInFlightRef.current = false;
    };
  }, []);

  const handleSwitchShortMode = useCallback(
    (mode: ShortAnswerMode) => {
      if (mode === 'self') {
        shortAiAbortRef.current?.abort();
        shortAiAbortRef.current = null;
        shortAiInFlightRef.current = false;
        setShortAiLoading(false);
        setShortAiError(null);
      }
      setShortAnswerMode(mode);
    },
    [setShortAnswerMode],
  );

  const handleSubmitShortAi = useCallback(async () => {
    if (!q || shortAiLoading || shortAiInFlightRef.current) return;
    const draftText = (shortDrafts[q.id] ?? '').trim();
    if (!draftText) return;

    const latestConfig = loadApiConfig(practiceScope);
    setApiConfig(latestConfig);
    if (!isApiConfigReady(latestConfig)) {
      setShortAiError({
        kind: 'missing-key',
        message: '尚未配置大模型 API Key 或模型名称，请先完成 API 配置，或切回免费的三级自评模式。',
      });
      return;
    }

    shortAiAbortRef.current?.abort();
    const controller = new AbortController();
    shortAiAbortRef.current = controller;
    shortAiInFlightRef.current = true;

    const targetQuestion = q;
    const targetQuestionId = targetQuestion.id;
    const targetExplain =
      (targetQuestion.explain ?? '').trim() || (targetQuestion.explanation ?? '').trim();

    setShortAiLoading(true);
    setShortAiError(null);

    try {
      const { feedback } = await gradeShortAnswer(
        {
          stem: targetQuestion.stem,
          answer: targetQuestion.answer,
          explain: targetExplain || undefined,
          keyPoints: targetQuestion.keyPoints,
          userAnswer: draftText,
          type: targetQuestion.type,
          chapter: targetQuestion.chapter,
        },
        { signal: controller.signal, practiceScope },
      );

      if (controller.signal.aborted || activeShortQuestionIdRef.current !== targetQuestionId) {
        return;
      }

      setShortAiResults((prev) => ({ ...prev, [targetQuestionId]: feedback }));
      handleSelfCheck(feedback.suggestedLevel);
    } catch (err) {
      if (controller.signal.aborted || activeShortQuestionIdRef.current !== targetQuestionId) {
        return;
      }
      if (err instanceof LlmApiError && err.code === 'ABORTED') return;
      if (err instanceof LlmApiError && (err.code === 'NOT_CONFIGURED' || err.code === 'INVALID_URL')) {
        setShortAiError({ kind: 'missing-key', message: err.userMessage });
      } else {
        setShortAiError({
          kind: 'api-error',
          message:
            err instanceof LlmApiError ? err.userMessage : 'AI 批改失败，请稍后重试或切回三级自评。',
        });
      }
    } finally {
      if (shortAiAbortRef.current === controller) {
        shortAiAbortRef.current = null;
        shortAiInFlightRef.current = false;
      }
      if (!controller.signal.aborted && activeShortQuestionIdRef.current === targetQuestionId) {
        setShortAiLoading(false);
      }
    }
  }, [handleSelfCheck, practiceScope, q, shortAiLoading, shortDrafts]);

  const handleRetryShortAi = useCallback(() => {
    if (!q) return;
    setShortAiResults((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, q.id)) return prev;
      const next = { ...prev };
      delete next[q.id];
      return next;
    });
    setShortAiError(null);
    window.requestAnimationFrame(() => {
      shortAiTextareaRef.current?.focus();
    });
  }, [q]);

  const tutor = useAiQuestionTutor({
    question: q ?? FALLBACK_QUESTION,
    userRecord: currentRecord,
    isGraded,
    isRevealed: isRevealed || isRecite,
    chapterTitle: chMeta?.short,
    bankName,
    store,
    autoExplainOnWrong: prefs.autoExplainOnWrong,
    onToggleAutoExplain: setAutoExplainOnWrong,
    onSuggestedMastery: q && !isObjectiveQuestion(q.type) ? handleSelfCheck : undefined,
    onSaveAiAnalysis,
  });

  const handleSelfCheckWithAutoExplain = useCallback(
    (level: MasteryLevel) => {
      if (!q) return;
      const record = actions.rateSubjective(q.id, level);
      setRevealedIds((prev) => (prev[q.id] ? prev : { ...prev, [q.id]: true }));
      setSessionMastery((prev) => ({ ...prev, [q.id]: level }));
      setSessionAnswers((prev) => ({ ...prev, [q.id]: record }));
      if (prefs.autoExplainOnWrong && level < 2) {
        void tutor.runExplain(false, record);
      }
    },
    [actions, prefs.autoExplainOnWrong, q, tutor],
  );

  const handleSaveQuestionEdit = useCallback(
    async (patch: QuestionEditPatch) => {
      if (!q || !onUpdateQuestion) return;
      await onUpdateQuestion(q.id, patch);
      setEditModalOpen(false);
      onNotify?.('题目已更新', 'success');
    },
    [onNotify, onUpdateQuestion, q],
  );

  const handleChoicePick = useCallback(
    (optionIdx: number) => {
      if (!q || q.type !== 'choice' || isRecite) return;
      const optCount = q.options?.length ?? 0;
      if (optionIdx < 0 || optionIdx >= optCount) return;
      if (isMockExam) {
        setMockChoices((prev) => ({ ...prev, [q.id]: optionIdx }));
        return;
      }
      if (isGraded) return;
      const { record, isCorrect } = actions.answerObjective(q, optionIdx);
      setSessionAnswers((prev) => ({ ...prev, [q.id]: record }));
      if (prefs.autoExplainOnWrong && !isCorrect) {
        void tutor.runExplain(false, record);
      }
    },
    [actions, isGraded, isMockExam, isRecite, prefs.autoExplainOnWrong, q, tutor],
  );

  const handleMultiToggle = useCallback(
    (optionIdx: number) => {
      if (!q || q.type !== 'multi' || isRecite || (!isMockExam && isGraded)) return;
      const optCount = q.options?.length ?? 0;
      if (optionIdx < 0 || optionIdx >= optCount) return;
      setMultiDrafts((prev) => {
        const cur = prev[q.id] ?? [];
        const exists = cur.includes(optionIdx);
        const next = exists
          ? cur.filter((x) => x !== optionIdx)
          : [...cur, optionIdx].sort((a, b) => a - b);
        return { ...prev, [q.id]: next };
      });
    },
    [isGraded, isMockExam, isRecite, q],
  );

  const handleSubmitMulti = useCallback(() => {
    if (isMockExam || isRecite || !q || q.type !== 'multi' || isGraded) return;
    const picked = multiDrafts[q.id] ?? [];
    if (picked.length === 0) return;
    const { record, isCorrect } = actions.answerObjective(q, picked);
    setSessionAnswers((prev) => ({ ...prev, [q.id]: record }));
    if (prefs.autoExplainOnWrong && !isCorrect) {
      void tutor.runExplain(false, record);
    }
  }, [actions, isGraded, isMockExam, isRecite, multiDrafts, prefs.autoExplainOnWrong, q, tutor]);

  const handleTfPick = useCallback(
    (val: boolean) => {
      if (!q || q.type !== 'tf' || isRecite) return;
      if (isMockExam) {
        setMockChoices((prev) => ({ ...prev, [q.id]: val }));
        return;
      }
      if (isGraded) return;
      const { record, isCorrect } = actions.answerObjective(q, val);
      setSessionAnswers((prev) => ({ ...prev, [q.id]: record }));
      if (prefs.autoExplainOnWrong && !isCorrect) {
        void tutor.runExplain(false, record);
      }
    },
    [actions, isGraded, isMockExam, isRecite, prefs.autoExplainOnWrong, q, tutor],
  );

  const handleToggleFlag = useCallback(() => {
    if (!q || !isMockExam) return;
    setFlaggedMap((prev) => ({ ...prev, [q.id]: !prev[q.id] }));
  }, [isMockExam, q]);

  const handleReveal = useCallback(() => {
    if (isMockExam || !q) return;
    setRevealedIds((prev) => (prev[q.id] ? prev : { ...prev, [q.id]: true }));
  }, [isMockExam, q]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!q) return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.keyCode === 229) {
        return;
      }
      if (
        document.querySelector(
          '[aria-modal="true"]:not([data-fluid-exiting], [data-fluid-exiting] *), dialog[open], .wb-modal-backdrop',
        )
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const hasClosest = Boolean(target && typeof target.closest === 'function');
      if (
        hasClosest &&
        target!.closest(
          'input, textarea, select, [role="textbox"], [contenteditable="true"], [contenteditable]:not([contenteditable="false"])',
        )
      ) {
        return;
      }

      const onInteractive = Boolean(
        hasClosest &&
          target!.closest(
            'button, a[href], summary, [role="button"], [role="link"], [role="tab"]',
          ),
      );
      const isFocusedMultiOption = Boolean(
        hasClosest && q.type === 'multi' && !isGraded && target!.closest('.option-btn--multi'),
      );
      const isFocusedActiveSelfCheck = Boolean(
        hasClosest &&
          isGraded &&
          !isObjectiveQuestion(q.type) &&
          target!.closest('.selfcheck-btn.is-active'),
      );
      if (
        e.key === 'Enter' &&
        onInteractive &&
        !isFocusedMultiOption &&
        !isFocusedActiveSelfCheck
      ) {
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
        return;
      }

      if ((q.type === 'choice' || q.type === 'multi') && !isRecite && (isMockExam || !isGraded)) {
        let optIdx = -1;
        if (e.key >= '1' && e.key <= '4') {
          optIdx = Number(e.key) - 1;
        } else if (/^[a-dA-D]$/.test(e.key)) {
          optIdx = e.key.toLowerCase().charCodeAt(0) - 97;
        }
        const optCount = q.options?.length ?? 0;
        if (optIdx >= 0 && optIdx < optCount) {
          e.preventDefault();
          if (q.type === 'choice') {
            handleChoicePick(optIdx);
          } else {
            handleMultiToggle(optIdx);
          }
          return;
        }
      }

      if (q.type === 'tf' && !isRecite && (isMockExam || !isGraded)) {
        if (e.key === '1') {
          e.preventDefault();
          handleTfPick(true);
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          handleTfPick(false);
          return;
        }
      }

      if (e.key === 'Enter' && !isMockExam) {
        if (isRecite) {
          e.preventDefault();
          handleNext();
          return;
        }
        if (q.type === 'multi') {
          if (!isGraded) {
            e.preventDefault();
            if ((multiDrafts[q.id]?.length ?? 0) > 0) {
              handleSubmitMulti();
            }
            return;
          }
          e.preventDefault();
          handleNext();
          return;
        }

        if (q.type === 'choice' || q.type === 'tf') {
          if (isGraded) {
            e.preventDefault();
            handleNext();
          }
          return;
        }

        if (q.type === 'short' || q.type === 'analysis') {
          if (isGraded && (!isShortAiMode || (!shortAiLoading && Boolean(shortAiResults[q.id])))) {
            e.preventDefault();
            handleNext();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleChoicePick,
    handleMultiToggle,
    handleNext,
    handlePrev,
    handleSubmitMulti,
    handleTfPick,
    isGraded,
    isMockExam,
    isRecite,
    isShortAiMode,
    multiDrafts,
    q,
    shortAiLoading,
    shortAiResults,
  ]);

  const answeredCount = useMemo(() => {
    if (isMockExam) {
      return queue.filter((item) => {
        if (item.type === 'choice' || item.type === 'tf') {
          return Object.prototype.hasOwnProperty.call(mockChoices, item.id) && mockChoices[item.id] !== undefined;
        }
        if (item.type === 'multi') return (multiDrafts[item.id]?.length ?? 0) > 0;
        return (shortDrafts[item.id] ?? '').trim().length > 0;
      }).length;
    }
    return Object.keys(sessionAnswers).length;
  }, [isMockExam, mockChoices, multiDrafts, queue, sessionAnswers, shortDrafts]);

  const liveSessionStats = useMemo(() => {
    const records = Object.values(sessionAnswers);
    const answered = records.length;
    let correct = 0;
    for (const rec of records) {
      if (rec.ok === 1) correct += 1;
    }
    const accuracyPct = answered > 0 ? Math.round((correct / answered) * 100) : 0;
    return { answered, correct, accuracyPct };
  }, [sessionAnswers]);

  const sheetItems = useMemo(() => {
    return queue.map((item, idx) => {
      const flagged = isMockExam && flaggedMap[item.id] === true;
      if (isMockExam) {
        const answered =
          item.type === 'choice' || item.type === 'tf'
            ? Object.prototype.hasOwnProperty.call(mockChoices, item.id) && mockChoices[item.id] !== undefined
            : item.type === 'multi'
              ? (multiDrafts[item.id]?.length ?? 0) > 0
              : (shortDrafts[item.id] ?? '').trim().length > 0;
        const status: 'answered' | 'unanswered' = answered ? 'answered' : 'unanswered';
        return { item, idx, status, starred: store.fav[item.id] === true, flagged };
      }
      const rec = Object.prototype.hasOwnProperty.call(sessionAnswers, item.id)
        ? sessionAnswers[item.id]
        : undefined;
      const status: 'correct' | 'wrong' | 'unanswered' = !rec
        ? 'unanswered'
        : rec.ok === 1
          ? 'correct'
          : 'wrong';
      const starred = store.fav[item.id] === true;
      return { item, idx, status, starred, flagged: false };
    });
  }, [flaggedMap, isMockExam, mockChoices, multiDrafts, queue, sessionAnswers, shortDrafts, store.fav]);

  const sheetCounts = useMemo(() => {
    let unanswered = 0;
    let answered = 0;
    let wrong = 0;
    let fav = 0;
    let flagged = 0;
    for (const entry of sheetItems) {
      if (entry.status === 'unanswered') unanswered += 1;
      if (entry.status === 'answered') answered += 1;
      if (entry.status === 'wrong') wrong += 1;
      if (entry.starred) fav += 1;
      if (entry.flagged) flagged += 1;
    }
    return {
      all: sheetItems.length,
      unanswered,
      answered,
      wrong,
      fav,
      flagged,
    };
  }, [sheetItems]);

  const filteredSheetItems = useMemo(() => {
    if (sheetFilter === 'all') return sheetItems;
    return sheetItems.filter((entry) => {
      if (sheetFilter === 'unanswered') return entry.status === 'unanswered';
      if (sheetFilter === 'answered') return entry.status === 'answered';
      if (sheetFilter === 'wrong') return entry.status === 'wrong';
      if (sheetFilter === 'flagged') return entry.flagged;
      return entry.starred;
    });
  }, [sheetFilter, sheetItems]);

  if (!q) {
    return (
      <div className="page-wrap page-wrap--quiz">
        <div className="empty-card">
          <p>当前题组为空，请返回重新选择筛选条件。</p>
          <button type="button" data-testid="quiz-exit" className="btn btn--primary" onClick={onExit}>
            返回刷题首页
          </button>
        </div>
      </div>
    );
  }

  const chapterTagText = chMeta ? `第 ${q.chapter} 章 · ${chMeta.short}` : `第 ${q.chapter} 章`;
  const originLabel = getOriginLabel(q.source?.origin ?? 'comprehensive_bank');
  const sourceTagText = `${originLabel}${q.source?.ref ? ` · ${q.source.ref}` : ''}`;
  const progressPct = total > 0 ? Math.round(((safeIndex + 1) / total) * 100) : 100;
  const baseExplainText = (q.explain ?? '').trim() || (q.explanation ?? '').trim();
  const cleanSourceNote = sanitizeQuestionNote(q.source?.note);
  const hasAnswerAnalysisContent = isObjectiveQuestion(q.type)
    ? (isGraded && Boolean(currentRecord)) || isRecite
    : isRevealed || isRecite || (isShortAiMode && Boolean(shortAiResults[q.id]));

  const isFlagged = isMockExam && q ? flaggedMap[q.id] === true : false;
  const effectiveIsGraded = isMockExam ? false : isGraded || isRecite;
  const selectedMulti =
    q.type === 'multi'
      ? isGraded && !isMockExam && Array.isArray(currentRecord?.choice)
        ? currentRecord.choice
        : (multiDrafts[q.id] ?? [])
      : [];
  const selectedMultiSet = new Set(selectedMulti);
  const multiSubmitDisabled = effectiveIsGraded || selectedMulti.length === 0;
  const shortSubmitDisabled = shortAiLoading || !(shortDrafts[q.id] ?? '').trim();
  const mobileSubmitDisabled = q.type === 'multi' ? multiSubmitDisabled : shortSubmitDisabled;
  const correctMultiSet =
    q.type === 'multi' && Array.isArray(q.answer) ? new Set<number>(q.answer) : new Set<number>();

  return (
    <div className={`page-wrap page-wrap--session${!isMockExam && tutor.drawerOpen ? ' has-drawer' : ''}`}>
      <div className="session-topbar">
        <div className="session-topbar__row">
          <button
            type="button"
            data-testid="quiz-exit"
            className="btn btn--ghost btn--sm soft-control-pill"
            onClick={onExit}
          >
            <Icon name="arrowLeft" size={15} />
            {isMockExam ? '退出考场' : isMockReview ? '返回诊断报告' : isRecite ? '退出背题' : '退出刷题'}
          </button>

          <div className="session-topbar__center">
            <span className="session-bank-name" title={bankName}>
              {bankName}
            </span>
            <span data-testid="quiz-mode-title" className="session-mode-title">
              {isRecite && config.mode !== 'recite' ? `${config.title} · 背题` : config.title}
            </span>
            <span data-testid="quiz-progress-text" className="session-progress-text">
              <RollingNumber value={`${safeIndex + 1} / ${total}`} durationMs={900} staggerMs={40} />
            </span>
          </div>

          <div className="session-topbar__right">
            {!isMockExam && !isRecite && liveSessionStats.answered > 0 && (
              <span
                data-testid="session-live-score"
                className="session-live-score"
                aria-label="实时得分与正确率"
              >
                <span>得分</span>
                <RollingNumber
                  className="session-live-score__num"
                  value={liveSessionStats.correct * 4}
                  durationMs={900}
                  staggerMs={40}
                />
                <span aria-hidden="true">·</span>
                <RollingNumber
                  className="session-live-score__num"
                  value={liveSessionStats.accuracyPct}
                  suffix="%"
                  durationMs={900}
                  staggerMs={40}
                />
              </span>
            )}
            {!isMockExam && (
              <div
                className="recite-mode-toggle elastic-tabs"
                role="group"
                aria-label="作答与背题切换"
                data-testid="recite-mode-toggle"
              >
                <ElasticTabCapsule selected={isRecite} selector="[aria-pressed='true']" />
                <button
                  type="button"
                  data-testid="mode-toggle-practice"
                  aria-pressed={!isRecite}
                  className={`recite-mode-toggle__btn${!isRecite ? ' is-active' : ''}`}
                  onClick={() => switchTabPanel('practice', isRecite ? -1 : 0, () => setReciteMode(false))}
                >
                  做题
                </button>
                <button
                  type="button"
                  data-testid="mode-toggle-recite"
                  aria-pressed={isRecite}
                  className={`recite-mode-toggle__btn${isRecite ? ' is-active' : ''}`}
                  onClick={() => switchTabPanel('practice', isRecite ? 0 : 1, () => setReciteMode(true))}
                >
                  背题
                </button>
              </div>
            )}
            {isMockExam ? (
              <span
                className={`session-timer session-timer--countdown${
                  countdownUrgency === 'warning'
                    ? ' is-warning'
                    : countdownUrgency === 'critical'
                      ? ' is-critical'
                      : ''
                }`}
                data-urgency={countdownUrgency}
                aria-label="剩余时间"
              >
                <Icon name="clock" size={14} />
                <RollingNumber
                  data-testid="quiz-timer"
                  value={formatCountdown(remainingMockMs)}
                  durationMs={900}
                  staggerMs={40}
                />
              </span>
            ) : (
              <span className="session-timer" aria-label="已用时">
                <Icon name="clock" size={14} />
                <RollingNumber
                  data-testid="quiz-timer"
                  value={formatElapsed(elapsedMs)}
                  durationMs={900}
                  staggerMs={40}
                />
              </span>
            )}
            <button
              type="button"
              data-testid="btn-toggle-sheet"
              className={`btn btn--ghost btn--sm soft-control-pill${sheetOpen ? ' is-active' : ''}`}
              aria-expanded={sheetOpen}
              onClick={() => setSheetOpen((prev) => !prev)}
            >
              <Icon name="grid" size={14} />
              答题卡 (<RollingNumber value={`${answeredCount}/${total}`} durationMs={900} staggerMs={40} />)
            </button>
          </div>
        </div>

        <div
          data-testid="quiz-progress-bar"
          role="progressbar"
          aria-label="当前答题进度"
          aria-valuemin={1}
          aria-valuenow={safeIndex + 1}
          aria-valuemax={total}
          className="session-progress-track"
        >
          <div className="session-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>
      </div>

      <div className={`workspace-layout${!isMockExam && tutor.drawerOpen ? ' has-drawer' : ''}`}>
        <div className="workspace-main">
          <div
            ref={qStageRef}
            className="q-stage"
            data-testid="question-stage"
            data-switch-dir={navDirRef.current}
          >
            <article ref={qSlideRef} key={q.id} className="question-card q-stage__slide">
            <div className="question-card__head">
              <div className="question-card__tags">
                <span className="pill pill--index">第 {safeIndex + 1} 题</span>
                <span data-testid="q-chapter-tag" className="pill pill--neutral">
                  {chapterTagText}
                </span>
                <span data-testid="q-type-tag" className={`pill pill--type pill--type-${q.type}`}>
                  {TYPE_NAME[q.type]}
                </span>
                <span data-testid="q-source-tag" className="pill pill--subtle">
                  {sourceTagText}
                </span>
                {q.aiInferredAnswer === true && (
                  <span data-testid="q-ai-inferred-badge" className="pill pill--warn">
                    AI 推断答案
                  </span>
                )}
              </div>

              <div className="question-card__actions">
                {isMockExam && (
                  <button
                    type="button"
                    data-testid="btn-flag-uncertain"
                    className={`btn-flag soft-control-pill${isFlagged ? ' is-flagged' : ''}`}
                    aria-pressed={isFlagged ? 'true' : 'false'}
                    onClick={handleToggleFlag}
                  >
                    <FlagIcon size={15} />
                    <span>{isFlagged ? '已标存疑' : '标记存疑'}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid="btn-star"
                  className={`btn-star${isFav ? ' is-starred' : ''}`}
                  aria-pressed={isFav ? 'true' : 'false'}
                  onClick={() => actions.toggleFav(q.id)}
                >
                  <Icon name={isFav ? 'starFill' : 'star'} size={15} />
                  <span>{isFav ? '已收藏' : '收藏'}</span>
                </button>
              </div>
            </div>

            <div data-testid="q-stem" className="question-stem">
              <RichContent content={q.stem} />
            </div>

            {q.type === 'choice' && (
              <div className="option-list" role="group" aria-label="单选题选项">
                {(q.options ?? []).map((optText, idx) => {
                  const isCorrectOption = !isMockExam && (isGraded || isRecite) && q.answer === idx;
                  const isUserWrong =
                    !isMockExam && isGraded && currentRecord?.choice === idx && q.answer !== idx;
                  const isUserPicked = isMockExam
                    ? mockChoices[q.id] === idx
                    : currentRecord?.choice === idx;
                  const stateCls = isCorrectOption
                    ? ' is-correct'
                    : isUserWrong
                      ? ' is-wrong'
                      : isUserPicked
                        ? ' is-selected'
                        : '';
                  return (
                    <motion.button
                      key={idx}
                      type="button"
                      data-testid={`quiz-option-${idx}`}
                      disabled={!isMockExam && (isGraded || isRecite)}
                      className={`option-btn${stateCls}`}
                      initial={false}
                      whileTap={(!isMockExam && (isGraded || isRecite)) || reducedMotion ? undefined : { scale: 0.98 }}
                      animate={{ x: !reducedMotion && isUserWrong ? [0, -5, 5, -3.5, 2.5, 0] : 0 }}
                      transition={{ ...SPRING_TACTILE, x: { duration: 0.32 } }}
                      onClick={() => handleChoicePick(idx)}
                    >
                      <span className="option-btn__badge" aria-hidden="true">
                        {getOptionLabel(idx)}
                      </span>
                      <span className="option-btn__text">
                        <RichContent inline content={optText} />
                      </span>
                      {!isMockExam && (isGraded || isRecite) && (isCorrectOption || isUserWrong) && (
                        <motion.span className="option-btn__mark" aria-hidden="true" initial={reducedMotion ? false : { scale: 0.6 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
                          {isCorrectOption ? (
                            <svg className="phase7d-check-svg" width="16" height="16" viewBox="0 0 18 18" fill="none">
                              <path className="phase7d-check-path" d="M4.5 9.5L7.6 12.6L13.8 5.8" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          ) : (
                            <Icon
                              name="x"
                              size={16}
                              strokeWidth={2.4}
                            />
                          )}
                        </motion.span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            )}

            {q.type === 'multi' && (
              <div className="multi-block">
                <div className="option-list" role="group" aria-label="多选题选项">
                  {(q.options ?? []).map((optText, idx) => {
                    const picked = selectedMultiSet.has(idx);
                    const shouldPick = correctMultiSet.has(idx);
                    let stateCls = '';
                    let markText = '';
                    if (isRecite && !isGraded) {
                      if (shouldPick) {
                        stateCls = ' is-correct';
                        markText = '✓';
                      }
                    } else if (isMockExam || !isGraded) {
                      if (picked) stateCls = ' is-selected';
                    } else if (shouldPick && picked) {
                      stateCls = ' is-correct';
                      markText = '✓';
                    } else if (shouldPick && !picked) {
                      stateCls = ' is-missed';
                      markText = '漏选';
                    } else if (!shouldPick && picked) {
                      stateCls = ' is-wrong';
                      markText = '✕';
                    }
                    return (
                      <motion.button
                        key={idx}
                        type="button"
                        data-testid={`quiz-option-${idx}`}
                        aria-pressed={picked ? 'true' : 'false'}
                        disabled={!isMockExam && (isGraded || isRecite)}
                        className={`option-btn option-btn--multi${stateCls}`}
                        initial={false}
                        whileTap={(!isMockExam && (isGraded || isRecite)) || reducedMotion ? undefined : { scale: 0.98 }}
                        animate={{ x: !reducedMotion && stateCls === ' is-wrong' ? [0, -5, 5, -3.5, 2.5, 0] : 0 }}
                        transition={{ ...SPRING_TACTILE, x: { duration: 0.32 } }}
                        onClick={() => handleMultiToggle(idx)}
                      >
                        <span className="option-btn__badge" aria-hidden="true">
                          {getOptionLabel(idx)}
                        </span>
                        <span className="option-btn__text">
                          <RichContent inline content={optText} />
                        </span>
                        {isMockExam || (!isGraded && !isRecite) ? (
                          <span
                            className={`option-btn__check${picked ? ' is-checked' : ''}`}
                            aria-hidden="true"
                          >
                            {picked && <Icon name="check" size={13} strokeWidth={2.6} />}
                          </span>
                        ) : (
                          markText && (
                            <motion.span className="option-btn__mark" aria-hidden="true" initial={reducedMotion ? false : { scale: 0.6 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
                              {markText}
                            </motion.span>
                          )
                        )}
                      </motion.button>
                    );
                  })}
                </div>

                {!isMockExam && !isRecite && (
                  <div className="multi-submit-row">
                    <motion.button
                      type="button"
                      data-testid="btn-submit-multi"
                      className="btn btn--primary"
                      disabled={multiSubmitDisabled}
                      whileTap={multiSubmitDisabled ? undefined : primaryTap}
                      transition={SPRING_TACTILE}
                      onClick={handleSubmitMulti}
                    >
                      <Icon name="checkSquare" size={16} />
                      确认提交
                      {!isGraded && selectedMulti.length > 0 ? `（已选 ${selectedMulti.length} 项）` : ''}
                    </motion.button>
                    {!isGraded && (
                      <span className="multi-hint">可多选，选齐全部正确项后点击“确认提交”判分</span>
                    )}
                  </div>
                )}
              </div>
            )}

            {q.type === 'tf' && (
              <div className="tf-grid" role="group" aria-label="判断题选项">
                {([true, false] as const).map((val) => {
                  const isCorrectVal = !isMockExam && (isGraded || isRecite) && q.answer === val;
                  const isWrongVal =
                    !isMockExam && isGraded && currentRecord?.choice === val && q.answer !== val;
                  const isMockPicked = isMockExam && mockChoices[q.id] === val;
                  const stateCls = isCorrectVal
                    ? ' is-correct'
                    : isWrongVal
                      ? ' is-wrong'
                      : isMockPicked
                        ? ' is-selected'
                        : '';
                  return (
                    <motion.button
                      key={String(val)}
                      type="button"
                      data-testid={val ? 'tf-btn-true' : 'tf-btn-false'}
                      disabled={!isMockExam && (isGraded || isRecite)}
                      className={`tf-btn${stateCls}`}
                      initial={false}
                      whileTap={(!isMockExam && (isGraded || isRecite)) || reducedMotion ? undefined : { scale: 0.98 }}
                      animate={{ x: !reducedMotion && isWrongVal ? [0, -5, 5, -3.5, 2.5, 0] : 0 }}
                      transition={{ ...SPRING_TACTILE, x: { duration: 0.32 } }}
                      onClick={() => handleTfPick(val)}
                    >
                      <motion.span className="tf-btn__icon" aria-hidden="true" initial={false}
                        animate={{ scale: isCorrectVal && !reducedMotion ? [0.6, 1] : 1 }} transition={SPRING_SNAPPY}
                      >
                        <Icon name={val ? 'check' : 'x'} size={18} strokeWidth={2.4} />
                      </motion.span>
                      <span>{val ? '正确' : '错误'}</span>
                    </motion.button>
                  );
                })}
              </div>
            )}

            {!isObjectiveQuestion(q.type) && isMockExam && (
              <div className="subjective-block">
                <textarea
                  data-testid="mock-subjective-textarea"
                  className="short-ai-textarea"
                  aria-label="模拟考主观题作答区"
                  rows={5}
                  placeholder="考场作答区：可在此梳理核心要点，交卷后可在错题复盘中对照参考答案与解析..."
                  value={shortDrafts[q.id] ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setShortDrafts((prev) => ({ ...prev, [q.id]: val }));
                  }}
                />
              </div>
            )}

            {!isObjectiveQuestion(q.type) && !isMockExam && !isRecite && (
              <div className="subjective-block">
                <div className="short-mode-bar" role="group" aria-label="简答题作答模式">
                  <button
                    type="button"
                    data-testid="short-mode-self"
                    aria-pressed={!isShortAiMode ? 'true' : 'false'}
                    className={`short-mode-btn${!isShortAiMode ? ' is-active' : ''}`}
                    onClick={() => handleSwitchShortMode('self')}
                  >
                    三级自评（默认）
                  </button>
                  <button
                    type="button"
                    data-testid="short-mode-ai"
                    aria-pressed={isShortAiMode ? 'true' : 'false'}
                    className={`short-mode-btn${isShortAiMode ? ' is-active' : ''}`}
                    onClick={() => handleSwitchShortMode('ai')}
                  >
                    AI 批改（消耗 API）
                  </button>
                </div>

                {isShortAiMode && !shortAiResults[q.id] && (
                  <div className="short-ai-panel">
                    <textarea
                      ref={shortAiTextareaRef}
                      data-testid="short-ai-textarea"
                      className="short-ai-textarea"
                      rows={4}
                      disabled={shortAiLoading}
                      placeholder="请输入你的简答题作答内容，点击「提交 AI 批改」后将对照参考答案给出评分与点评..."
                      value={shortDrafts[q.id] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setShortDrafts((prev) => ({ ...prev, [q.id]: val }));
                      }}
                    />

                    <div className="short-ai-actions">
                      <p data-testid="short-ai-cost-hint" className="short-ai-cost-hint">
                        AI 批改模式 · 点击提交后将调用当前 API 并消耗少量 Token，可随时切回免费三级自评
                      </p>
                      <motion.button
                        type="button"
                        data-testid="short-ai-submit"
                        className="btn btn--primary"
                        disabled={shortSubmitDisabled}
                        whileTap={shortSubmitDisabled ? undefined : primaryTap}
                        transition={SPRING_TACTILE}
                        onClick={() => void handleSubmitShortAi()}
                      >
                        {shortAiLoading ? 'AI 批改中...' : '提交 AI 批改'}
                      </motion.button>
                    </div>

                    {shortAiLoading && (
                      <SkeletonShimmer variant="ai-explain" label="AI 正在逐点批改并生成点评…" />
                    )}

                    {shortAiError?.kind === 'missing-key' && (
                      <div
                        data-testid="short-ai-missing-key"
                        className="short-ai-banner short-ai-banner--warn"
                        role="alert"
                      >
                        <div className="short-ai-banner__msg">{shortAiError.message}</div>
                        <div className="short-ai-banner__actions">
                          <button
                            type="button"
                            data-testid="short-ai-open-settings"
                            className="btn btn--primary btn--sm"
                            onClick={requestOpenApiSettings}
                          >
                            打开 API 配置
                          </button>
                          <button
                            type="button"
                            data-testid="short-ai-switch-self"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleSwitchShortMode('self')}
                          >
                            切回三级自评
                          </button>
                        </div>
                      </div>
                    )}

                    {shortAiError?.kind === 'api-error' && (
                      <div
                        data-testid="short-ai-error"
                        className="short-ai-banner short-ai-banner--bad"
                        role="alert"
                      >
                        <div className="short-ai-banner__msg">{shortAiError.message}</div>
                        <div className="short-ai-banner__actions">
                          <button
                            type="button"
                            data-testid="short-ai-switch-self"
                            className="btn btn--ghost btn--sm"
                            onClick={() => handleSwitchShortMode('self')}
                          >
                            切回三级自评
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!isShortAiMode && !isRevealed && (
                  <div className="reveal-box">
                    <p className="reveal-box__tip">
                      建议先在脑海或草稿中梳理核心采分关键词，再展开标准参考答案对照自评。
                    </p>
                    <motion.button
                      type="button"
                      data-testid="btn-reveal-answer"
                      className="btn btn--primary"
                      whileTap={primaryTap}
                      transition={SPRING_TACTILE}
                      onClick={handleReveal}
                    >
                      <Icon name="sparkles" size={16} />
                      显示参考答案
                    </motion.button>
                  </div>
                )}

                {isRevealed && (
                  <div className="selfcheck-panel" role="group" aria-label="主观题掌握程度自评">
                    <div className="selfcheck-panel__title">
                      请自评掌握程度（选“有点模糊”或“不会”将自动加入错题本）：
                    </div>
                    <div className="selfcheck-grid">
                      {MASTERY_OPTIONS.map((item) => {
                        const active = currentMastery === item.level;
                        return (
                          <button
                            key={item.level}
                            type="button"
                            data-testid={`selfcheck-${item.level}`}
                            aria-pressed={active ? 'true' : 'false'}
                            className={`selfcheck-btn selfcheck-btn--${item.tone}${active ? ' is-active' : ''}`}
                            onClick={() => handleSelfCheckWithAutoExplain(item.level)}
                          >
                            <span className="selfcheck-btn__main">
                              <Icon name={item.icon} size={17} />
                              <span>{item.label}</span>
                            </span>
                            <span className="selfcheck-btn__hint" aria-hidden="true">
                              {item.hint}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
            </article>
          </div>

          <div data-testid="workspace-mobile-bar" className="session-nav-bar workspace-mobile-bar">
            <button
              type="button"
              data-testid="btn-prev"
              className="btn btn--ghost"
              disabled={safeIndex === 0}
              onClick={handlePrev}
            >
              <Icon name="arrowLeft" size={16} />
              上一题
            </button>

            {!isMockExam && (
              <span className="shortcut-hint">
                <kbd>←</kbd> / <kbd>→</kbd> 切题 · <kbd>1–4</kbd> / <kbd>A–D</kbd> 选项 ·{' '}
                <kbd>1</kbd> / <kbd>0</kbd> 判断 · <kbd>Enter</kbd> 提交 / 下一题
              </span>
            )}

            {!isMockExam &&
              !isRecite &&
              ((q.type === 'multi' && !isGraded) ||
                (!isObjectiveQuestion(q.type) && isShortAiMode && !shortAiResults[q.id])) && (
              <motion.button
                type="button"
                data-testid="mobile-btn-submit"
                className="btn btn--primary mobile-only-bar-btn"
                disabled={mobileSubmitDisabled}
                whileTap={mobileSubmitDisabled ? undefined : primaryTap}
                transition={SPRING_TACTILE}
                onClick={
                  q.type === 'multi' ? handleSubmitMulti : () => void handleSubmitShortAi()
                }
              >
                {!isObjectiveQuestion(q.type) && shortAiLoading ? '批改中' : '提交'}
              </motion.button>
            )}

            <motion.button whileTap={primaryTap} transition={SPRING_TACTILE}
              type="button"
              data-testid="btn-next"
              className="btn btn--primary"
              onClick={handleNext}
            >
              {isLast
                ? isMockExam
                  ? '交卷'
                  : isMockReview
                    ? '完成复盘'
                    : isRecite &&
                        Object.keys(sessionAnswers).length === 0 &&
                        Object.keys(sessionMastery).length === 0
                      ? '完成背题'
                      : '完成交卷'
                : '下一题'}
              <Icon name="arrowRight" size={16} />
            </motion.button>
          </div>

          {!isMockExam && (
          <section
            className={`question-card answer-analysis-card${hasAnswerAnalysisContent ? '' : ' answer-analysis-card--empty'}`}
            aria-label="答案解析与 AI 助教"
          >
            <FluidExpand
              key={'feedback:' + q.id}
              open={Boolean(isObjectiveQuestion(q.type) && ((isGraded && currentRecord) || isRecite))}
            >
            {isObjectiveQuestion(q.type) && (currentRecord || isRecite) && (() => {
              const showReciteSummary = isRecite && !currentRecord;
              const statusIcon: IconName = showReciteSummary
                ? 'book'
                : currentRecord?.ok === 1
                  ? 'circleCheck'
                  : 'circleX';
              return (
              <div
                data-testid="quiz-feedback"
                className={`quiz-feedback ${
                  showReciteSummary
                    ? 'is-recite'
                    : currentRecord?.ok === 1
                      ? 'is-correct'
                      : 'is-wrong'
                }`}
              >
                <div className="quiz-feedback__head">
                  <strong className="quiz-feedback__status">
                    <Icon name={statusIcon} size={17} strokeWidth={2.1} />
                    {showReciteSummary
                      ? '背题模式 · 参考答案'
                      : currentRecord?.ok === 1
                        ? '回答正确'
                        : '回答错误'}
                  </strong>
                  <div className="quiz-feedback__head-tools">
                    <span className="quiz-feedback__ans">
                      {!showReciteSummary && currentRecord
                        ? `你的作答：${formatUserChoiceText(q, currentRecord.choice)} · `
                        : ''}
                      正确答案：
                      <strong>
                        <RichContent inline content={formatAnswerText(q)} />
                      </strong>
                    </span>
                    {onUpdateQuestion && (
                      <button
                        type="button"
                        data-testid="btn-edit-question"
                        className="btn-edit-question soft-control-pill"
                        onClick={() => setEditModalOpen(true)}
                      >
                        <Icon name="pen" size={13} />
                        编辑本题
                      </button>
                    )}
                  </div>
                </div>
                <div className="quiz-feedback__explain">
                  <strong>解析：</strong>
                  <RichContent
                    content={
                      baseExplainText ||
                      '暂无文字解析，可点击下方「AI 深度解析」获取详细思路与逐项排错。'
                    }
                  />
                </div>
                {cleanSourceNote && (
                  <div data-testid="quiz-feedback-note" className="quiz-feedback__note">
                    补充说明：{cleanSourceNote}
                  </div>
                )}
              </div>
              );
            })()}
            </FluidExpand>

            {!isObjectiveQuestion(q.type) && isShortAiMode && shortAiResults[q.id] && (
              <div className="short-ai-panel">
                <div data-testid="short-ai-result" className="short-ai-result">
                  <div className="short-ai-result__head">
                    <div className="short-ai-result__score-group">
                      <span
                        className={`ai-grade-score ${
                          shortAiResults[q.id]!.score >= 80
                            ? 'ai-grade-score--ok'
                            : shortAiResults[q.id]!.score >= 50
                              ? 'ai-grade-score--warn'
                              : 'ai-grade-score--bad'
                        }`}
                      >
                        <RollingNumber
                          value={shortAiResults[q.id]!.score}
                          suffix=" / 100"
                          durationMs={900}
                          staggerMs={40}
                        />
                      </span>
                      <span className="short-ai-result__level-badge">
                        建议掌握度：
                        {shortAiResults[q.id]!.suggestedLevel === 2
                          ? '完全会'
                          : shortAiResults[q.id]!.suggestedLevel === 1
                            ? '有点模糊'
                            : '不会'}
                      </span>
                    </div>
                    <button
                      type="button"
                      data-testid="short-ai-retry"
                      className="btn btn--ghost btn--sm"
                      onClick={handleRetryShortAi}
                    >
                      重新作答
                    </button>
                  </div>

                  {(shortDrafts[q.id] ?? '').trim() && (
                    <div className="short-ai-result__draft">
                      <span className="short-ai-result__draft-label">我的作答：</span>
                      <span>{shortDrafts[q.id]}</span>
                    </div>
                  )}

                  <div className="short-ai-result__comment">
                    <strong>简明点评：</strong>
                    <span>{shortAiResults[q.id]!.comment}</span>
                  </div>

                  <div className="ai-grade-cols">
                    <div className="ai-grade-box ai-grade-box--ok">
                      <div className="ai-grade-box__label">命中要点</div>
                      {shortAiResults[q.id]!.matchedPoints.length > 0 ? (
                        <ul>
                          {shortAiResults[q.id]!.matchedPoints.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      ) : (
                        <div>暂未命中明确采分要点</div>
                      )}
                    </div>
                    <div className="ai-grade-box ai-grade-box--warn">
                      <div className="ai-grade-box__label">遗漏要点</div>
                      {shortAiResults[q.id]!.missingPoints.length > 0 ? (
                        <ul>
                          {shortAiResults[q.id]!.missingPoints.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      ) : (
                        <div>核心要点已覆盖完整！</div>
                      )}
                    </div>
                  </div>
                </div>

                <p data-testid="short-ai-cost-hint" className="short-ai-cost-hint">
                  AI 批改模式 · 点击提交后将调用当前 API 并消耗少量 Token，可随时切回免费三级自评
                </p>
              </div>
            )}

            <FluidExpand key={'reference:' + q.id} open={!isObjectiveQuestion(q.type) && (isRevealed || isRecite)}>
              <div data-testid="q-ref-answer" className="ref-answer-card">
                <div className="ref-answer-card__section">
                  <div className="ref-answer-card__head">
                    <div className="ref-answer-card__label">标准参考答案</div>
                    {onUpdateQuestion && (
                      <button
                        type="button"
                        data-testid="btn-edit-question"
                        className="btn-edit-question soft-control-pill"
                        onClick={() => setEditModalOpen(true)}
                      >
                        <Icon name="pen" size={13} />
                        编辑本题
                      </button>
                    )}
                  </div>
                  <div className="ref-answer-card__text">
                    <RichContent content={formatAnswerText(q)} />
                  </div>
                </div>

                {Array.isArray(q.keyPoints) && q.keyPoints.length > 0 && (
                  <div className="ref-answer-card__section">
                    <div className="ref-answer-card__label">核心采分要点</div>
                    <ul className="ref-answer-card__kp">
                      {q.keyPoints.map((kp, i) => (
                        <li key={i}>
                          <RichContent inline content={kp} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {baseExplainText && (
                  <div className="ref-answer-card__explain">
                    <strong>解析与考点溯源：</strong>
                    <RichContent content={baseExplainText} />
                  </div>
                )}

                {cleanSourceNote && (
                  <div data-testid="quiz-feedback-note" className="quiz-feedback__note">
                    补充说明：{cleanSourceNote}
                  </div>
                )}
              </div>
            </FluidExpand>

            <div className="ai-workspace-controls">
              <label className="workspace-auto-toggle">
                <input
                  type="checkbox"
                  data-testid="ai-auto-explain-toggle"
                  checked={prefs.autoExplainOnWrong}
                  onChange={(e) => setAutoExplainOnWrong(e.target.checked)}
                />
                <span>答错自动触发 AI 解析</span>
              </label>

              <button
                type="button"
                data-testid="ai-btn-explain"
                className={`ai-tutor-btn ai-tutor-btn--accent${tutor.drawerOpen ? ' is-active' : ''}`}
                onClick={() => void tutor.runExplain(false)}
              >
                <Icon name="sparkles" size={14} />
                <span>AI 深度解析</span>
              </button>
            </div>

            <FluidExpand key={'tutor:' + q.id} open={!isObjectiveQuestion(q.type) || tutor.drawerOpen || isGraded || isRecite}>
              <AiTutorInlinePanel tutor={tutor} />
            </FluidExpand>
          </section>
          )}

          <QuestionSheetDrawer
            open={sheetOpen}
            onClose={() => setSheetOpen(false)}
            title="答题卡速跳"
            legend={
              isMockExam ? (
                <>
                  <span className="legend-item legend-item--answered">已作答</span>
                  <span className="legend-item legend-item--flagged">存疑</span>
                  <span className="legend-item legend-item--none">未作答</span>
                </>
              ) : (
                <>
                  <span className="legend-item legend-item--ok">已掌握/正确</span>
                  <span className="legend-item legend-item--bad">需巩固/答错</span>
                  <span className="legend-item legend-item--none">未作答</span>
                </>
              )
            }
            filterBar={
              <div className="sheet-filter-bar" role="group" aria-label="答题卡筛选">
                {(isMockExam
                  ? ([
                      { key: 'all', label: `全部 (${sheetCounts.all})` },
                      { key: 'unanswered', label: `未做 (${sheetCounts.unanswered})` },
                      { key: 'flagged', label: `存疑 (${sheetCounts.flagged})` },
                      { key: 'answered', label: `已答 (${sheetCounts.answered})` },
                    ] as const)
                  : ([
                      { key: 'all', label: `全部 (${sheetCounts.all})` },
                      { key: 'unanswered', label: `未做 (${sheetCounts.unanswered})` },
                      { key: 'wrong', label: `错题 (${sheetCounts.wrong})` },
                      { key: 'fav', label: `收藏 (${sheetCounts.fav})` },
                    ] as const)
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    data-testid={`sheet-filter-${item.key}`}
                    aria-pressed={sheetFilter === item.key ? 'true' : 'false'}
                    className={`sheet-filter-btn${sheetFilter === item.key ? ' is-active' : ''}`}
                    onClick={() => setSheetFilter(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            }
            summaryText={
              <>
                已作答 {answeredCount} / {total} 题
                {isMockExam && sheetCounts.flagged > 0 ? ` · 存疑 ${sheetCounts.flagged} 题` : ''}
              </>
            }
            footerAction={
              <button
                type="button"
                data-testid="btn-finish"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  setSheetOpen(false);
                  if (isMockExam) {
                    requestFinishMockExam();
                  } else if (
                    isMockReview ||
                    (isRecite &&
                      Object.keys(sessionAnswers).length === 0 &&
                      Object.keys(sessionMastery).length === 0)
                  ) {
                    onExit();
                  } else {
                    finishSession(sessionAnswers, sessionMastery);
                  }
                }}
              >
                {isMockExam
                  ? '交卷 · 生成诊断报告'
                  : isMockReview
                    ? '完成复盘'
                    : isRecite &&
                        Object.keys(sessionAnswers).length === 0 &&
                        Object.keys(sessionMastery).length === 0
                      ? '结束背题'
                      : '提前交卷 · 查看成绩'}
              </button>
            }
          >
            {filteredSheetItems.length === 0 ? (
              <div className="sheet-empty-hint">当前筛选条件下暂无题目</div>
            ) : (
              <div className="answer-sheet-grid">
                {filteredSheetItems.map(({ item, idx, status, starred, flagged }) => {
                  const isCurrent = idx === safeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`sheet-item-${idx}`}
                      data-status={status}
                      data-fav={starred ? 'true' : 'false'}
                      data-flagged={flagged ? 'true' : 'false'}
                      aria-current={isCurrent ? 'step' : undefined}
                      className={`sheet-btn sheet-btn--${status}${starred ? ' is-fav' : ''}${flagged ? ' is-flagged' : ''}${isCurrent ? ' is-current' : ''}`}
                      onClick={() => {
                        setSheetOpen(false);
                        navigateToIndex(idx);
                      }}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
            )}
          </QuestionSheetDrawer>
        </div>

        {!isMockExam && <AiExplainDrawer tutor={tutor} />}
      </div>

      <FluidModal
        open={confirmSubmitOpen}
        className="mock-modal-backdrop"
        onClick={(event) => {
          if (event.target === event.currentTarget) setConfirmSubmitOpen(false);
        }}
      >
        <FluidModalSurface
          ref={confirmModalRef}
          tabIndex={-1}
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="mock-submit-confirm-title"
          data-testid="mock-submit-confirm-modal"
          className="mock-modal mock-modal--confirm"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="mock-modal__warn-icon">
            <Icon name="alertTriangle" size={24} />
          </div>
          <h2 id="mock-submit-confirm-title" className="mock-modal__title">
            确认提前交卷？
          </h2>
          <p className="mock-modal__desc" data-testid="mock-submit-confirm-desc">
            还有 {sheetCounts.unanswered} 题未作答、{sheetCounts.flagged} 题标记存疑，确定交卷？
          </p>
          <div className="mock-modal__actions">
            <button
              type="button"
              data-testid="mock-submit-cancel"
              className="btn btn--ghost"
              onClick={() => setConfirmSubmitOpen(false)}
            >
              继续作答
            </button>
            <button
              type="button"
              data-testid="mock-submit-confirm"
              className="btn btn--primary"
              onClick={() => submitMockExam(false)}
            >
              确认交卷
            </button>
          </div>
        </FluidModalSurface>
      </FluidModal>

      <QuestionEditModal
        open={editModalOpen && !isMockExam}
        question={q}
        chapters={chapters}
        onClose={() => setEditModalOpen(false)}
        onSave={handleSaveQuestionEdit}
      />
    </div>
  );
}
