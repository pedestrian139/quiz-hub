import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DynamicIsland,
  MorphButton,
  StackedToast,
  type StackedToastItem,
} from '../../src/components/motion';

describe('Phase 7B Motion Primitives', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
  });

  it('MorphButton transitions cleanly across idle, loading, and success states', () => {
    root = createRoot(container);
    act(() => {
      root!.render(
        <MorphButton state="idle" idleLabel="确认入库" loadingLabel="正在入库…" successLabel="已入库" data-testid="morph-btn" />,
      );
    });

    const btn = container.querySelector('[data-testid="morph-btn"]') as HTMLButtonElement;
    expect(btn.dataset.morphState).toBe('idle');
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-busy')).toBeNull();

    act(() => {
      root!.render(
        <MorphButton state="loading" idleLabel="确认入库" loadingLabel="正在入库…" successLabel="已入库" data-testid="morph-btn" />,
      );
    });
    expect(btn.dataset.morphState).toBe('loading');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');

    act(() => {
      root!.render(
        <MorphButton state="success" idleLabel="确认入库" loadingLabel="正在入库…" successLabel="已入库" data-testid="morph-btn" />,
      );
    });
    expect(btn.dataset.morphState).toBe('success');
    expect(btn.textContent).toContain('已入库');
  });

  it('DynamicIsland renders 3-layer liquid glass, expands on click, interrupts via Escape, and fires abort', () => {
    const onPrimaryAction = vi.fn();
    const onAbort = vi.fn();
    root = createRoot(container);

    act(() => {
      root!.render(
        <DynamicIsland
          visible
          state="running"
          title="正在整理资料 · 68%"
          fileName="机器学习.pptx"
          stageLabel="AI 拆解单选、多选与解析草稿"
          progressPercent={68}
          metaLabel="已提取 16 道题"
          primaryActionLabel="查看详情"
          onPrimaryAction={onPrimaryAction}
          onAbort={onAbort}
        />,
      );
    });

    const island = container.querySelector('[data-testid="bg-import-capsule"]') as HTMLElement;
    expect(island.dataset.state).toBe('running');
    expect(island.querySelector('.p7b-lg-clip .p7b-lg-glass')).not.toBeNull();
    expect(island.classList.contains('is-expanded')).toBe(false);

    const trigger = island.querySelector('.dynamic-island__trigger') as HTMLButtonElement;
    act(() => {
      trigger.click();
    });
    expect(island.classList.contains('is-expanded')).toBe(true);
    expect(island.querySelector('.dynamic-island__pct')?.textContent).toBe('68%');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(island.classList.contains('is-expanded')).toBe(false);

    const abortBtn = container.querySelector('[data-testid="bg-capsule-abort-btn"]') as HTMLButtonElement;
    act(() => {
      abortBtn.click();
    });
    expect(onAbort).toHaveBeenCalledTimes(1);
  });

  it('StackedToast dims underlying inner text when stacked and reveals all at opacity 1 when expanded', () => {
    const onDismiss = vi.fn();
    const onClearAll = vi.fn();
    const items: StackedToastItem[] = [
      { id: 't1', tone: 'success', message: '已入库 24 题' },
      { id: 't2', tone: 'info', message: '后台解析就绪' },
      { id: 't3', tone: 'error', message: '第 2 段需要重试' },
    ];

    root = createRoot(container);
    act(() => {
      root!.render(<StackedToast toasts={items} onDismiss={onDismiss} onClearAll={onClearAll} />);
    });

    const deck = container.querySelector('[data-testid="stacked-toast-deck"]') as HTMLElement;
    const inners = Array.from(deck.querySelectorAll('.stacked-toast__inner')) as HTMLElement[];
    expect(inners).toHaveLength(3);
    expect(inners[0]!.style.opacity).toBe('1');
    expect(inners[1]!.style.opacity).toBe('0.2');
    expect(inners[2]!.style.opacity).toBe('0.06');

    const toggleBtn = container.querySelector('[data-testid="stacked-toast-toggle"]') as HTMLButtonElement;
    act(() => {
      toggleBtn.click();
    });
    expect(deck.classList.contains('is-expanded')).toBe(true);
    expect(inners[1]!.style.opacity).toBe('1');
    expect(inners[2]!.style.opacity).toBe('1');

    const closeBtn = container.querySelector('[data-testid="stacked-toast-close"]') as HTMLButtonElement;
    act(() => {
      closeBtn.click();
    });
    expect(onDismiss).toHaveBeenCalledWith('t1');

    const clearAllBtn = container.querySelector('[data-testid="stacked-toast-clear-all"]') as HTMLButtonElement;
    act(() => {
      clearAllBtn.click();
    });
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });
});
