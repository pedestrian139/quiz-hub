import { LayoutGroup, motion } from 'motion/react';
import type { ReactNode } from 'react';
import { SPRING_SNAPPY } from './motionTokens';

export function FluidSegmented({ id, children }: { id: string; children: ReactNode }) {
  return <LayoutGroup id={id}>{children}</LayoutGroup>;
}

export function FluidSegment({ layoutId, className = 'fluid-segment-pill' }: { layoutId: string; className?: string }) {
  return <motion.span layoutId={layoutId} className={className} aria-hidden="true" transition={SPRING_SNAPPY} initial={false} />;
}
