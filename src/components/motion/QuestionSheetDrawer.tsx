import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useReducedMotionConfig } from 'motion/react';
import { PHASE7D_DRAWER_MS, PHASE7D_REDUCED_MS } from './motionTokens';
import './phase7d.css';

export interface QuestionSheetDrawerProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  legend?: ReactNode;
  filterBar?: ReactNode;
  summaryText?: ReactNode;
  footerAction?: ReactNode;
  children: ReactNode;
}

export function QuestionSheetDrawer({
  open,
  onClose,
  title = '答题卡速跳',
  legend,
  filterBar,
  summaryText,
  footerAction,
  children,
}: QuestionSheetDrawerProps) {
  const reduced = useReducedMotionConfig();
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);

  if (open && !mounted) {
    setMounted(true);
  }

  const drawerRef = useRef<HTMLElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startY: 0,
    lastY: 0,
    lastTime: 0,
    vy: 0,
    dy: 0,
  });
  const touchPullStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setMounted(true);
      let raf1 = 0;
      let raf2 = 0;
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    setVisible(false);
    const dur = reduced ? PHASE7D_REDUCED_MS : PHASE7D_DRAWER_MS;
    const timer = window.setTimeout(() => setMounted(false), dur + 30);
    return () => window.clearTimeout(timer);
  }, [open, reduced]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onCloseRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  if (!mounted) {
    return null;
  }

  const beginDrag = (clientY: number, pointerId: number, captureEl?: HTMLElement | null) => {
    if (!open) return;
    const d = dragRef.current;
    d.active = true;
    d.pointerId = pointerId;
    d.startY = clientY;
    d.lastY = clientY;
    d.lastTime = performance.now();
    d.vy = 0;
    d.dy = 0;

    drawerRef.current?.classList.add('is-dragging');
    scrimRef.current?.classList.add('is-dragging');
    if (captureEl && typeof captureEl.setPointerCapture === 'function') {
      try {
        captureEl.setPointerCapture(pointerId);
      } catch {
        // Ignore synthetic pointer events without active capture
      }
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    beginDrag(e.clientY, e.pointerId, e.currentTarget);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || e.pointerId !== d.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - d.lastTime);
    d.vy = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY;
    d.lastTime = now;

    const rawDy = e.clientY - d.startY;
    d.dy = rawDy;

    const drawer = drawerRef.current;
    const scrim = scrimRef.current;
    if (!drawer || !scrim) return;

    if (rawDy >= 0) {
      drawer.style.transform = `translate3d(0, ${rawDy}px, 0)`;
      scrim.style.opacity = String(Math.max(0.08, 1 - rawDy / 320));
    } else {
      const abs = Math.abs(rawDy);
      const rubber = -(abs * 0.28) / (1 + abs / 130);
      drawer.style.transform = `translate3d(0, ${rubber.toFixed(2)}px, 0)`;
      scrim.style.opacity = '1';
    }
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || e.pointerId !== d.pointerId) return;
    d.active = false;

    const drawer = drawerRef.current;
    const scrim = scrimRef.current;
    drawer?.classList.remove('is-dragging');
    scrim?.classList.remove('is-dragging');

    if (typeof e.currentTarget.releasePointerCapture === 'function') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }

    const shouldDismiss = d.dy > 90 || (d.dy > 30 && d.vy > 0.42);
    if (drawer) drawer.style.transform = '';
    if (scrim) scrim.style.opacity = '';
    if (shouldDismiss) {
      onCloseRef.current();
    }
  };

  const handleScrollPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollTop > 0) return;
    if (typeof window !== 'undefined' && window.innerWidth > 640) return;
    touchPullStartRef.current = e.clientY;
  };

  const handleScrollPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (touchPullStartRef.current === null || !open) return;
    const el = scrollRef.current;
    if (!el || el.scrollTop > 0) {
      touchPullStartRef.current = null;
      return;
    }
    if (e.clientY - touchPullStartRef.current > 14 && !dragRef.current.active) {
      touchPullStartRef.current = null;
      beginDrag(e.clientY, e.pointerId, e.currentTarget);
    }
  };

  const handleScrollPointerUp = () => {
    touchPullStartRef.current = null;
  };

  return (
    <div
      className={`qsheet-root${visible ? ' is-open' : ''}`}
      data-open={open ? 'true' : 'false'}
      data-fluid-exiting={!open || undefined}
    >
      <div
        ref={scrimRef}
        className="qsheet-scrim"
        data-testid="sheet-backdrop"
        onClick={onClose}
      />

      <aside
        ref={drawerRef}
        data-testid="answer-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="答题卡"
        className="qsheet-drawer qsheet-lg-shell"
      >
        <div className="qsheet-lg-clip" aria-hidden="true">
          <div className="qsheet-lg-glass" />
        </div>

        <div className="qsheet-lg-content">
          <div
            className="qsheet-drag-zone"
            data-testid="sheet-drag-zone"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <div className="qsheet-grab-bar" aria-hidden="true" />
            <div className="qsheet-header">
              <h3 className="qsheet-title">{title}</h3>
              <button
                type="button"
                data-testid="sheet-close"
                className="qsheet-close-btn"
                aria-label="关闭答题卡"
                onClick={onClose}
              >
                <kbd className="qsheet-kbd">Esc</kbd>
                <span>关闭</span>
              </button>
            </div>
          </div>

          {legend && <div className="qsheet-legend">{legend}</div>}
          {filterBar && <div className="qsheet-filters">{filterBar}</div>}

          <div
            ref={scrollRef}
            className="qsheet-scroll"
            onPointerDown={handleScrollPointerDown}
            onPointerMove={handleScrollPointerMove}
            onPointerUp={handleScrollPointerUp}
            onPointerCancel={handleScrollPointerUp}
          >
            {children}
          </div>

          {(summaryText || footerAction) && (
            <div className="answer-sheet-card__foot">
              {summaryText && <span className="answer-sheet-card__summary">{summaryText}</span>}
              {footerAction}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
