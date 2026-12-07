import { useMemo, useState } from 'react';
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

interface TypeTileDef {
  mode: QuestionType;
  title: string;
  badgeTone: string;
  icon: IconName;
}

const TYPE_TILES: TypeTileDef[] = [
  { mode: 'choice', title: '单选题', badgeTone: 'brand', icon: 'circleDot' },
  { mode: 'multi', title: '多选题', badgeTone: 'teal', icon: 'checkSquare' },
  { mode: 'tf', title: '判断题', badgeTone: 'ok', icon: 'scale' },
  { mode: 'short', title: '简答题', badgeTone: 'warn', icon: 'fileText' },
  { mode: 'analysis', title: '综合分析题', badgeTone: 'purple', icon: 'network' },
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
  const { bank, questions } = viewModel;
  const matchingCounts = useMemo(() => matchingModes(questions, filters), [questions, filters]);
  const accuracyTone = getAccuracyTone(stats.accuracyPct, stats.practicedCount);
  const [mockConfigOpen, setMockConfigOpen] = useState(false);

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

  const allCount = matchingCounts.all;
  const allStats = modeStatsMap.all;

  return (
    <div className="page-wrap page-wrap--quiz">
      <section className="hero-card hero-card--quiz">
        <h1 className="hero-title">
          {bank.name} · <span className="hero-title__accent">刷题工作台</span>
        </h1>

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
            showLegend={false}
          />

          <div className="stats-grid" aria-label="做题统计概览">
            <div data-testid="stat-done" className="stat-card stat-card--ring">
              <span className="stat-card__label">
                <span className="stat-card__swatch stat-card__swatch--blue" aria-hidden="true" />
                已练题数
              </span>
              <strong className="stat-card__value">
                <RollingNumber value={stats.practicedCount} durationMs={900} staggerMs={40} />
              </strong>
              <span className="stat-card__hint">总题库 {stats.totalCount} 题</span>
            </div>
            <div data-testid="stat-acc" data-accuracy-tone={accuracyTone} className="stat-card stat-card--ring">
              <span className="stat-card__label">
                <span className="stat-card__swatch stat-card__swatch--emerald" aria-hidden="true" />
                总正确率
              </span>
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
            <button type="button" data-testid="stat-wrong" data-empty={stats.wrongCount === 0} className="stat-card stat-card--ring stat-card--bad stat-card--action" onClick={() => onNavigate('wrong')}>
              <span className="stat-card__label">
                <span className="stat-card__swatch stat-card__swatch--bad" aria-hidden="true" />
                错题待攻克
              </span>
              <Icon className="stat-card__arrow" name="chevronRight" size={13} />
              <strong className="stat-card__value">
                <RollingNumber value={stats.wrongCount} durationMs={900} staggerMs={40} />
              </strong>
              <span className="stat-card__hint">点击专项攻克</span>
            </button>
            <button type="button" data-testid="stat-fav" data-empty={stats.favCount === 0} className="stat-card stat-card--ring stat-card--warn stat-card--action" onClick={() => onNavigate('fav')}>
              <span className="stat-card__label">
                <span className="stat-card__swatch stat-card__swatch--warn" aria-hidden="true" />
                重点收藏
              </span>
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

        <WorkbenchFilterBar viewModel={viewModel} filters={filters} onChange={onChangeFilters} matchingCount={allCount} />

        {/* Tier 1: Core Modes (3 equal columns on desktop, stacked on mobile) */}
        <div className="mode-core-grid">
          <button
            type="button"
            data-testid="mode-all"
            className={`mode-core-card mode-core-card--primary${allCount === 0 ? ' is-empty' : ''}`}
            disabled={allCount === 0}
            onClick={() => { if (allCount > 0) onStartMode('all', allCount); }}
          >
            <div className="mode-card__header">
              <div className="mode-card__title-group">
                <span className="mode-card__icon" aria-hidden="true">
                  <Icon name="target" size={20} />
                </span>
                <span className="mode-card__title">总体刷题</span>
              </div>
              <span className="mode-card__count pill pill--brand tnum">{allCount} 题</span>
            </div>
            <div className="mode-core-card__spacer" aria-hidden="true" />
            <div className="mode-card__footer">
              {allStats.practicedCount > 0 && allStats.accuracyPct !== null ? (
                <span className="mode-card__acc tnum">
                  已练 {allStats.practicedCount} 题 · 正确率 {allStats.accuracyPct}%
                </span>
              ) : (
                <span className="mode-card__acc mode-card__acc--muted">
                  {allCount === 0 ? '无匹配题目' : '全题型混合演练'}
                </span>
              )}
              <span className="mode-core-cta" aria-hidden="true">
                开始刷题 <Icon name="arrowRight" size={14} />
              </span>
            </div>
          </button>

          <button
            type="button"
            data-testid="mode-mock-exam"
            className={`mode-core-card mode-core-card--neutral mode-core-card--warn-accent${allCount === 0 ? ' is-empty' : ''}`}
            disabled={allCount === 0}
            onClick={() => {
              if (allCount > 0) setMockConfigOpen(true);
            }}
          >
            <div className="mode-card__header">
              <div className="mode-card__title-group">
                <span className="mode-card__icon mode-card__icon--warn" aria-hidden="true">
                  <Icon name="clock" size={20} />
                </span>
                <span className="mode-card__title">模拟考场</span>
              </div>
              <span className="mode-card__count pill pill--warn tnum">{allCount} 题</span>
            </div>
            <p className="mode-card__desc mode-core-card__desc">
              全真限时闭卷模考，交卷生成诊断报告
            </p>
            <div className="mode-card__footer">
              <span className="mode-card__acc mode-card__acc--muted">
                {allCount === 0 ? '无匹配题目' : '限时盲测 · 考后诊断'}
              </span>
              <span className="mode-card__arrow" aria-hidden="true">
                配置 <Icon name="arrowRight" size={14} />
              </span>
            </div>
          </button>

          <button
            type="button"
            data-testid="mode-recite"
            className={`mode-core-card mode-core-card--neutral mode-core-card--ok-accent${allCount === 0 ? ' is-empty' : ''}`}
            disabled={allCount === 0}
            onClick={() => {
              if (allCount > 0) onStartRecite?.();
            }}
          >
            <div className="mode-card__header">
              <div className="mode-card__title-group">
                <span className="mode-card__icon mode-card__icon--ok" aria-hidden="true">
                  <Icon name="book" size={20} />
                </span>
                <span className="mode-card__title">背题模式</span>
              </div>
              <span className="mode-card__count pill pill--ok tnum">{allCount} 题</span>
            </div>
            <p className="mode-card__desc mode-core-card__desc">
              直接高亮答案并展开解析，考前极速过题
            </p>
            <div className="mode-card__footer">
              <span className="mode-card__acc mode-card__acc--muted">
                {allCount === 0 ? '无匹配题目' : '不计入错题与统计'}
              </span>
              <span className="mode-card__arrow" aria-hidden="true">
                进入 <Icon name="arrowRight" size={14} />
              </span>
            </div>
          </button>
        </div>

        {/* Tier 2: Compact 5-Column Question Type Tiles */}
        <div className="mode-types-section">
          <h3 className="mode-subhead">按题型专项</h3>
          <div className="mode-type-grid">
            {TYPE_TILES.map((tile) => {
              const count = matchingCounts[tile.mode];
              const mStat = modeStatsMap[tile.mode];
              const isEmpty = count === 0;
              return (
                <button
                  key={tile.mode}
                  type="button"
                  data-testid={`mode-${tile.mode}`}
                  className={`mode-type-tile mode-type-tile--${tile.badgeTone}${isEmpty ? ' is-empty' : ''}`}
                  disabled={isEmpty}
                  onClick={() => { if (!isEmpty) onStartMode(tile.mode, count); }}
                >
                  <div className="mode-type-tile__top">
                    <span className="mode-type-tile__lead">
                      <span className="mode-type-tile__icon" aria-hidden="true">
                        <Icon name={tile.icon} size={15} />
                      </span>
                      <span className="mode-type-tile__title">{tile.title}</span>
                    </span>
                    <span className="mode-type-tile__count tnum">{count} 题</span>
                  </div>
                  <div className="mode-type-tile__meta tnum">
                    {mStat.practicedCount > 0 && mStat.accuracyPct !== null
                      ? `已练 ${mStat.practicedCount} · ${mStat.accuracyPct}%`
                      : isEmpty
                        ? '无匹配'
                        : '尚未练习'}
                  </div>
                </button>
              );
            })}
          </div>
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
