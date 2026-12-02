import { motion, useIsPresent } from 'motion/react';
import { FluidModalSurface, SPRING_SMOOTH, EASE_EXIT } from '../../components/motion';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]';

function hasHigherPriorityOverlay(): boolean {
  return Boolean(
    document.querySelector(
      '[data-testid="api-settings-modal"], [data-testid="auth-modal"], [data-testid="right-sidebar"], #spotlight-search[open]',
    ),
  );
}

export function StudyNotesDialog({
  labelId,
  className,
  variant = 'modal',
  onClose,
  children,
}: {
  labelId: string;
  className: string;
  variant?: 'modal' | 'drawer';
  onClose: () => void;
  children: ReactNode;
}) {
  const present = useIsPresent();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !present) return;

    const previousFocus = document.activeElement;
    const focusable = () =>
      Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.getClientRects().length > 0 || typeof window.matchMedia !== 'function',
      );
    const initialTarget = focusable()[0] ?? dialog;
    initialTarget.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (hasHigherPriorityOverlay()) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const boundary = event.shiftKey ? items[0] : items[items.length - 1];
      if (!dialog.contains(document.activeElement) || document.activeElement === dialog || document.activeElement === boundary) {
        event.preventDefault();
        (event.shiftKey ? items[items.length - 1] : items[0])?.focus({ preventScroll: true });
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [present]);

  const Surface = variant === "drawer" ? motion.div : FluidModalSurface;
  const content = (
    <div
      className="study-dialog-backdrop"
      inert={!present}
      data-fluid-exiting={!present || undefined}
      data-drawer={variant === 'drawer' ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
      }}
    >
      <Surface
        {...(variant === "drawer" ? { initial: { x: "-100%" }, animate: { x: 0, transition: SPRING_SMOOTH }, exit: { x: "-100%", transition: EASE_EXIT } } : {})}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelId}
        tabIndex={-1}
        className={className}
      >
        {children}
      </Surface>
    </div>
  );

  if (typeof document === 'undefined' || !document.body) {
    return content;
  }
  return createPortal(content, document.body);
}
