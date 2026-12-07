import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import './phase7c.css';

export interface RollingNumberProps {
  value: string | number | null;
  suffix?: string;
  fallback?: string;
  decimals?: number;
  durationMs?: number;
  staggerMs?: number;
  rtlStagger?: boolean;
  className?: string;
  'data-testid'?: string;
  'aria-label'?: string;
}

interface RollingCell {
  key: string;
  isDigit: boolean;
  char: string;
  staggerIdx: number;
}

function formatDisplayValue(
  value: string | number | null,
  suffix: string,
  fallback: string,
  decimals: number,
): string {
  if (value === null) return fallback;
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return fallback;
    const numStr = decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
    return `${numStr}${suffix}`;
  }
  return `${value}${suffix}`;
}

function buildCells(str: string, rtlStagger: boolean): RollingCell[] {
  const chars = Array.from(str);
  const totalDigits = chars.reduce((count, ch) => count + (/^[0-9]$/.test(ch) ? 1 : 0), 0);
  let digitCursor = 0;

  return chars.map((ch, idx) => {
    const isDigit = /^[0-9]$/.test(ch);
    if (isDigit) {
      const staggerIdx = rtlStagger ? totalDigits - 1 - digitCursor : digitCursor;
      digitCursor += 1;
      return {
        key: `d-${chars.length}-${idx}`,
        isDigit: true,
        char: ch,
        staggerIdx: Math.max(0, staggerIdx),
      };
    }
    return {
      key: `s-${chars.length}-${idx}`,
      isDigit: false,
      char: ch,
      staggerIdx: 0,
    };
  });
}

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Tabular vertical odometer counter using CSS pseudo-elements for visual digits
 * so DOM `textContent` stays exact for accessibility and automated assertions.
 */
export function RollingNumber({
  value,
  suffix = '',
  fallback = '—',
  decimals = 0,
  durationMs = 900,
  staggerMs = 40,
  rtlStagger = true,
  className,
  'data-testid': testId,
  'aria-label': ariaLabel,
}: RollingNumberProps) {
  const formatted = formatDisplayValue(value, suffix, fallback, decimals);
  const [renderedText, setRenderedText] = useState(formatted);
  const [reducedFlash, setReducedFlash] = useState(false);
  const prevTextRef = useRef(formatted);
  const mountedRef = useRef(false);
  const rafRef = useRef(0);

  useLayoutEffect(() => {
    cancelAnimationFrame(rafRef.current);

    if (!mountedRef.current) {
      mountedRef.current = true;
      prevTextRef.current = formatted;
      setRenderedText(formatted);
      return;
    }

    const prev = prevTextRef.current;
    if (prev === formatted) return;
    prevTextRef.current = formatted;

    if (prefersReducedMotion()) {
      setRenderedText(formatted);
      setReducedFlash((flag) => !flag);
      return;
    }

    const prevChars = Array.from(prev);
    const nextChars = Array.from(formatted);
    const sameShape =
      prevChars.length === nextChars.length &&
      prevChars.every((ch, idx) => /^[0-9]$/.test(ch) === /^[0-9]$/.test(nextChars[idx]!));

    if (sameShape) {
      setRenderedText(formatted);
      return;
    }

    // Shape changed (e.g. 9 -> 10 or — -> 100%): prime new digits at 0, then roll smoothly
    const primed = nextChars.map((ch) => (/^[0-9]$/.test(ch) ? '0' : ch)).join('');
    setRenderedText(primed);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => {
        setRenderedText(formatted);
      });
    });

    return () => cancelAnimationFrame(rafRef.current);
  }, [formatted]);

  useEffect(() => {
    return () => cancelAnimationFrame(rafRef.current);
  }, []);

  const cells = buildCells(renderedText, rtlStagger);
  const rootStyle = {
    '--rolling-duration': `${durationMs}ms`,
    '--rolling-stagger': `${staggerMs}ms`,
  } as CSSProperties;

  return (
    <span
      data-testid={testId}
      aria-label={ariaLabel}
      className={`rolling-number${reducedFlash ? ' is-reduced-flash' : ''}${className ? ` ${className}` : ''}`}
      style={rootStyle}
    >
      <span className="rolling-number__sr">{formatted}</span>
      <span className="rolling-number__visual" aria-hidden="true">
        {cells.map((cell) =>
          cell.isDigit ? (
            <span key={cell.key} className="rolling-number__digit">
              <span
                className="rolling-number__strip"
                style={
                  {
                    '--digit': cell.char,
                    '--stagger': String(cell.staggerIdx),
                  } as CSSProperties
                }
              />
            </span>
          ) : (
            <span
              key={cell.key}
              className="rolling-number__static"
              data-char={cell.char === ' ' ? '\u00A0' : cell.char}
            />
          ),
        )}
      </span>
    </span>
  );
}
