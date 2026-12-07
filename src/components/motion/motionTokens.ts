import type { Transition } from 'motion/react';

export const SPRING_SMOOTH = { type: 'spring', stiffness: 360, damping: 36, mass: 0.9, restDelta: 0.005, restSpeed: 0.01 } satisfies Transition;
export const SPRING_SNAPPY = { type: 'spring', stiffness: 460, damping: 32, mass: 0.8, restDelta: 0.005, restSpeed: 0.01 } satisfies Transition;
export const SPRING_TACTILE = { type: 'spring', stiffness: 580, damping: 30, mass: 0.6 } satisfies Transition;
export const EASE_EXIT = { duration: 0.16, ease: [0.32, 0.72, 0, 1] } satisfies Transition;
export const EASE_QUESTION_SWITCH = { duration: 0.12, ease: [0.22, 1, 0.36, 1] } satisfies Transition;

export const PHASE7D_SWITCH_MS = 500;
export const PHASE7D_SWITCH_PX = 48;
export const PHASE7D_DRAWER_MS = 450;
export const PHASE7D_SKELETON_FADE_MS = 200;
export const PHASE7D_REDUCED_MS = 150;
