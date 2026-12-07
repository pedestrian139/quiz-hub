import { useEffect, useId, useRef } from 'react';
import { RollingNumber } from './RollingNumber';
import './phase7c.css';

export interface ActivityRingsProps {
  progressPct: number;
  progressSub: string;
  accuracyPct: number;
  accuracySub: string;
  masteryPct: number;
  masterySub: string;
  compositePct: number;
  durationMs?: number;
  showLegend?: boolean;
  className?: string;
}

interface RingSpec {
  id: 'progress' | 'accuracy' | 'mastery';
  r: number;
  circ: number;
  gradId: string;
  tipFill: string;
}

function clampPct(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(100, val));
}

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Three-layer concentric Apple Activity rings with OKLCH gradients,
 * interruptible spring sweep, and synchronized RollingNumber readouts.
 */
export function ActivityRings({
  progressPct,
  progressSub,
  accuracyPct,
  accuracySub,
  masteryPct,
  masterySub,
  compositePct,
  durationMs = 850,
  showLegend = true,
  className,
}: ActivityRingsProps) {
  const uid = useId().replace(/:/g, '');
  const blueGradId = `ring-blue-${uid}`;
  const emeraldGradId = `ring-emerald-${uid}`;
  const amberGradId = `ring-amber-${uid}`;
  const tipFilterId = `ring-tip-${uid}`;

  const specs: RingSpec[] = [
    { id: 'progress', r: 90, circ: 2 * Math.PI * 90, gradId: blueGradId, tipFill: 'oklch(0.66 0.18 242)' },
    { id: 'accuracy', r: 68, circ: 2 * Math.PI * 68, gradId: emeraldGradId, tipFill: 'oklch(0.69 0.17 160)' },
    { id: 'mastery', r: 46, circ: 2 * Math.PI * 46, gradId: amberGradId, tipFill: 'oklch(0.76 0.17 66)' },
  ];

  const arcRefs = useRef<Record<RingSpec['id'], SVGCircleElement | null>>({
    progress: null,
    accuracy: null,
    mastery: null,
  });
  const tipRefs = useRef<Record<RingSpec['id'], SVGCircleElement | null>>({
    progress: null,
    accuracy: null,
    mastery: null,
  });
  const motionState = useRef<Record<RingSpec['id'], { pos: number; vel: number }>>({
    progress: { pos: 0, vel: 0 },
    accuracy: { pos: 0, vel: 0 },
    mastery: { pos: 0, vel: 0 },
  });

  const targetProgress = clampPct(progressPct);
  const targetAccuracy = clampPct(accuracyPct);
  const targetMastery = clampPct(masteryPct);
  const targetComposite = clampPct(compositePct);

  useEffect(() => {
    const targets: Record<RingSpec['id'], number> = {
      progress: targetProgress,
      accuracy: targetAccuracy,
      mastery: targetMastery,
    };

    const paintRing = (spec: RingSpec, pct: number) => {
      const clamped = clampPct(pct);
      const arc = arcRefs.current[spec.id];
      const tip = tipRefs.current[spec.id];
      if (arc) {
        arc.style.strokeDasharray = `${spec.circ} ${spec.circ}`;
        arc.style.strokeDashoffset = `${(spec.circ * (1 - clamped / 100)).toFixed(2)}`;
      }
      if (tip) {
        const rad = -Math.PI / 2 + (clamped / 100) * Math.PI * 2;
        tip.setAttribute('cx', (110 + spec.r * Math.cos(rad)).toFixed(2));
        tip.setAttribute('cy', (110 + spec.r * Math.sin(rad)).toFixed(2));
        tip.style.opacity = clamped < 3 ? '0' : String(Math.min(0.9, clamped / 18));
      }
    };

    if (prefersReducedMotion()) {
      for (const spec of specs) {
        motionState.current[spec.id] = { pos: targets[spec.id], vel: 0 };
        paintRing(spec, targets[spec.id]);
      }
      return;
    }

    const durSec = Math.max(0.25, durationMs / 1000);
    const zeta = 0.8;
    const omega = 4.6 / durSec;
    const stiffness = omega * omega;
    const damping = 2 * zeta * omega;
    const staggerMs = Math.min(70, Math.round(durationMs * 0.06));

    const rafIds: number[] = [];
    const timerIds: number[] = [];

    specs.forEach((spec, idx) => {
      const to = targets[spec.id];
      const timerId = window.setTimeout(() => {
        let lastTime = performance.now();
        const tick = (now: number) => {
          const dt = Math.min(0.032, (now - lastTime) / 1000);
          lastTime = now;
          const st = motionState.current[spec.id];
          const force = (to - st.pos) * stiffness;
          const drag = st.vel * damping;
          st.vel += (force - drag) * dt;
          st.pos += st.vel * dt;

          if (Math.abs(to - st.pos) < 0.08 && Math.abs(st.vel) < 0.25) {
            st.pos = to;
            st.vel = 0;
            paintRing(spec, to);
            return;
          }

          paintRing(spec, st.pos);
          rafIds[idx] = requestAnimationFrame(tick);
        };
        rafIds[idx] = requestAnimationFrame(tick);
      }, idx * staggerMs);
      timerIds.push(timerId);
    });

    return () => {
      timerIds.forEach((id) => window.clearTimeout(id));
      rafIds.forEach((id) => cancelAnimationFrame(id));
    };
  }, [durationMs, targetProgress, targetAccuracy, targetMastery]);

  return (
    <div
      data-testid="activity-rings"
      className={`activity-rings${showLegend ? '' : ' activity-rings--compact'}${className ? ` ${className}` : ''}`}
      aria-label="学习活动同心圆环概览"
    >
      <div className="activity-rings__stage">
        <svg className="activity-rings__svg" viewBox="0 0 220 220" aria-hidden="true">
          <defs>
            <linearGradient id={blueGradId} x1="15%" y1="5%" x2="85%" y2="95%" colorInterpolation="sRGB">
              <stop offset="0%" stopColor="oklch(0.74 0.16 225)" />
              <stop offset="50%" stopColor="oklch(0.62 0.19 245)" />
              <stop offset="100%" stopColor="oklch(0.55 0.21 258)" />
            </linearGradient>
            <linearGradient id={emeraldGradId} x1="15%" y1="5%" x2="85%" y2="95%" colorInterpolation="sRGB">
              <stop offset="0%" stopColor="oklch(0.78 0.16 155)" />
              <stop offset="50%" stopColor="oklch(0.68 0.17 160)" />
              <stop offset="100%" stopColor="oklch(0.59 0.16 168)" />
            </linearGradient>
            <linearGradient id={amberGradId} x1="15%" y1="5%" x2="85%" y2="95%" colorInterpolation="sRGB">
              <stop offset="0%" stopColor="oklch(0.84 0.16 86)" />
              <stop offset="50%" stopColor="oklch(0.75 0.18 68)" />
              <stop offset="100%" stopColor="oklch(0.67 0.19 46)" />
            </linearGradient>
            <filter id={tipFilterId} x="-60%" y="-60%" width="220%" height="220%">
              <feDropShadow dx="0" dy="1.5" stdDeviation="2.4" floodColor="#000000" floodOpacity="0.26" />
            </filter>
          </defs>

          <circle className="activity-rings__track activity-rings__track--blue" cx="110" cy="110" r="90" />
          <circle className="activity-rings__track activity-rings__track--emerald" cx="110" cy="110" r="68" />
          <circle className="activity-rings__track activity-rings__track--amber" cx="110" cy="110" r="46" />

          <g transform="rotate(-90 110 110)">
            {specs.map((spec) => (
              <circle
                key={spec.id}
                ref={(node) => {
                  arcRefs.current[spec.id] = node;
                }}
                className="activity-rings__arc"
                cx="110"
                cy="110"
                r={spec.r}
                stroke={`url(#${spec.gradId})`}
                strokeDasharray={`${spec.circ} ${spec.circ}`}
                strokeDashoffset={spec.circ}
              />
            ))}
          </g>

          {specs.map((spec) => (
            <circle
              key={`tip-${spec.id}`}
              ref={(node) => {
                tipRefs.current[spec.id] = node;
              }}
              className="activity-rings__tip"
              cx="110"
              cy={110 - spec.r}
              r="7.4"
              fill={spec.tipFill}
              filter={`url(#${tipFilterId})`}
              style={{ opacity: 0 }}
            />
          ))}
        </svg>

        <div className="activity-rings__center">
          <div className="activity-rings__center-val">
            <RollingNumber
              data-testid="activity-rings-composite"
              value={targetComposite}
              suffix="%"
              durationMs={900}
              staggerMs={40}
            />
          </div>
          <div className="activity-rings__center-label">综合掌握</div>
        </div>
      </div>

      {showLegend && (
        <div className="activity-rings__legend">
          <div className="activity-rings__row">
            <div className="activity-rings__row-left">
              <span className="activity-rings__swatch activity-rings__swatch--blue" aria-hidden="true" />
              <div>
                <div className="activity-rings__name">刷题进度</div>
                <div className="activity-rings__sub">{progressSub}</div>
              </div>
            </div>
            <div className="activity-rings__pct">
              <RollingNumber value={targetProgress} suffix="%" durationMs={900} staggerMs={40} />
            </div>
          </div>

          <div className="activity-rings__row">
            <div className="activity-rings__row-left">
              <span className="activity-rings__swatch activity-rings__swatch--emerald" aria-hidden="true" />
              <div>
                <div className="activity-rings__name">总正确率</div>
                <div className="activity-rings__sub">{accuracySub}</div>
              </div>
            </div>
            <div className="activity-rings__pct">
              <RollingNumber value={targetAccuracy} suffix="%" durationMs={900} staggerMs={40} />
            </div>
          </div>

          <div className="activity-rings__row">
            <div className="activity-rings__row-left">
              <span className="activity-rings__swatch activity-rings__swatch--amber" aria-hidden="true" />
              <div>
                <div className="activity-rings__name">错题攻克</div>
                <div className="activity-rings__sub">{masterySub}</div>
              </div>
            </div>
            <div className="activity-rings__pct">
              <RollingNumber value={targetMastery} suffix="%" durationMs={900} staggerMs={40} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
