import { Fragment, useEffect, useMemo, useState } from 'react';
import type { HomeStats, QuestionType, UserStore } from '../types/quiz';
import { getAccuracyTone } from '../core/questionUtils';
import { computeModeStats } from '../core/quizEngine';
import type { BankViewModel } from '../utils/bankCatalog';
import type { ImportModalTab } from '../utils/BankLibraryContext';
import type { BankRecord } from '../utils/quizImportTypes';
import type { Route } from '../router/useHashRoute';
import { dedupeSwitchableBanks, formatBankSwitcherLabel } from '../core/bankDedup';
import { Icon, type IconName } from '../components/ui/Icons';
import { ActivityRings, RollingNumber } from '../components/motion';
import { LiquidBankPopover } from '../components/motion/LiquidBankPopover';
import { WorkbenchFilterBar } from '../components/workbench/WorkbenchFilterBar';
import { matchingModes } from '../components/workbench/workbenchFilters';
import { MockExamConfigModal, type MockExamConfig } from '../features/mock-exam';
import type { FilterState, Notify } from './quizTypes';
import './QuizHome.css';

const TOUCH_OR_MOBILE_QUERY = '(max-width: 767px), (hover: none) and (pointer: coarse)';

function readTouchOrMobile(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return Boolean(window.matchMedia(TOUCH_OR_MOBILE_QUERY).matches);
}

interface ModeCardDef {
  mode: 'all' | QuestionType;
  title: string;
  subtitle: string;
  badgeTone: string;
  icon: IconName;
  wide?: boolean;
}

const MODE_CARDS: ModeCardDef[] = [
  {
    mode: 'all',
    title: '总体刷题',
    subtitle: '混合单选、多选、判断、简答与综合分析，模拟真实考卷结构全面演练',
    badgeTone: 'brand',
    icon: 'target',
    wide: true,
  },
  {
    mode: 'choice',
    title: '单选题',
    subtitle: '选项概念与方法辨析，点击或按数字/字母键即时判分',
    badgeTone: 'brand',
    icon: 'circleDot',
  },
  {
    mode: 'multi',
    title: '多选题',
    subtitle: '多维度特征与要素组合判断，少选、多选或错选均判错',
    badgeTone: 'teal',
    icon: 'checkSquare',
  },
  {
    mode: 'tf',
    title: '判断题',
    subtitle: '高频易混命题正误速判，精准扫除概念盲区',
    badgeTone: 'ok',
    icon: 'scale',
  },
  {
    mode: 'short',
    title: '简答题',
    subtitle: '支持自主作答 AI 对照采分点批改，或展开参考答案三级自评',
    badgeTone: 'warn',
    icon: 'fileText',
  },
  {
    mode: 'analysis',
    title: '综合分析题',
    subtitle: '跨章节系统流程设计、模型优劣对比与场景应用深度剖析',
    badgeTone: 'purple',
    icon: 'network',
  },
];

export type QuizHomeFilters = Omit<FilterState, 'search'>;

interface QuizHomeProps {
  viewModel: BankViewModel;
  banks: BankRecord[];
  activeBankId: string;
  store: UserStore;
  stats: HomeStats;
  filters: QuizHomeFilters;
  onChangeFilters: (next: QuizHomeFilters) => void;
  onSwitchBank: (bankId: string) => void;
  onOpenImport: (tab?: ImportModalTab) => void;
  onStartMode: (mode: 'all' | QuestionType, matchingCount: number) => void;
  onStartMockExam?: (config: MockExamConfig) => void;
  onStartRecite?: () => void;
  onNavigate: (route: Route) => void;
  onImportStore: (next: UserStore) => void;
  onResetStore: () => void;
  notify: Notify;
}

export function QuizHome({
  viewModel,
  banks,
  activeBankId,
  store,
  stats,
  filters,
  onChangeFilters,
  onSwitchBank,
  onOpenImport,
  onStartMode,
  onStartMockExam,
  onStartRecite,
  onNavigate,
}: QuizHomeProps) {
  const { bank, questions, chapters, counts } = viewModel;
  const matchingCounts = useMemo(() => matchingModes(questions, filters), [questions, filters]);
  const accuracyTone = getAccuracyTone(stats.accuracyPct, stats.practicedCount);
  const [isTouchOrMobile, setIsTouchOrMobile] = useState<boolean>(readTouchOrMobile);
  const [mockConfigOpen, setMockConfigOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(TOUCH_OR_MOBILE_QUERY);
    const update = () => setIsTouchOrMobile(Boolean(media.matches));
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, []);

  const bankOptions = useMemo(() => {
    const unique = dedupeSwitchableBanks(banks, activeBankId);
    return unique.map((item) => ({ value: item.id, label: formatBankSwitcherLabel(item, unique) }));
  }, [banks, activeBankId]);

  const modeStatsMap = useMemo(() => {
    return {
      all: computeModeStats(questions, store, 'all'),
      choice: computeModeStats(questions, store, 'choice'),
      multi: computeModeStats(questions, store, 'multi'),
      tf: computeModeStats(questions, store, 'tf'),
      short: computeModeStats(questions, store, 'short'),
      analysis: computeModeStats(questions, store, 'analysis'),
    };
  }, [questions, store]);

  const ringMetrics = useMemo(() => {
    const progressPct = stats.totalCount > 0 ? Math.round((stats.practicedCount / stats.totalCount) * 100) : 0;
    const accuracyPct = stats.practicedCount > 0 && stats.accuracyPct !== null ? stats.accuracyPct : 0;
    const masteryPct = stats.practicedCount > 0
      ? Math.max(0, Math.round(((stats.practicedCount - stats.wrongCount) / stats.practicedCount) * 100))
      : 0;
    const compositePct = stats.practicedCount > 0
      ? Math.round(progressPct * 0.3 + accuracyPct * 0.45 + masteryPct * 0.25)
      : 0;
    return {
      progressPct,
      progressSub: `${stats.practicedCount} / ${stats.totalCount} 题`,
      accuracyPct,
      accuracySub: stats.practicedCount > 0 ? `答对 ${stats.correctCount} / ${stats.practicedCount} 题` : '答题后统计',
      masteryPct,
      masterySub: stats.wrongCount > 0 ? `待攻克 ${stats.wrongCount} 题` : stats.practicedCount > 0 ? '错题已清零' : '暂无错题',
      compositePct,
    };
  }, [stats]);

  return (
    <div className="page-wrap page-wrap--quiz">
      <section className="hero-card hero-card--quiz">
        <div className="hero-eyebrow">
          <span data-testid="quiz-badge-total" className="pill pill--primary">
            题库共 {counts.total} 道题
          </span>
          <span className="pill pill--neutral">{chapters.length} 章全覆盖</span>
          <span className="pill pill--subtle">
            <Icon name="shield" size={13} />
            独立保存进度 · 支持云同步
          </span>
        </div>
        <h1 className="hero-title">
          {bank.name} · <span className="hero-title__accent">刷题工作台</span>
        </h1>
        <p className="hero-subtitle">
          {isTouchOrMobile ? (
            '选择目标题库与范围，点击任一题型卡片即可开始练习，支持 AI 深度解析。'
          ) : (
            <>
              <span className="shortcut-only-copy">
                支持键盘快捷键（1–4 / A–D 选项、1 / 0 判断、Enter 提交 / 下一题、← / → 切题）与 AI 深度解析。
              </span>
              <span className="touch-only-copy">
                选择目标题库与范围，点击任一题型卡片即可开始练习，支持 AI 深度解析。
              </span>
            </>
          )}
        </p>

        <div className="bank-switcher-bar" aria-label="切换当前练习题库">
          <div className="bank-switcher-bar__control">
            <LiquidBankPopover id="quiz-bank-switcher" testId="bank-switcher" label="当前题库" value={activeBankId} options={bankOptions} onChange={onSwitchBank} />
          </div>
          <div className="bank-switcher-bar__actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => onOpenImport('import')}
            >
              <Icon name="sparkles" size={14} />
              AI 洗题导入
            </button>
          </div>
        </div>

        <div className="hero-overview">
          <ActivityRings
            progressPct={ringMetrics.progressPct}
            progressSub={ringMetrics.progressSub}
            accuracyPct={ringMetrics.accuracyPct}
            accuracySub={ringMetrics.accuracySub}
            masteryPct={ringMetrics.masteryPct}
            masterySub={ringMetrics.masterySub}
            compositePct={ringMetrics.compositePct}
            durationMs={850}
          />

          <div className="stats-grid" aria-label="做题统计概览">
            <div data-testid="stat-done" className="stat-card">
              <span className="stat-card__label">已练题数</span>
              <strong className="stat-card__value">
                <RollingNumber value={stats.practicedCount} durationMs={900} staggerMs={40} />
              </strong>
              <span className="stat-card__hint">总题库 {stats.totalCount} 题</span>
            </div>
            <div data-testid="stat-acc" data-accuracy-tone={accuracyTone} className="stat-card">
              <span className="stat-card__label">总正确率</span>
              <strong
                data-testid="stat-acc-value"
                data-accuracy-tone={accuracyTone}
                className="stat-card__value accuracy-value"
              >
                <RollingNumber
                  value={stats.practicedCount === 0 || stats.accuracyPct === null ? null : stats.accuracyPct}
                  suffix="%"
                  fallback="—"
                  durationMs={900}
                  staggerMs={40}
                />
              </strong>
              <span className="stat-card__hint">
                {stats.practicedCount > 0 ? `答对 ${stats.correctCount} 题` : '答题后自动统计'}
              </span>
            </div>
            <button type="button" data-testid="stat-wrong" data-empty={stats.wrongCount === 0} className="stat-card stat-card--bad stat-card--action" onClick={() => onNavigate('wrong')}>
              <span className="stat-card__label">错题待攻克</span>
              <Icon className="stat-card__arrow" name="chevronRight" size={13} />
              <strong className="stat-card__value">
                <RollingNumber value={stats.wrongCount} durationMs={900} staggerMs={40} />
              </strong>
              <span className="stat-card__hint">点击专项攻克</span>
            </button>
            <button type="button" data-testid="stat-fav" data-empty={stats.favCount === 0} className="stat-card stat-card--warn stat-card--action" onClick={() => onNavigate('fav')}>
              <span className="stat-card__label">重点收藏</span>
              <Icon className="stat-card__arrow" name="chevronRight" size={13} />
              <strong className="stat-card__value">
                <RollingNumber value={stats.favCount} durationMs={900} staggerMs={40} />
              </strong>
              <span className="stat-card__hint">点击集中复盘</span>
            </button>
          </div>
        </div>
      </section>

      <section className="mode-section" aria-label="刷题模式选择">
        <div className="section-head">
          <h2 className="section-head__title">选择刷题模式</h2>
        </div>

        <WorkbenchFilterBar viewModel={viewModel} filters={filters} onChange={onChangeFilters} matchingCount={matchingCounts.all} />

        <div className="mode-grid">
          {MODE_CARDS.map((card) => {
            const count = matchingCounts[card.mode];
            const mStat = modeStatsMap[card.mode];
            const isEmpty = count === 0;
            return (
              <Fragment key={card.mode}>
              <button
                type="button"
                data-testid={`mode-${card.mode}`}
                className={`mode-card mode-card--${card.badgeTone}${card.wide ? ' mode-card--wide' : ''}${isEmpty ? ' is-empty' : ''}`}
                disabled={isEmpty}
                onClick={() => { if (!isEmpty) onStartMode(card.mode, count); }}
              >
                <div className="mode-card__header">
                  <div className="mode-card__title-group">
                    <span className="mode-card__icon" aria-hidden="true">
                      <Icon name={card.icon} size={20} />
                    </span>
                    <span className="mode-card__title">{card.title}</span>
                  </div>
                  <span className={`mode-card__count pill pill--${card.badgeTone}`}>
                    {count} 题
                  </span>
                </div>
                <p className="mode-card__desc">{card.subtitle}</p>
                <div className="mode-card__footer">
                  {mStat.practicedCount > 0 && mStat.accuracyPct !== null ? (
                    <span className="mode-card__acc">
                      已练 {mStat.practicedCount} 题 · 正确率 {mStat.accuracyPct}%
                    </span>
                  ) : (
                    <span className="mode-card__acc mode-card__acc--muted">
                      {isEmpty ? '当前筛选无匹配题目' : '尚未练习 · 点击开始'}
                    </span>
                  )}
                  <span className="mode-card__arrow" aria-hidden="true">
                    开始 <Icon name="arrowRight" size={15} />
                  </span>
                </div>
              </button>
              {card.mode === 'all' && (
                <button
                  type="button"
                  data-testid="mode-mock-exam"
                  className={`mode-card mode-card--warn${count === 0 ? ' is-empty' : ''}`}
                  disabled={count === 0}
                  onClick={() => {
                    if (count > 0) setMockConfigOpen(true);
                  }}
                >
                  <div className="mode-card__header">
                    <div className="mode-card__title-group">
                      <span className="mode-card__icon" aria-hidden="true">
                        <Icon name="clock" size={20} />
                      </span>
                      <span className="mode-card__title">模拟考场</span>
                    </div>
                    <span className="mode-card__count pill pill--warn">
                      {count} 题
                    </span>
                  </div>
                  <p className="mode-card__desc">
                    全真限时闭卷模考，答题期间隐藏解析，交卷生成分章节诊断报告
                  </p>
                  <div className="mode-card__footer">
                    <span className="mode-card__acc mode-card__acc--muted">
                      {count === 0 ? '当前筛选无匹配题目' : '限时盲测 · 存疑标记 · 考后诊断'}
                    </span>
                    <span className="mode-card__arrow" aria-hidden="true">
                      配置 <Icon name="arrowRight" size={15} />
                    </span>
                  </div>
                </button>
              )}
              {card.mode === 'all' && (
                <button
                  type="button"
                  data-testid="mode-recite"
                  className={`mode-card mode-card--ok${count === 0 ? ' is-empty' : ''}`}
                  disabled={count === 0}
                  onClick={() => {
                    if (count > 0) onStartRecite?.();
                  }}
                >
                  <div className="mode-card__header">
                    <div className="mode-card__title-group">
                      <span className="mode-card__icon" aria-hidden="true">
                        <Icon name="book" size={20} />
                      </span>
                      <span className="mode-card__title">背题模式</span>
                    </div>
                    <span className="mode-card__count pill pill--ok">
                      {count} 题
                    </span>
                  </div>
                  <p className="mode-card__desc">
                    直接高亮正确答案并默认展开解析，配合 ← / → 考前极速过题
                  </p>
                  <div className="mode-card__footer">
                    <span className="mode-card__acc mode-card__acc--muted">
                      {count === 0 ? '当前筛选无匹配题目' : '高亮答案 · 不计入错题与统计'}
                    </span>
                    <span className="mode-card__arrow" aria-hidden="true">
                      背题 <Icon name="arrowRight" size={15} />
                    </span>
                  </div>
                </button>
              )}
              </Fragment>
            );
          })}
        </div>
      </section>

      <MockExamConfigModal
        open={mockConfigOpen}
        availableCount={matchingCounts.all}
        onClose={() => setMockConfigOpen(false)}
        onStart={(config) => {
          setMockConfigOpen(false);
          onStartMockExam?.(config);
        }}
      />
    </div>
  );
}
