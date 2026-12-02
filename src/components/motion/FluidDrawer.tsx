import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useAnimationControls, useIsPresent, useMotionValue, useReducedMotionConfig, useTransform } from 'motion/react';
import { EASE_EXIT, SPRING_SMOOTH, SPRING_SNAPPY } from './motionTokens';
import './motion.css';

interface FluidDrawerProps {
  open: boolean;
  label: string;
  onClose: () => void;
  children: ReactNode;
  restoreFocus?: () => boolean;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';
const DRAWER_WIDTH = 320;

export function FluidDrawer({ open, ...props }: FluidDrawerProps) {
  return createPortal(<AnimatePresence>{open && <DrawerSurface {...props} />}</AnimatePresence>, document.body);
}

function DrawerSurface({ label, onClose, children, restoreFocus }: Omit<FluidDrawerProps, 'open'>) {
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const restoreRef = useRef(restoreFocus);
  closeRef.current = onClose;
  restoreRef.current = restoreFocus;
  const present = useIsPresent();
  const reduced = useReducedMotionConfig();
  const x = useMotionValue(reduced ? 0 : DRAWER_WIDTH);
  const shade = useTransform(x, [0, DRAWER_WIDTH], [1, 0]);
  const controls = useAnimationControls();

  useEffect(() => {
    if (present) void controls.start({ x: 0, transition: reduced ? { duration: 0 } : SPRING_SMOOTH });
  }, [controls, present, reduced]);

  useEffect(() => {
    if (!present || !panel.current) return;
    const drawer = panel.current;
    const trigger = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    (drawer.querySelector<HTMLElement>('[data-sidebar-autofocus]') ?? drawer).focus({ preventScroll: true });

    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeRef.current();
      } else if (event.key === 'Tab') {
        const items = [...drawer.querySelectorAll<HTMLElement>(FOCUSABLE)]
          .filter((item) => !item.closest('[hidden], [inert]') && item.getClientRects().length > 0);
        const first = items[0] ?? drawer;
        const last = items.at(-1) ?? drawer;
        const focused = document.activeElement;
        if (!drawer.contains(focused) || focused === drawer || focused === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus({ preventScroll: true });
        }
      }
    }

    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      if (restoreRef.current?.() !== false && trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [present]);

  return (
    <div className="right-sidebar-layer" inert={!present} data-fluid-exiting={!present || undefined}>
      <motion.div className="right-sidebar-backdrop" data-testid="right-sidebar-backdrop" style={{ opacity: shade }} onClick={onClose} />
      <motion.aside
        ref={panel}
        id="mobile-right-sidebar"
        className="right-sidebar"
        data-testid="right-sidebar"
        role="dialog"
        aria-label={label}
        aria-modal="true"
        tabIndex={-1}
        style={{ x }}
        initial={{ x: reduced ? 0 : DRAWER_WIDTH }}
        animate={controls}
        exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { x: DRAWER_WIDTH, transition: EASE_EXIT }}
        drag={present && !reduced ? 'x' : false}
        dragDirectionLock
        dragConstraints={{ left: 0 }}
        dragElastic={{ left: 0.04, right: 0.25 }}
        dragMomentum={false}
        onDragEnd={(_, { offset, velocity }) => {
          if (offset.x > 80 || velocity.x > 420) onClose();
          else void controls.start({ x: 0, transition: SPRING_SNAPPY });
        }}
      >
        {children}
      </motion.aside>
    </div>
  );
}
