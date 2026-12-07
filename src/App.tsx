import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ChapterMeta,
  Question,
  QuestionType,
  UserRecord,
  UserStore,
} from './types/quiz';
import {
  formatAnswerText,
  getOptionLabel,
  getOriginLabel,
  isObjectiveQuestion,
} from './core/questionUtils';
import {
  buildQueue,
  clearWrongRecords,
  computeHomeStats,
  getFavoriteQuestions,
  getWrongQuestions,
  recordObjectiveAnswer,
  recordSubjectiveMastery,
  toggleFavorite,
} from './core/quizEngine';
import { TYPE_NAME } from './data/catalog';
import { useBankLibraryContext } from './utils/BankLibraryContext';
import { TopNav } from './components/TopNav';
import { StackedToast, type StackedToastItem } from './components/motion';
import { useIsMobileViewport } from './components/Sidebar/useIsMobileViewport';
import { useSpotlightShortcut } from './components/Search/useSpotlightShortcut';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { ClearProgressModal } from './components/Sidebar/ClearProgressModal';
import { usePracticeScope } from './hooks/practiceScope';
import { materialTaskPersistence } from './features/material-import/storage/taskPersistence';
import {
  isApiConfigReady,
  loadApiConfig,
  OPEN_API_SETTINGS_EVENT,
  requestOpenApiSettings,
  subscribeApiConfig,
  type ApiConfig,
} from './services/apiConfig';
import { Icon } from './components/Icons';
import { SkeletonShimmer } from './components/motion';
import { pageForRoute, useViewHistory } from './hooks/useViewHistory';
import type { Route } from './router/useHashRoute';
import { HubPage } from './pages/HubPage';
import { QuizHome, type QuizHomeFilters } from './pages/QuizHome';
import {
  mergeMockWrongToStore,
  type MockExamConfig,
} from './features/mock-exam';
import {
  safeAlert,
  safeConfirm,
  type QuizActions,
  type ResultSpec,
  type SessionConfig,
  type ToastTone,
} from './pages/quizTypes';

const MockExamReport = lazy(() =>
  import('./features/mock-exam/MockExamReport').then((module) => ({ default: module.MockExamReport })),
);
const QuizImportPortal = lazy(() => import('./components/QuizImport/QuizImportPortal').then((module) => ({ default: module.QuizImportPortal })));
const StudyNotesView = lazy(() => import('./features/study-notes/StudyNotesView').then((module) => ({ default: module.StudyNotesView })));
const GlobalMaterialImport = lazy(() => import('./features/material-import/components/GlobalMaterialImport').then((module) => ({ default: module.GlobalMaterialImport })));
const MaterialChapterLinks = lazy(() => import('./features/material-import/components/MaterialChapterLinks').then((module) => ({ default: module.MaterialChapterLinks })));

const QuizSession = lazy(() => import('./pages/QuizSession').then((module) => ({ default: module.QuizSession })));
const ApiSettingsModal = lazy(() => import('./components/ApiSettings/ApiSettingsModal').then((module) => ({ default: module.ApiSettingsModal })));
const SpotlightSearchModal = lazy(() => import('./components/Search/SpotlightSearchModal').then((module) => ({ default: module.SpotlightSearchModal })));
const RightSidebar = lazy(() => import('./components/Sidebar/RightSidebar').then((module) => ({ default: module.RightSidebar })));
const RichContent = lazy(() => import('./components/RichContent').then((module) => ({ default: module.RichContent })));

let materialRuntimeActivated = false;

function useOverlayMount(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);
  return open || mounted;
}

/* ---------------- Result View ---------------- */

function getTierFeedback(
  accuracyPct: number,
  answeredCount: number,
): {
  badge: string;
  headline: string;
  advice: string;
  tone: 'ok' | 'brand' | 'warn' | 'bad';
} {
  if (answeredCount === 0) {
    return {
      badge: '本组未作答',
      headline: '尚未提交有效作答记录',
      advice: '点击“再来一组”重新开始答题，或返回首页调整章节与题型设置。',
      tone: 'warn',
    };
  }
  if (accuracyPct >= 90) {
    return {
      badge: '卓越掌握',
      headline: '核心考点扎实稳固，发挥非常出色！',
      advice: '建议继续挑战综合分析题或跨章节全集刷题，保持做题手感。',
      tone: 'ok',
    };
  }
  if (accuracyPct >= 75) {
    return {
      badge: '表现良好',
      headline: '主体知识脉络清晰，距高分仅一步之遥！',
      advice: '重点复盘下方薄弱题目，留意易混概念与公式符号细节。',
      tone: 'brand',
    };
  }
  if (accuracyPct >= 60) {
    return {
      badge: '基础初成',
      headline: '已掌握基本框架，部分细节仍需巩固。',
      advice: '建议结合 AI 深度解析梳理薄弱考点，再点击“只练错题”强化记忆。',
      tone: 'warn',
    };
  }
  return {
    badge: '亟待强化',
    headline: '查漏补缺正当时，定位薄弱点就是最大收获！',
    advice: '建议先逐题查看解析与 AI 助教追问，再重做错题直至完全掌握。',
    tone: 'bad',
  };
}

interface ResultViewProps {
  spec: ResultSpec;
  chapterById: ReadonlyMap<number, ChapterMeta>;
  onRetryWrong: (wrongIds: string[]) => void;
  onReviewSingle: (questionId: string) => void;
  onRetryMore: () => void;
  onBackHome: () => void;
}

function ResultView({
  spec,
  chapterById,
  onRetryWrong,
  onReviewSingle,
  onRetryMore,
  onBackHome,
}: ResultViewProps) {
  const { result, queue, config } = spec;
  const tier = getTierFeedback(result.accuracyPct, result.answeredCount);

  const queueMap = useMemo(() => new Map<string, Question>(queue.map((q) => [q.id, q])), [queue]);
  const wrongQuestions: Question[] = useMemo(
    () =>
      result.wrongQuestionIds
        .map((id) => queueMap.get(id))
        .filter((q): q is Question => Boolean(q)),
    [queueMap, result.wrongQuestionIds],
  );

  return (
    <div className="page-wrap page-wrap--result">
      <section className={`result-hero result-hero--${tier.tone}`}>
        <div className="result-hero__eyebrow">
          <span className="pill pill--neutral">{config.title} · 结算报告</span>
          <span className={`pill pill--${tier.tone}`}>{tier.badge}</span>
        </div>

        <div
          className="result-score-ring"
          style={{ ['--pct' as string]: `${result.accuracyPct}` }}
        >
          <div className="result-score-ring__inner">
            <div data-testid="result-score" className="result-score">
              {result.accuracyPct}%
            </div>
            <span className="result-score-ring__sub" aria-hidden="true">
              本组正确率
            </span>
          </div>
        </div>
        <h1 className="result-headline">{tier.headline}</h1>
        <p className="result-advice">{tier.advice}</p>

        <div className="result-metrics">
          <div className="result-metric">
            <span className="result-metric__label">本组总题数</span>
            <strong data-testid="result-total" className="result-metric__value">
              {result.totalCount}
            </strong>
          </div>
          <div className="result-metric">
            <span className="result-metric__label">答对 / 已掌握</span>
            <strong data-testid="result-right" className="result-metric__value is-ok">
              {result.correctCount}
            </strong>
          </div>
          <div className="result-metric">
            <span className="result-metric__label">用时总计</span>
            <strong data-testid="result-time" className="result-metric__value">
              {result.elapsedFormatted}
            </strong>
          </div>
        </div>

        {result.unansweredCount > 0 && (
          <p className="result-subnote">
            注：本组已作答 {result.answeredCount} 题，跳过未答 {result.unansweredCount} 题。
          </p>
        )}

        <div className="result-actions">
          <button
            type="button"
            data-testid="btn-retry-wrong"
            className="btn btn--soft-bad"
            disabled={wrongQuestions.length === 0}
            onClick={() => onRetryWrong(result.wrongQuestionIds)}
          >
            只练错题{wrongQuestions.length > 0 ? ` (${wrongQuestions.length})` : ''}
          </button>
          <button
            type="button"
            data-testid="btn-retry-more"
            className="btn btn--primary"
            onClick={onRetryMore}
          >
            再来一组
          </button>
          <button
            type="button"
            data-testid="btn-result-home"
            className="btn btn--ghost"
            onClick={onBackHome}
          >
            返回首页
          </button>
        </div>
      </section>

      {wrongQuestions.length > 0 && (
        <section className="result-review-section" aria-label="本组错题与待强化题目复盘">
          <div className="section-head">
            <h2 className="section-head__title">本组错题复盘（{wrongQuestions.length} 题）</h2>
            <span className="section-head__hint">点击任意错题卡片即可单独重练该题</span>
          </div>

          <div className="result-review-list">
            {wrongQuestions.map((q, i) => {
              const ch = chapterById.get(q.chapter);
              return (
                <button
                  key={q.id}
                  type="button"
                  data-testid="result-review-item"
                  className="review-item-btn"
                  onClick={() => onReviewSingle(q.id)}
                >
                  <div className="review-item-btn__top">
                    <div className="review-item-btn__tags">
                      <span className="pill pill--bad">错题 #{i + 1}</span>
                      <span className="pill pill--neutral">
                        第 {q.chapter} 章{ch ? ` · ${ch.short}` : ''}
                      </span>
                      <span className={`pill pill--type pill--type-${q.type}`}>
                        {TYPE_NAME[q.type]}
                      </span>
                    </div>
                    <span className="review-item-btn__cta">
                      单题重练 <Icon name="arrowRight" size={14} />
                    </span>
                  </div>
                  <div className="review-item-btn__stem">
                    <RichContent inline content={q.stem} />
                  </div>
                  <div className="review-item-btn__ans">
                    参考答案：<RichContent inline content={formatAnswerText(q)} />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

/* ---------------- Wrong Book & Favorites View ---------------- */

interface QuestionListViewProps {
  kind: 'wrong' | 'fav';
  bankName: string;
  questions: Question[];
  chapterById: ReadonlyMap<number, ChapterMeta>;
  store: UserStore;
  onRedoAll: (questionIds: string[]) => void;
  onClearWrong: () => void;
  onToggleFav: (questionId: string) => boolean;
  onGoQuizHome: () => void;
}

const MASTERY_LABELS: Record<0 | 1 | 2, string> = {
  0: '自评：不会',
  1: '自评：有点模糊',
  2: '自评：完全会',
};

function QuestionListView({
  kind,
  bankName,
  questions,
  chapterById,
  store,
  onRedoAll,
  onClearWrong,
  onToggleFav,
  onGoQuizHome,
}: QuestionListViewProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const items = useMemo(
    () =>
      kind === 'wrong'
        ? getWrongQuestions(questions, store)
        : getFavoriteQuestions(questions, store),
    [kind, questions, store],
  );

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleClear = () => {
    if (safeConfirm('确定要清空当前题库错题本中的所有错题记录吗？（收藏夹不受影响）')) {
      onClearWrong();
    }
  };

  const isWrongBook = kind === 'wrong';

  return (
    <div className="page-wrap">
      <section className="list-header-card">
        <div>
          <div className="hero-eyebrow">
            <span className={`pill ${isWrongBook ? 'pill--bad' : 'pill--warn'}`}>
              <Icon name={isWrongBook ? 'bookX' : 'star'} size={13} />
              {isWrongBook ? '错题攻克清单' : '重点题目收藏'}
            </span>
            <span className="pill pill--subtle">
              {bankName} · 按章节升序排列 · 共 {items.length} 题
            </span>
          </div>
          <h1 className="hero-title">{isWrongBook ? '错题本' : '收藏夹'}</h1>
          <p className="hero-subtitle">
            {isWrongBook
              ? '自动收录答错的客观题与自评“有点模糊 / 不会”的主观题；重做答对或自评“完全会”后自动移出。'
              : '集中保存你在刷题时标记星号的重点题与高频简答题，便于考前快速串联复盘。'}
          </p>
        </div>

        {items.length > 0 && (
          <div className="list-header-card__actions">
            <button
              type="button"
              data-testid="list-redo-all"
              className="btn btn--primary"
              onClick={() => onRedoAll(items.map((q) => q.id))}
            >
              重做全部 ({items.length})
            </button>
            {isWrongBook && (
              <button
                type="button"
                data-testid="list-clear-wrong"
                className="btn btn--danger-outline"
                onClick={handleClear}
              >
                清空
              </button>
            )}
          </div>
        )}
      </section>

      {items.length === 0 ? (
        <div data-testid="list-empty" className="empty-card">
          <div className="empty-card__badge" aria-hidden="true">
            <Icon name={isWrongBook ? 'circleCheck' : 'star'} size={28} />
          </div>
          <h2 className="empty-card__title">
            {isWrongBook ? '当前没有待攻克的错题' : '收藏夹暂时为空'}
          </h2>
          <p className="empty-card__desc">
            {isWrongBook
              ? '保持出色状态！前往刷题工具继续练习，遇到薄弱题会自动汇总到这里。'
              : '在刷题页面点击题目右上角的“收藏”按钮，即可将重点考题加入此处。'}
          </p>
          <button type="button" className="btn btn--primary" onClick={onGoQuizHome}>
            前往刷题工具 <Icon name="arrowRight" size={15} />
          </button>
        </div>
      ) : (
        <div className="list-stack">
          {items.map((q, idx) => {
            const ch = chapterById.get(q.chapter);
            const isFav = store.fav[q.id] === true;
            const expanded = Boolean(expandedIds[q.id]);
            const masteryLvl = store.mastery[q.id];
            const explainText =
              (q.explain ?? '').trim() ||
              (q.explanation ?? '').trim() ||
              (q.aiAnalysis ?? '').trim() ||
              (store.aiExplanations?.[q.id]?.content ?? '').trim();

            return (
              <article key={q.id} data-testid="list-item" className="list-item-card">
                <div className="list-item-card__top">
                  <div className="list-item-card__tags">
                    <span className="pill pill--index">#{idx + 1}</span>
                    <span className="pill pill--neutral">
                      第 {q.chapter} 章{ch ? ` · ${ch.short}` : ''}
                    </span>
                    <span className={`pill pill--type pill--type-${q.type}`}>
                      {TYPE_NAME[q.type]}
                    </span>
                    <span className="pill pill--subtle">
                      {getOriginLabel(q.source?.origin ?? 'comprehensive_bank')}
                    </span>
                    {!isObjectiveQuestion(q.type) && masteryLvl !== undefined && (
                      <span className="pill pill--warn">{MASTERY_LABELS[masteryLvl]}</span>
                    )}
                  </div>

                  <button
                    type="button"
                    className={`btn-star${isFav ? ' is-starred' : ''}`}
                    aria-pressed={isFav ? 'true' : 'false'}
                    onClick={() => onToggleFav(q.id)}
                  >
                    <Icon name={isFav ? 'starFill' : 'star'} size={15} />
                    <span>{isFav ? '已收藏' : '收藏'}</span>
                  </button>
                </div>

                <div className="list-item-card__stem">
                  <RichContent content={q.stem} />
                </div>

                {(q.type === 'choice' || q.type === 'multi') && q.options && (
                  <ul className="list-item-card__options">
                    {q.options.map((opt, oIdx) => (
                      <li key={oIdx}>
                        {getOptionLabel(oIdx)}. <RichContent inline content={opt} />
                      </li>
                    ))}
                  </ul>
                )}

                <div>
                  <button
                    type="button"
                    data-testid="list-item-toggle"
                    aria-expanded={expanded}
                    className="btn btn--ghost btn--sm"
                    onClick={() => toggleExpand(q.id)}
                  >
                    <span>{expanded ? '收起答案与解析' : '查看答案与解析'}</span>
                    <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={14} />
                  </button>
                </div>

                {expanded && (
                  <div data-testid="list-item-answer" className="list-item-answer">
                    <div>
                      <strong>参考答案：</strong>
                      <RichContent inline content={formatAnswerText(q)} />
                    </div>
                    {Array.isArray(q.keyPoints) && q.keyPoints.length > 0 && (
                      <div>
                        <strong>核心采分要点：</strong>
                        <ul className="ref-answer-card__kp">
                          {q.keyPoints.map((kp, kpIdx) => (
                            <li key={kpIdx}>
                              <RichContent inline content={kp} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {explainText && (
                      <div>
                        <strong>解析：</strong>
                        <RichContent content={explainText} />
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return <MotionConfig reducedMotion="user"><AppShell /></MotionConfig>;
}

function AppShell() {
  const library = useBankLibraryContext();
  const practiceScope = usePracticeScope();
  const isMobile = useIsMobileViewport();
  const viewModel = library.activeViewModel;
  const activeStoreApi = library.storeApiFor(library.activeBankId);
  const { questions, chapterById, allChapterIds } = viewModel;

  const [filters, setFilters] = useState<QuizHomeFilters>(() => ({
    chapters: [...allChapterIds],
    origin: 'all',
    count: 20,
    order: 'random',
  }));
  const { view, openView, goBack } = useViewHistory();
  const route = view.route;
  const quizView = view.route === 'quiz' ? view.quiz : undefined;
  const [searchOpen, setSearchOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [clearTarget, setClearTarget] = useState<{ id: string; name: string } | null>(null);
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [materialRequest, setMaterialRequest] = useState(0);
  const [materialAbort, setMaterialAbort] = useState<string | null>(null);
  const [renderMaterialRuntime, setRenderMaterialRuntime] = useState(() => materialRuntimeActivated);
  const renderSidebar = useOverlayMount(sidebarOpen);
  const renderApiModal = useOverlayMount(apiModalOpen);
  const renderImportPortal = useOverlayMount(library.importModalOpen);
  const [apiConfig, setApiConfig] = useState<ApiConfig>(() =>
    loadApiConfig(practiceScope),
  );
  const materialApiReady = isApiConfigReady(apiConfig);
  const activateMaterialRuntime = useCallback(() => {
    materialRuntimeActivated = true;
    setRenderMaterialRuntime(true);
  }, []);
  useEffect(() => {
    if (renderMaterialRuntime) return;
    let mounted = true;
    void materialTaskPersistence.has(practiceScope).then((exists) => {
      if (mounted && exists) activateMaterialRuntime();
    });
    return () => { mounted = false; };
  }, [activateMaterialRuntime, practiceScope, renderMaterialRuntime]);

  const openMaterial = useCallback(() => {
    setMaterialRequest((request) => request + 1);
    library.openImportModal();
  }, [library.openImportModal]);
  useEffect(() => {
    if (!library.importModalOpen) setMaterialRequest(0);
  }, [library.importModalOpen]);
  const [toasts, setToasts] = useState<StackedToastItem[]>([]);
  const openSearch = useCallback(() => {
    setSidebarOpen(false);
    setSearchOpen(true);
  }, []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  useSpotlightShortcut(searchOpen, openSearch, closeSearch);

  useEffect(() => {
    setApiConfig(loadApiConfig(practiceScope));
    const unsubscribe = subscribeApiConfig(setApiConfig, practiceScope);
    return () => unsubscribe();
  }, [practiceScope]);

  useEffect(() => {
    const onOpenApiRequest = () => {
      setSidebarOpen(false);
      setApiModalOpen(true);
    };
    window.addEventListener(OPEN_API_SETTINGS_EVENT, onOpenApiRequest);
    return () => window.removeEventListener(OPEN_API_SETTINGS_EVENT, onOpenApiRequest);
  }, []);

  const sessionSeqRef = useRef(1);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const toastPausedRef = useRef(false);
  const toastSeqRef = useRef(0);
  const toastsRef = useRef<StackedToastItem[]>([]);
  toastsRef.current = toasts;
  const prevBankIdRef = useRef<string>(library.activeBankId);
  const migrationToastShownRef = useRef(false);

  const questionsById = useMemo(
    () => new Map<string, Question>(questions.map((item) => [item.id, item])),
    [questions],
  );

  // Sync filters & reset active session when active bank changes
  useEffect(() => {
    if (prevBankIdRef.current !== library.activeBankId) {
      prevBankIdRef.current = library.activeBankId;
      setFilters((prev) => ({
        ...prev,
        chapters: [...allChapterIds],
        origin: 'all',
      }));
      if (quizView && quizView.type !== 'home') openView(pageForRoute('quiz'), { replace: true });
      return;
    }

    setFilters((prev) => {
      const validSet = new Set(allChapterIds);
      const validSelected = prev.chapters.filter((id) => validSet.has(id));
      if (validSelected.length > 0 && validSelected.length === prev.chapters.length) {
        return prev;
      }
      const nextChapters = validSelected.length > 0 ? validSelected : [...allChapterIds];
      return {
        ...prev,
        chapters: nextChapters,
      };
    });
  }, [allChapterIds, library.activeBankId, openView, quizView]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAllToasts = useCallback(() => {
    for (const timer of toastTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    toastTimersRef.current.clear();
    setToasts([]);
  }, []);

  const scheduleToastDismiss = useCallback((id: string) => {
    const existing = toastTimersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    if (toastPausedRef.current) return;
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
    toastTimersRef.current.set(id, timer);
  }, []);

  const handleToastTimersPause = useCallback((paused: boolean) => {
    toastPausedRef.current = paused;
    if (paused) {
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    } else {
      for (const item of toastsRef.current) {
        scheduleToastDismiss(item.id);
      }
    }
  }, [scheduleToastDismiss]);

  const notify = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = `toast-${++toastSeqRef.current}`;
    setToasts((prev) => [{ id, message, tone }, ...prev].slice(0, 6));
    scheduleToastDismiss(id);
  }, [scheduleToastDismiss]);

  useEffect(() => {
    if (library.migratedFromV1 && !migrationToastShownRef.current) {
      migrationToastShownRef.current = true;
      notify('已自动同步并升级历史本地刷题进度', 'success');
    }
  }, [library.migratedFromV1, notify]);

  const homeStats = useMemo(
    () => computeHomeStats(questions, activeStoreApi.store),
    [activeStoreApi.store, questions],
  );
  const sidebarBanks = useMemo(() => {
    if (!sidebarOpen || !library.ready) return undefined;
    return library.switchableBanks.map(({ id, name, data }) => {
      const progress = library.progressByBank[id];
      return {
        id,
        name,
        practiced: progress ? computeHomeStats(data.questions, progress).practicedCount : 0,
        total: data.questions.length,
      };
    });
  }, [sidebarOpen, library.ready, library.switchableBanks, library.progressByBank]);

  const quizActions = useMemo<QuizActions>(
    () => ({
      answerObjective(q, choice) {
        let savedRecord: UserRecord = { ok: 0, ts: Date.now() };
        let correctFlag = false;
        activeStoreApi.update((prev) => {
          const res = recordObjectiveAnswer(prev, q, choice);
          savedRecord = res.record;
          correctFlag = res.isCorrect;
          return res.store;
        });
        return { record: savedRecord, isCorrect: correctFlag };
      },
      rateSubjective(questionId, level) {
        const ts = Date.now();
        activeStoreApi.update((prev) => recordSubjectiveMastery(prev, questionId, level, ts));
        return { ok: level === 2 ? 1 : 0, ts };
      },
      toggleFav(questionId) {
        let nowFav = false;
        activeStoreApi.update((prev) => {
          const next = toggleFavorite(prev, questionId);
          nowFav = next.fav[questionId] === true;
          return next;
        });
        return nowFav;
      },
    }),
    [activeStoreApi],
  );

  const startSessionWithConfig = useCallback(
    (
      config: SessionConfig,
      extra?: {
        initialAnswers?: Record<string, UserRecord>;
        initialSubjectiveDrafts?: Record<string, string>;
        replace?: boolean;
      },
    ) => {
      const queue = buildQueue(questions, config.opts);
      if (queue.length === 0) {
        const msg = '当前筛选条件下暂无匹配题目，请调整章节或来源设置。';
        notify(msg, 'info');
        safeAlert(msg);
        return;
      }
      const nextId = sessionSeqRef.current++;
      openView(
        {
          route: 'quiz',
          quiz: {
            type: 'session',
            spec: {
              id: nextId,
              config: {
                ...config,
                bankId: library.activeBankId,
                bankName: library.activeBank.name,
              },
              queue,
              initialAnswers: extra?.initialAnswers,
              initialSubjectiveDrafts: extra?.initialSubjectiveDrafts,
            },
          },
        },
        extra?.replace === undefined ? undefined : { replace: extra.replace },
      );
      window.scrollTo(0, 0);
    },
    [library.activeBank.name, library.activeBankId, notify, openView, questions],
  );

  const handleStartMode = useCallback(
    (mode: 'all' | QuestionType) => {
      const title = mode === 'all' ? '总体刷题' : TYPE_NAME[mode];
      startSessionWithConfig({
        kind: 'mode',
        title,
        opts: {
          mode,
          chapters: filters.chapters,
          origins: filters.origin === 'all' ? undefined : [filters.origin],
          count: filters.count,
          order: filters.order,
        },
      });
    },
    [filters, startSessionWithConfig],
  );

  const handleStartMockExam = useCallback(
    (mockConfig: MockExamConfig) => {
      startSessionWithConfig({
        kind: 'mock_exam',
        mode: 'mock_exam',
        title: '模拟考场',
        mockExam: mockConfig,
        opts: {
          mode: 'all',
          chapters: filters.chapters,
          origins: filters.origin === 'all' ? undefined : [filters.origin],
          count: mockConfig.questionLimit,
          order: filters.order,
        },
      });
    },
    [filters, startSessionWithConfig],
  );

  const handleStartRecite = useCallback(() => {
    startSessionWithConfig({
      kind: 'recite',
      mode: 'recite',
      title: '背题模式',
      opts: {
        mode: 'all',
        chapters: filters.chapters,
        origins: filters.origin === 'all' ? undefined : [filters.origin],
        count: filters.count,
        order: filters.order,
      },
    });
  }, [filters, startSessionWithConfig]);

  const handleStartSearchPractice = useCallback((ids: string[]) => {
    closeSearch();
    startSessionWithConfig({
      kind: 'review',
      title: '专项刷题',
      opts: { mode: 'all', chapters: allChapterIds, onlyIds: ids, count: 0, order: 'seq' },
    });
  }, [allChapterIds, closeSearch, startSessionWithConfig]);

  const navigate = useCallback((target: Route) => openView(pageForRoute(target)), [openView]);

  const handleBack = useCallback(() => {
    const previous = goBack();
    if (previous.route === 'quiz' && previous.quiz.type !== 'home' &&
      previous.quiz.spec.config.bankId !== library.activeBankId) {
      openView(pageForRoute('quiz'), { replace: true });
    }
    window.scrollTo(0, 0);
  }, [goBack, library.activeBankId, openView]);

  function exitPractice() {
    openView(pageForRoute('quiz'), { replace: true });
    window.scrollTo(0, 0);
  }

  const handlePracticeChapter = useCallback(
    (chapterId: number) => {
      const validChapter = allChapterIds.includes(chapterId)
        ? [chapterId]
        : [...allChapterIds];
      setFilters((prev) => ({
        ...prev,
        chapters: validChapter,
        origin: 'all',
      }));
      navigate('quiz');
      window.scrollTo(0, 0);
    },
    [allChapterIds, navigate],
  );

  const handleSwitchBank = useCallback(
    (bankId: string) => {
      if (bankId === library.activeBankId) return;
      if (quizView && quizView.type !== 'home') {
        openView(pageForRoute('quiz'), { replace: true });
        window.scrollTo(0, 0);
      }
      void library.switchBank(bankId).catch(() => notify('题库已切换，但无法保存到此浏览器。', 'error'));
    },
    [library, notify, openView, quizView],
  );

  return (
    <div className="app-shell">
      <div className="site-masthead">
        <TopNav
          route={route}
          wrongCount={homeStats.wrongCount}
          favCount={homeStats.favCount}
          onNavClick={navigate}
          onBack={handleBack}
          showBack={route === 'wrong' || route === 'fav' || (quizView !== undefined && quizView.type !== 'home')}
          searchOpen={searchOpen}
          onOpenSearch={openSearch}
          isMobile={isMobile}
          sidebarOpen={sidebarOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
        />
      </div>
      <Suspense fallback={null}>
        {renderSidebar && <RightSidebar
            open={sidebarOpen}
            isMobile={isMobile}
            onClose={() => setSidebarOpen(false)}
            route={route}
            wrongCount={homeStats.wrongCount}
            favCount={homeStats.favCount}
            onNavClick={navigate}
            onOpenImport={library.openImportModal}
            apiConfig={apiConfig}
            onOpenApiSettings={() => setApiModalOpen(true)}
            bank={library.ready ? { id: library.activeBankId, name: library.activeBank.name, practiced: homeStats.practicedCount, total: homeStats.totalCount, store: activeStoreApi.store } : undefined}
            banks={sidebarBanks}
            onSwitchBank={handleSwitchBank}
            onImportProgress={(bankId, next) => {
              if (bankId !== library.activeBankId || !activeStoreApi.commit(next)) throw new Error('Progress write failed');
            }}
            onClearProgress={(bankId) => setClearTarget({ id: bankId, name: library.activeBank.name })}
        />}
      </Suspense>
      <Suspense fallback={null}>
        {renderApiModal && <ApiSettingsModal
            open={apiModalOpen}
            onClose={() => setApiModalOpen(false)}
            onSaved={setApiConfig}
        />}
      </Suspense>
      <ClearProgressModal
        bankName={clearTarget?.id === library.activeBankId ? clearTarget.name : undefined}
        onCancel={() => setClearTarget(null)}
        onConfirm={() => {
          if (clearTarget?.id !== library.activeBankId) return;
          activeStoreApi.wipe();
          setClearTarget(null);
          notify('已清空当前题库记录', 'success');
        }}
      />
      <Suspense fallback={null}>
        {renderMaterialRuntime && <GlobalMaterialImport scope={practiceScope} importOpen={library.importModalOpen} apiReady={materialApiReady}
          abortRequest={materialAbort} onAbortRequest={setMaterialAbort} onOpenMaterial={openMaterial} />}
      </Suspense>
      <Suspense fallback={null}>
        {renderImportPortal && <QuizImportPortal hideLauncher materialRequest={materialRequest} apiReady={materialApiReady}
          onMaterialEnter={activateMaterialRuntime} onMaterialAbort={setMaterialAbort}
          onMaterialImported={(name) => notify(`已将整理结果保存到《${name}》`, 'success')} />}
      </Suspense>
      <Suspense fallback={null}>
        <AnimatePresence>
          {searchOpen && (
            <SpotlightSearchModal
              key={library.activeBankId}
              questions={questions}
              chapterById={chapterById}
              bankName={library.activeBank.name}
              onClose={closeSearch}
              onStart={handleStartSearchPractice}
            />
          )}
        </AnimatePresence>
      </Suspense>

      <StackedToast
        toasts={toasts}
        onDismiss={dismissToast}
        onClearAll={clearAllToasts}
        onPauseTimers={handleToastTimersPause}
      />

      <main className="app-main" aria-busy={!library.ready}>
        {!library.ready && (
          <div className="page-wrap">
            <SkeletonShimmer variant="question" label="正在读取题库…" />
          </div>
        )}
        {library.ready && route === 'hub' && (
          <HubPage
            viewModel={viewModel}
            banks={library.switchableBanks}
            activeBankId={library.activeBankId}
            stats={homeStats}
            store={activeStoreApi.store}
            onPracticeChapter={handlePracticeChapter}
            onSwitchBank={handleSwitchBank}
            onOpenImport={library.openImportModal}
          />
        )}

        {library.ready && quizView?.type === 'home' && (
          <QuizHome
            viewModel={viewModel}
            banks={library.switchableBanks}
            activeBankId={library.activeBankId}
            store={activeStoreApi.store}
            stats={homeStats}
            filters={filters}
            onChangeFilters={setFilters}
            onSwitchBank={handleSwitchBank}
            onOpenImport={library.openImportModal}
            onStartMode={handleStartMode}
            onStartMockExam={handleStartMockExam}
            onStartRecite={handleStartRecite}
            onNavigate={navigate}
            onImportStore={(next) => activeStoreApi.commit(next)}
            onResetStore={() => activeStoreApi.wipe()}
            notify={notify}
          />
        )}

        {library.ready && quizView?.type === 'session' && (
          <Suspense
            fallback={
              <div className="page-wrap">
                <SkeletonShimmer variant="question" label="正在准备练习…" />
              </div>
            }
          >
            <QuizSession
              key={quizView.spec.id}
              spec={quizView.spec}
              bankId={library.activeBankId}
              bankName={library.activeBank.name}
              chapters={viewModel.chapters}
              chapterById={chapterById}
              questionsById={questionsById}
              store={activeStoreApi.store}
              actions={quizActions}
              onSaveAiAnalysis={(qId, content, model) =>
                library.saveQuestionAiAnalysis(library.activeBankId, qId, content, model)
              }
              onUpdateQuestion={async (qId, patch) => {
                await library.updateQuestion(library.activeBankId, qId, patch);
              }}
              onNotify={notify}
              onExit={quizView.spec.config.mode === 'mock_review' ? handleBack : exitPractice}
              onFinish={(resultSpec) => {
                openView({ route: 'quiz', quiz: { type: 'result', spec: resultSpec } }, { replace: true });
                window.scrollTo(0, 0);
              }}
            />
          </Suspense>
        )}

        {library.ready && quizView?.type === 'result' && (
          <Suspense fallback={<p className="page-wrap" role="status">正在读取练习结果…</p>}>
            {quizView.spec.config.mode === 'mock_exam' || quizView.spec.config.kind === 'mock_exam' ? (
              <MockExamReport
                spec={quizView.spec}
                chapterById={chapterById}
                onReviewWrong={(wrongQuestions, answers, subjectiveDrafts) => {
                  if (wrongQuestions.length === 0) return;
                  startSessionWithConfig(
                    {
                      kind: 'mock_review',
                      mode: 'mock_review',
                      title: '模拟考错题解析',
                      opts: {
                        mode: 'all',
                        chapters: allChapterIds,
                        onlyIds: wrongQuestions.map((item) => item.id),
                        count: 0,
                        order: 'seq',
                      },
                    },
                    {
                      initialAnswers: answers,
                      initialSubjectiveDrafts: subjectiveDrafts,
                      replace: false,
                    },
                  );
                }}
                onAddWrongToBook={(wrongQuestions, answers) => {
                  const preview = mergeMockWrongToStore(
                    activeStoreApi.store,
                    wrongQuestions,
                    answers,
                  );
                  activeStoreApi.update((prev) =>
                    mergeMockWrongToStore(prev, wrongQuestions, answers).store,
                  );
                  if (preview.addedCount > 0) {
                    notify(`已将 ${preview.addedCount} 道错题收入错题本`, 'success');
                  } else {
                    notify('本次错题均已在错题本中', 'info');
                  }
                  return {
                    addedCount: preview.addedCount,
                    alreadyInWrongCount: preview.alreadyInWrongCount,
                  };
                }}
                onBackHome={exitPractice}
              />
            ) : (
              <ResultView
                spec={quizView.spec}
                chapterById={chapterById}
                onRetryWrong={(wrongIds) => {
                  if (wrongIds.length === 0) return;
                  startSessionWithConfig({
                    kind: 'retry',
                    title: '错题重练',
                    opts: {
                      mode: 'all',
                      chapters: allChapterIds,
                      onlyIds: wrongIds,
                      count: 0,
                      order: 'seq',
                    },
                  });
                }}
                onReviewSingle={(qId) => {
                  startSessionWithConfig({
                    kind: 'review',
                    title: '错题重练',
                    opts: {
                      mode: 'all',
                      chapters: allChapterIds,
                      onlyIds: [qId],
                      count: 0,
                      order: 'seq',
                    },
                  });
                }}
                onRetryMore={() => startSessionWithConfig(quizView.spec.config)}
                onBackHome={exitPractice}
              />
            )}
          </Suspense>
        )}

        {library.ready && (route === 'wrong' || route === 'fav') && (
          <Suspense fallback={<p className="page-wrap" role="status">正在读取题目…</p>}>
            <QuestionListView
              kind={route}
              bankName={library.activeBank.name}
              questions={questions}
              chapterById={chapterById}
              store={activeStoreApi.store}
              onRedoAll={(ids) => {
                startSessionWithConfig({
                  kind: route === 'wrong' ? 'wrong' : 'fav',
                  title: route === 'wrong' ? '错题重练' : '收藏重练',
                  opts: {
                    mode: 'all',
                    chapters: allChapterIds,
                    onlyIds: ids,
                    count: 0,
                    order: 'seq',
                  },
                });
              }}
              onClearWrong={() => {
                activeStoreApi.update(clearWrongRecords);
                notify('已清空当前题库错题记录，收藏夹保持不变', 'info');
              }}
              onToggleFav={(id) => quizActions.toggleFav(id)}
              onGoQuizHome={() => navigate('quiz')}
            />
          </Suspense>
        )}

        {library.ready && route === 'notes' && (
          <Suspense fallback={<p className="page-wrap" role="status">正在读取知识点手册…</p>}>
            {!library.activeBank.builtin && <MaterialChapterLinks bank={library.activeBank} onPractice={(chapterId) => {
              startSessionWithConfig({
                kind: 'mode', title: '本章刷题',
                opts: { mode: 'all', chapters: [chapterId], count: 0, order: 'seq' },
              });
            }} />}
            <StudyNotesView
              bank={library.activeBank}
              onPracticeChapter={handlePracticeChapter}
              onOpenApiSettings={requestOpenApiSettings}
            />
          </Suspense>
        )}
      </main>

      <footer className="site-footer">
        QuizHub · AI 智能刷题与题库管理平台（acequiz.xyz）· 支持本地离线与云端同步
      </footer>
    </div>
  );
}
