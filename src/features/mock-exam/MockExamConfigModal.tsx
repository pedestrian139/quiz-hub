import { useEffect, useState, type FormEvent } from 'react';
import { FluidModal, FluidModalSurface, useModalFocus } from '../../components/motion';
import { Icon } from '../../components/ui/Icons';
import {
  MOCK_EXAM_DEFAULT_MINUTES,
  MOCK_EXAM_DURATION_PRESETS,
  MOCK_EXAM_LIMIT_PRESETS,
  MOCK_EXAM_MAX_MINUTES,
  MOCK_EXAM_MIN_MINUTES,
  clampMockExamDuration,
  type MockExamConfig,
} from './mockExamEngine';
import './MockExam.css';

interface MockExamConfigModalProps {
  open: boolean;
  availableCount: number;
  onClose: () => void;
  onStart: (config: MockExamConfig) => void;
}

export function MockExamConfigModal({
  open,
  availableCount,
  onClose,
  onStart,
}: MockExamConfigModalProps) {
  const modalRef = useModalFocus(open);
  const [durationMinutes, setDurationMinutes] = useState<number>(MOCK_EXAM_DEFAULT_MINUTES);
  const [durationInput, setDurationInput] = useState<string>(String(MOCK_EXAM_DEFAULT_MINUTES));
  const [questionLimit, setQuestionLimit] = useState<number>(0);

  useEffect(() => {
    if (!open) return;
    setDurationMinutes(MOCK_EXAM_DEFAULT_MINUTES);
    setDurationInput(String(MOCK_EXAM_DEFAULT_MINUTES));
    setQuestionLimit(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  const parsedCustom = Number(durationInput);
  const effectiveDuration = clampMockExamDuration(
    durationInput.trim() === '' ? durationMinutes : parsedCustom,
  );
  const effectiveCount =
    questionLimit > 0 ? Math.min(availableCount, questionLimit) : availableCount;

  const handleSelectDuration = (mins: number) => {
    setDurationMinutes(mins);
    setDurationInput(String(mins));
  };

  const handleCustomBlur = () => {
    const clamped = clampMockExamDuration(Number(durationInput));
    setDurationMinutes(clamped);
    setDurationInput(String(clamped));
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (availableCount <= 0) return;
    onStart({
      durationMinutes: effectiveDuration,
      questionLimit,
    });
  };

  return (
    <FluidModal
      open={open}
      className="mock-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <FluidModalSurface
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mock-exam-config-title"
        data-testid="mock-exam-config-modal"
        className="mock-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mock-modal__head">
          <div>
            <span className="pill pill--primary">全真限时闭卷</span>
            <h2 id="mock-exam-config-title" className="mock-modal__title">
              配置模拟考场
            </h2>
          </div>
          <button
            type="button"
            className="mock-modal__close"
            aria-label="关闭模拟考场配置"
            onClick={onClose}
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <form className="mock-modal__form" onSubmit={handleSubmit}>
          <div className="mock-field">
            <span className="mock-field__label">考试时长（分钟）</span>
            <div className="mock-pill-row" role="group" aria-label="考试时长预设">
              {MOCK_EXAM_DURATION_PRESETS.map((mins) => {
                const active = effectiveDuration === mins && durationInput.trim() === String(mins);
                return (
                  <button
                    key={mins}
                    type="button"
                    data-testid={`mock-duration-${mins}`}
                    aria-pressed={active ? 'true' : 'false'}
                    className={`mock-pill-btn${active ? ' is-active' : ''}`}
                    onClick={() => handleSelectDuration(mins)}
                  >
                    {mins} 分钟
                  </button>
                );
              })}
              <label className="mock-custom-duration">
                <span>自定义</span>
                <input
                  type="number"
                  inputMode="numeric"
                  data-testid="mock-duration-custom"
                  min={MOCK_EXAM_MIN_MINUTES}
                  max={MOCK_EXAM_MAX_MINUTES}
                  value={durationInput}
                  onChange={(event) => {
                    const raw = event.target.value;
                    setDurationInput(raw);
                    const n = Number(raw);
                    if (Number.isFinite(n) && n >= MOCK_EXAM_MIN_MINUTES && n <= MOCK_EXAM_MAX_MINUTES) {
                      setDurationMinutes(Math.round(n));
                    }
                  }}
                  onBlur={handleCustomBlur}
                />
                <span>分钟</span>
              </label>
            </div>
            <p className="mock-field__hint">
              支持 {MOCK_EXAM_MIN_MINUTES}–{MOCK_EXAM_MAX_MINUTES} 分钟；交卷前隐藏答案解析与 AI 助教。
            </p>
          </div>

          <div className="mock-field">
            <span className="mock-field__label">抽取题量上限</span>
            <div className="mock-pill-row" role="group" aria-label="抽取题量上限">
              {MOCK_EXAM_LIMIT_PRESETS.map((limit) => {
                const active = questionLimit === limit;
                const label = limit === 0 ? `全部 (${availableCount} 题)` : `${limit} 题`;
                return (
                  <button
                    key={limit}
                    type="button"
                    data-testid={`mock-limit-${limit}`}
                    aria-pressed={active ? 'true' : 'false'}
                    className={`mock-pill-btn${active ? ' is-active' : ''}`}
                    onClick={() => setQuestionLimit(limit)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mock-modal__summary" role="status">
            本次模考：共 <strong>{effectiveCount}</strong> 题 · 限时{' '}
            <strong>{effectiveDuration}</strong> 分钟 · 倒计时归零自动交卷
          </div>

          <div className="mock-modal__actions">
            <button
              type="button"
              data-testid="btn-cancel-mock-exam"
              className="btn btn--ghost"
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="btn-start-mock-exam"
              className="btn btn--primary"
              disabled={availableCount <= 0}
            >
              开始模拟考
            </button>
          </div>
        </form>
      </FluidModalSurface>
    </FluidModal>
  );
}
