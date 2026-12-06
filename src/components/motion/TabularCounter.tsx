import { useEffect, useRef, useState } from 'react';
import './continuity.css';

export interface TabularCounterProps {
  value: number | null;
  suffix?: string;
  fallback?: string;
  decimals?: number;
  className?: string;
}

/** Smoothly rolls numeric values vertically with tabular-nums alignment when stats update. */
export function TabularCounter({
  value,
  suffix = '',
  fallback = '—',
  decimals = 0,
  className,
}: TabularCounterProps) {
  const [display, setDisplay] = useState<number | null>(value);
  const [rollDir, setRollDir] = useState<'up' | 'down' | null>(null);
  const [rollTick, setRollTick] = useState(0);
  const prevValue = useRef<number | null>(value);
  const rafRef = useRef(0);

  useEffect(() => {
    cancelAnimationFrame(rafRef.current);
    const from = prevValue.current;
    prevValue.current = value;

    if (value === null || Number.isNaN(value)) {
      setDisplay(null);
      setRollDir(null);
      return;
    }

    const reduced = typeof globalThis.matchMedia === 'function'
      && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (from === null || Number.isNaN(from) || from === value || reduced) {
      setDisplay(value);
      setRollDir(null);
      return;
    }

    setRollDir(value > from ? 'up' : 'down');
    setRollTick((tick) => tick + 1);

    const start = performance.now();
    const duration = 380;
    const step = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const eased = 1 - (1 - progress) ** 3;
      const current = from + (value - from) * eased;
      setDisplay(progress < 1 ? current : value);
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);

    return () => cancelAnimationFrame(rafRef.current);
  }, [value]);

  const formatted = display === null
    ? fallback
    : `${decimals > 0 ? display.toFixed(decimals) : Math.round(display)}${suffix}`;

  return (
    <span className={`tabular-counter${className ? ` ${className}` : ''}`}>
      <span
        key={rollDir ? `${rollDir}-${rollTick}` : 'static'}
        className={`tabular-counter__wheel${rollDir ? ` tabular-counter--roll-${rollDir}` : ''}`}
      >
        {formatted}
      </span>
    </span>
  );
}
