import { AnimatePresence, motion, type HTMLMotionProps } from 'motion/react';
import { EASE_EXIT, SPRING_SMOOTH } from './motionTokens';

export function FluidExpand({ open = true, children, ...props }: HTMLMotionProps<'div'> & { open?: boolean }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          {...props}
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0, transition: SPRING_SMOOTH }}
          exit={{ opacity: 0, y: -6, transition: EASE_EXIT }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
