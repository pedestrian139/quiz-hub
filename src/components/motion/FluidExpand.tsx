import { AnimatePresence, motion, useReducedMotionConfig, type HTMLMotionProps } from 'motion/react';
import { EASE_EXIT, PHASE7D_REDUCED_MS, SPRING_SMOOTH } from './motionTokens';

export function FluidExpand({ open = true, children, style, ...props }: HTMLMotionProps<'div'> & { open?: boolean }) {
  const reduced = useReducedMotionConfig();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          {...props}
          style={{ overflow: 'hidden', ...style }}
          initial={reduced ? { opacity: 0 } : { opacity: 0, height: 0, y: -4 }}
          animate={
            reduced
              ? { opacity: 1, transition: { duration: PHASE7D_REDUCED_MS / 1000 } }
              : { opacity: 1, height: 'auto', y: 0, transition: SPRING_SMOOTH }
          }
          exit={
            reduced
              ? { opacity: 0, transition: { duration: PHASE7D_REDUCED_MS / 1000 } }
              : { opacity: 0, height: 0, y: -4, transition: EASE_EXIT }
          }
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
