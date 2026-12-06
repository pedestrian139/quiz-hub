import { useMemo, useState } from 'react';
import { getAccuracyTone } from '../../core/questionUtils';
import { Icon } from '../../components/ui/Icons';
import { RollingNumber } from '../../components/motion';
import type { ResultSpec } from '../../pages/quizTypes';
import type { ChapterMeta, Question, UserRecord } from '../../types/quiz';
import { buildMockExamReport } from './mockExamEngine';
import './MockExam.css';

interface MockExamReportProps {
  spec: ResultSpec;
  chapterById?: ReadonlyMap<number, ChapterMeta>;
  onReviewWrong: (
    wrongQuestions: Question[],
    answers: Record<string, UserRecord>,
    subjectiveDrafts?: Record<string, string>,
  ) => void;
  onAddWrongToBook: (
    wrongQuestions: Question[],
    answers: Record<string, UserRecord>,
  ) => { addedCount: number; alreadyInWrongCount: number };
  onBackHome: () => void;
}

export function MockExamReport({
  spec,
  chapterById,
  onReviewWrong,
  onAddWrongToBook,
  onBackHome,
}: MockExamReportProps) {
  const { queue, answers, result, mockExam } = spec;
  const [addedWrongDone, setAddedWrongDone] = useState(false);

  const report = useMemo(
    () => buildMockExamReport(queue, answers, result.elapsedMs, chapterById),
    [answers, chapterById, queue, result.elapsedMs],
  );

  const queueMap = useMemo(
    () => new Map<string, Question>(queue.map((item) => [item.id, item])),
    [queue],
  );

  const wrongQuestions = useMemo(
    () =>
      report.wrongQuestionIds
        .map((id) => queueMap.get(id))
        .filter((item): item is Question => Boolean(item)),
    [queueMap, report.wrongQuestionIds],
  );

  const accuracyTone = getAccuracyTone(report.accuracyPct, report.totalCount);
  const flaggedCount = mockExam?.flaggedIds.length ?? 0;

  const handleAddWrong = () => {
    if (wrongQuestions.length === 0) return;
    onAddWrongToBook(wrongQuestions, answers);
    setAddedWrongDone(true);
  };

  return (
    <div data-testid="mock-exam-report" className="page-wrap page-wrap--result">
      <section className="mock-report-hero">
        <div className="mock-report-hero__eyebrow">
          <span className="pill pill--primary">模拟考场 · 成绩诊断报告</span>
          {mockExam?.timedOut && (
            <span data-testid="mock-timeout-badge" className="pill pill--warn">
              考试时间到，已自动交卷
            </span>
          )}
        </div>

        <div className="mock-report-score-block">
          <span className="mock-report-score-label">模考总正确率</span>
          <strong
            data-testid="mock-report-accuracy"
            data-accuracy-tone={accuracyTone}
            className="mock-report-accuracy accuracy-value"
          >
            <RollingNumber value={report.accuracyPct} suffix="%" durationMs={900} staggerMs={40} />
          </strong>
        </div>

        <div className="result-metrics">
          <div className="result-metric">
            <span className="result-metric__label">答对 / 总题数</span>
            <strong data-testid="mock-report-ratio" className="result-metric__value">
              <RollingNumber
                value={`${report.correctCount} / ${report.totalCount}`}
                durationMs={900}
                staggerMs={40}
              />
            </strong>
          </div>
          <div className="result-metric">
            <span className="result-metric__label">实际用时</span>
            <strong data-testid="mock-report-time" className="result-metric__value">
              <RollingNumber value={report.elapsedFormatted} durationMs={900} staggerMs={40} />
            </strong>
          </div>
          <div className="result-metric">
            <span className="result-metric__label">未作答 / 存疑</span>
            <strong data-testid="mock-report-meta" className="result-metric__value">
              <RollingNumber
                value={`${report.unansweredCount} / ${flaggedCount}`}
                durationMs={900}
                staggerMs={40}
              />
            </strong>
          </div>
        </div>

        <div className="result-actions">
          <button
            type="button"
            data-testid="btn-mock-review-wrong"
            className="btn btn--soft-bad"
            disabled={wrongQuestions.length === 0}
            onClick={() => onReviewWrong(wrongQuestions, answers, mockExam?.subjectiveDrafts)}
          >
            <Icon name="sparkles" size={16} />
            只看错题解析{wrongQuestions.length > 0 ? ` (${wrongQuestions.length})` : ''}
          </button>
          <button
            type="button"
            data-testid="btn-mock-add-wrong-book"
            className="btn btn--primary"
            disabled={wrongQuestions.length === 0 || addedWrongDone}
            onClick={handleAddWrong}
          >
            <Icon name="bookX" size={16} />
            {addedWrongDone ? '已收入错题本' : '全部错题收入错题本'}
          </button>
          <button
            type="button"
            data-testid="btn-mock-back-home"
            className="btn btn--ghost"
            onClick={onBackHome}
          >
            返回工作台
          </button>
        </div>
      </section>

      <section
        data-testid="mock-report-chapters"
        className="mock-diagnosis-card"
        aria-label="分章节正确率诊断"
      >
        <div className="section-head">
          <div className="section-head__main">
            <h2 className="section-head__title">分章节正确率诊断</h2>
            <span className="section-head__hint">按正确率从低到高排序，最薄弱章节置顶提示</span>
          </div>
        </div>

        {report.chapters.length === 0 ? (
          <p className="mock-diagnosis-empty">本次考卷暂无章节统计数据。</p>
        ) : (
          <div className="mock-chapter-list">
            {report.chapters.map((ch, idx) => {
              const chTone = getAccuracyTone(ch.accuracyPct, ch.totalCount);
              const showWeakBadge = idx === 0 && ch.accuracyPct < 85;
              return (
                <div
                  key={ch.chapterId}
                  data-testid={`mock-chapter-row-${ch.chapterId}`}
                  className="mock-chapter-row"
                >
                  <div className="mock-chapter-row__head">
                    <div className="mock-chapter-row__name">
                      <span className="pill pill--neutral">第 {ch.chapterId} 章</span>
                      <strong>{ch.shortTitle}</strong>
                      {showWeakBadge && <span className="pill pill--bad">薄弱优先</span>}
                    </div>
                    <div className="mock-chapter-row__stats">
                      <span className="mock-chapter-row__count">
                        {ch.correctCount} / {ch.totalCount} 题
                      </span>
                      <strong
                        data-accuracy-tone={chTone}
                        className="mock-chapter-row__pct accuracy-value"
                      >
                        {ch.accuracyPct}%
                      </strong>
                    </div>
                  </div>
                  <div
                    className="mock-chapter-bar"
                    role="progressbar"
                    aria-label={`${ch.title}正确率`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={ch.accuracyPct}
                  >
                    <span
                      className="mock-chapter-bar__fill"
                      data-accuracy-tone={chTone}
                      style={{ width: `${ch.accuracyPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
