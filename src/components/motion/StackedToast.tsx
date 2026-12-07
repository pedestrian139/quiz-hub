import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import './phase7b.css';

export interface StackedToastItem {
  id: string;
  message: string;
  title?: string;
  tone: 'info' | 'success' | 'error';
}

interface StackedToastProps {
  toasts: readonly StackedToastItem[];
  onDismiss: (id: string) => void;
  onClearAll?: () => void;
  onPauseTimers?: (paused: boolean) => void;
}

const FALLBACK_CARD_HEIGHT = 64;
const EXPAND_GAP = 10;

function ToneIcon({ tone }: { tone: StackedToastItem['tone'] }) {
  if (tone === 'success') {
    return (
      <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
        <path
          d="M3.8 9.2L7.3 12.6L14.5 5.4"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (tone === 'error') {
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
        <path d="M12 9v4M12 17h.01" />
        <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4l2.5 2.5" />
    </svg>
  );
}

export function StackedToast({ toasts, onDismiss, onClearAll, onPauseTimers }: StackedToastProps) {
  const [hovered, setHovered] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const expanded = (hovered || pinnedOpen) && toasts.length > 0;

  useEffect(() => {
    if (toasts.length <= 1 && pinnedOpen) {
      setPinnedOpen(false);
    }
  }, [toasts.length, pinnedOpen]);

  useEffect(() => {
    onPauseTimers?.(expanded);
  }, [expanded, onPauseTimers]);

  useLayoutEffect(() => {
    if (toasts.length === 0) return;
    const measured: Record<string, number> = {};
    for (const item of toasts) {
      const node = itemRefs.current[item.id];
      measured[item.id] = node && node.offsetHeight > 0 ? node.offsetHeight : FALLBACK_CARD_HEIGHT;
    }
    setHeights(measured);
  }, [toasts]);

  if (toasts.length === 0) return null;

  let expandedYAcc = 0;
  const cardLayouts = toasts.map((item, idx) => {
    const cardHeight = heights[item.id] ?? FALLBACK_CARD_HEIGHT;
    if (expanded) {
      const y = expandedYAcc;
      expandedYAcc += cardHeight + EXPAND_GAP;
      return { y, scale: 1, opacity: 1, innerOpacity: 1, pointerEvents: 'auto' as const };
    }
    if (idx === 0) {
      return { y: 0, scale: 1, opacity: 1, innerOpacity: 1, pointerEvents: 'auto' as const };
    }
    if (idx === 1) {
      return { y: 12, scale: 0.93, opacity: 0.96, innerOpacity: 0.2, pointerEvents: 'auto' as const };
    }
    if (idx === 2) {
      return { y: 24, scale: 0.86, opacity: 0.86, innerOpacity: 0.06, pointerEvents: 'auto' as const };
    }
    return { y: 32, scale: 0.8, opacity: 0, innerOpacity: 0, pointerEvents: 'none' as const };
  });

  const firstHeight = heights[toasts[0]?.id ?? ''] ?? FALLBACK_CARD_HEIGHT;
  const deckHeight = expanded
    ? Math.max(firstHeight, expandedYAcc - EXPAND_GAP)
    : firstHeight + Math.min(toasts.length - 1, 2) * 12;

  return (
    <div
      className={`stacked-toast-deck${toasts.length > 1 ? ' has-multiple' : ''}${expanded ? ' is-expanded' : ''}`}
      data-testid="stacked-toast-deck"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {toasts.length > 1 && (
        <div className="stacked-toast-deck__header">
          <button
            type="button"
            className="stacked-toast-deck__action"
            data-testid="stacked-toast-toggle"
            onClick={() => setPinnedOpen((prev) => !prev)}
          >
            {pinnedOpen ? '收起堆叠' : '展开堆叠'}
          </button>
          {onClearAll && (
            <button
              type="button"
              className="stacked-toast-deck__action"
              data-testid="stacked-toast-clear-all"
              onClick={onClearAll}
            >
              全部清除
            </button>
          )}
        </div>
      )}

      <div className="stacked-toast-deck__list" style={{ height: `${deckHeight}px` }}>
        {toasts.map((item, idx) => {
          const layout = cardLayouts[idx]!;
          const defaultTitle =
            item.tone === 'success' ? '操作成功' : item.tone === 'error' ? '操作提醒' : '系统提示';
          return (
            <div
              key={item.id}
              ref={(node) => {
                itemRefs.current[item.id] = node;
              }}
              role="status"
              data-testid="stacked-toast-item"
              data-tone={item.tone}
              className="p7b-lg-shell stacked-toast"
              style={{
                zIndex: 100 - idx,
                opacity: layout.opacity,
                pointerEvents: layout.pointerEvents,
                transform: `translate3d(0, ${layout.y}px, 0) scale(${layout.scale})`,
              }}
              onClick={() => {
                if (toasts.length > 1 && !hovered) {
                  setPinnedOpen((prev) => !prev);
                }
              }}
            >
              <div className="p7b-lg-clip" aria-hidden="true">
                <div className="p7b-lg-glass" />
              </div>
              <div className="p7b-lg-content stacked-toast__inner" style={{ opacity: layout.innerOpacity }}>
                <span className={`stacked-toast__icon stacked-toast__icon--${item.tone}`} aria-hidden="true">
                  <ToneIcon tone={item.tone} />
                </span>
                <div className="stacked-toast__copy">
                  <div className="stacked-toast__title">{item.title ?? item.message}</div>
                  {item.title && <div className="stacked-toast__desc tnum">{item.message}</div>}
                  {!item.title && <div className="stacked-toast__desc tnum">{defaultTitle}</div>}
                </div>
                <button
                  type="button"
                  className="stacked-toast__close"
                  aria-label="关闭通知"
                  data-testid="stacked-toast-close"
                  onClick={(event) => {
                    event.stopPropagation();
                    onDismiss(item.id);
                  }}
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 4l8 8M12 4l-8 8" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
