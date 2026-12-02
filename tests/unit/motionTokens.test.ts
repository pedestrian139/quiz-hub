import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { expect, it, vi } from 'vitest';
import { EASE_EXIT, EASE_QUESTION_SWITCH, FluidDrawer, FluidExpand, FluidModal, SPRING_SNAPPY, SPRING_SMOOTH, SPRING_TACTILE } from '../../src/components/motion';

it('uses distinct, bounded entrance, feedback and high-frequency transitions', () => {
  expect(SPRING_SMOOTH).toEqual({ type: 'spring', stiffness: 360, damping: 36, mass: 0.9, restDelta: 0.005, restSpeed: 0.01 });
  expect(SPRING_SNAPPY).toEqual({ type: 'spring', stiffness: 460, damping: 32, mass: 0.8, restDelta: 0.005, restSpeed: 0.01 });
  expect(SPRING_TACTILE).toEqual({ type: 'spring', stiffness: 580, damping: 30, mass: 0.6 });
  expect(EASE_EXIT.duration).toBe(0.16);
  expect(EASE_QUESTION_SWITCH.duration).toBe(0.12);
});

it('cleans up open surfaces, keyboard handlers and scroll state under reduced motion', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const rootNode = document.createElement('div');
  document.body.append(rootNode);
  const root = createRoot(rootNode);
  const close = vi.fn();
  const before = document.body.style.overflow;
  try {
    await act(async () => root.render(createElement(MotionConfig, { reducedMotion: 'always' },
      createElement(FluidDrawer, { open: true, onClose: close, label: '菜单', children: '抽屉' }),
      createElement(FluidModal, { open: true }, '弹窗'),
      createElement(FluidExpand, { open: true }, '解析'),
    )));
    expect(document.querySelector('[data-testid="right-sidebar"]')).toBeTruthy();
    expect(rootNode.textContent).toContain('弹窗解析');
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => root.unmount());
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="right-sidebar"]')).toBeNull();
    expect(rootNode.textContent).toBe('');
    expect(document.body.style.overflow).toBe(before);
  } finally {
    if (rootNode.childNodes.length) await act(async () => root.unmount());
    rootNode.remove();
    vi.unstubAllGlobals();
  }
});
