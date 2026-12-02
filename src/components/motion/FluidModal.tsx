import { useEffect, useRef } from 'react';
import { AnimatePresence, motion, useIsPresent, type HTMLMotionProps } from 'motion/react';
import { SPRING_SNAPPY, EASE_EXIT } from './motionTokens';
import './motion.css';

export function useModalFocus(open: boolean) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const surface = dialog.current;
    if (!open || !surface) return;
    const previous = document.activeElement;
    surface.focus({ preventScroll: true });
    function onTab(event: KeyboardEvent) {
      if (event.key !== 'Tab' || !surface) return;
      const items = Array.from(surface.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
      )).filter((item) => item.getClientRects().length > 0 && !item.closest('[inert]'));
      const current = document.activeElement;
      const limit = event.shiftKey ? items[0] : items.at(-1);
      if (!surface.contains(current) || current === surface || current === limit) {
        event.preventDefault();
        ((event.shiftKey ? items.at(-1) : items[0]) ?? surface).focus({ preventScroll: true });
      }
    }
    surface.addEventListener('keydown', onTab);
    return () => {
      surface.removeEventListener('keydown', onTab);
      const active = document.activeElement;
      if (active !== document.body && !surface.contains(active)) return;
      const restore = previous instanceof HTMLElement && previous.isConnected && !previous.closest('[inert]')
        ? previous
        : document.querySelector<HTMLElement>('[data-testid="right-sidebar-toggle"]');
      restore?.focus({ preventScroll: true });
    };
  }, [open]);
  return dialog;
}

export function FluidModal({ open, children, ...props }: HTMLMotionProps<'div'> & { open: boolean }) {
  return <AnimatePresence>{open && <ModalBackdrop {...props}>{children}</ModalBackdrop>}</AnimatePresence>;
}

function ModalBackdrop({ children, ...props }: HTMLMotionProps<'div'>) {
  const present = useIsPresent();
  return (
    <motion.div
      {...props}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={EASE_EXIT}
      inert={!present}
      data-fluid-exiting={!present || undefined}
    >
      {children}
    </motion.div>
  );
}

export function FluidModalSurface(props: HTMLMotionProps<'div'>) {
  return (
    <motion.div
      {...props}
      initial={{ opacity: 0, scale: 0.96, y: -8 }}
      animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SNAPPY }}
      exit={{ opacity: 0, scale: 0.96, y: -8, transition: EASE_EXIT }}
    />
  );
}
