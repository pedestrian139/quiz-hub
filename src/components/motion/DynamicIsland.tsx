import { useEffect, useState } from 'react';
import './phase7b.css';

export type DynamicIslandState = 'running' | 'completed' | 'interrupted';

interface DynamicIslandProps {
  visible: boolean;
  state: DynamicIslandState;
  title: string;
  fileName: string;
  stageLabel: string;
  progressPercent: number;
  metaLabel: string;
  primaryActionLabel: string;
  onPrimaryAction: () => void;
  onAbort?: () => void;
  abortLabel?: string;
  testId?: string;
  abortTestId?: string;
}

const RING_CIRC = 2 * Math.PI * 7;

export function DynamicIsland({
  visible,
  state,
  title,
  fileName,
  stageLabel,
  progressPercent,
  metaLabel,
  primaryActionLabel,
  onPrimaryAction,
  onAbort,
  abortLabel = '取消任务',
  testId = 'bg-import-capsule',
  abortTestId = 'bg-capsule-abort-btn',
}: DynamicIslandProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!visible) setExpanded(false);
  }, [visible]);

  useEffect(() => {
    if (!expanded) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setExpanded(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  if (!visible) return null;

  const pct = Math.max(0, Math.min(100, Math.round(progressPercent)));
  const ringOffset = RING_CIRC * (1 - pct / 100);

  return (
    <>
      <div
        className={`dynamic-island-scrim${expanded ? ' is-open' : ''}`}
        aria-hidden="true"
        onClick={() => setExpanded(false)}
      />
      <div className="dynamic-island-anchor">
        <aside
          className={`p7b-lg-shell dynamic-island${expanded ? ' is-expanded' : ''}`}
          data-testid={testId}
          data-state={state}
          aria-label="后台资料整理"
        >
          <div className="p7b-lg-clip" aria-hidden="true">
            <div className="p7b-lg-glass" />
          </div>

          <div className="p7b-lg-content dynamic-island__content">
            <div className="dynamic-island__compact">
              <button
                type="button"
                className="dynamic-island__trigger"
                aria-expanded={expanded}
                onClick={() => setExpanded(true)}
              >
                {state === 'running' && (
                  <>
                    <span className="dynamic-island__dot" aria-hidden="true" />
                    <svg className="dynamic-island__ring" viewBox="0 0 18 18" aria-hidden="true">
                      <circle className="dynamic-island__ring-track" cx="9" cy="9" r="7" />
                      <circle
                        className="dynamic-island__ring-arc"
                        cx="9"
                        cy="9"
                        r="7"
                        style={{ strokeDashoffset: ringOffset.toFixed(2) }}
                      />
                    </svg>
                  </>
                )}

                {state === 'completed' && (
                  <span className="dynamic-island__state-badge" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                      <path
                        d="M3.5 8.2L6.6 11.2L12.8 4.8"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                )}

                {state === 'interrupted' && (
                  <span className="dynamic-island__state-badge dynamic-island__state-badge--warn" aria-hidden="true">
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                      <path d="M8 4.2v4.4M8 11.6h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    </svg>
                  </span>
                )}

                <span className="dynamic-island__compact-text tnum" role="status">
                  {title}
                </span>
              </button>

              {state === 'running' && onAbort && (
                <button
                  type="button"
                  className="dynamic-island__abort-icon"
                  aria-label="终止整理"
                  data-testid={abortTestId}
                  onClick={(event) => {
                    event.stopPropagation();
                    onAbort();
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 4l8 8M12 4l-8 8" />
                  </svg>
                </button>
              )}
            </div>

            <div className="dynamic-island__expanded" aria-hidden={!expanded}>
              <div className="dynamic-island__box">
                <div className="dynamic-island__top">
                  <div className="dynamic-island__meta">
                    <div className="dynamic-island__filename">{fileName}</div>
                    <div className="dynamic-island__stage">{stageLabel}</div>
                  </div>
                  <div className="dynamic-island__pct tnum">{pct}%</div>
                </div>

                <div
                  className="dynamic-island__track"
                  role="progressbar"
                  aria-label="后台整理进度"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div className="dynamic-island__fill" style={{ width: `${pct}%` }} />
                </div>

                <div className="dynamic-island__bottom">
                  <span className="dynamic-island__count tnum">{metaLabel}</span>
                  <div className="dynamic-island__actions">
                    {state === 'running' && onAbort && (
                      <button
                        type="button"
                        className="dynamic-island__btn dynamic-island__btn--danger"
                        onClick={() => {
                          setExpanded(false);
                          onAbort();
                        }}
                      >
                        {abortLabel}
                      </button>
                    )}
                    <button
                      type="button"
                      className="dynamic-island__btn"
                      onClick={() => setExpanded(false)}
                    >
                      收起
                    </button>
                    <button
                      type="button"
                      className="dynamic-island__btn dynamic-island__btn--primary"
                      onClick={() => {
                        setExpanded(false);
                        onPrimaryAction();
                      }}
                    >
                      {primaryActionLabel}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}
