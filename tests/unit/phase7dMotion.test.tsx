import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PHASE7D_DRAWER_MS,
  PHASE7D_REDUCED_MS,
  PHASE7D_SKELETON_FADE_MS,
  PHASE7D_SWITCH_MS,
  PHASE7D_SWITCH_PX,
  QuestionSheetDrawer,
  SkeletonCrossfade,
  SkeletonShimmer,
} from '../../src/components/motion';

describe('Phase 7D Motion Primitives & Hygiene', () => {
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

  it('locks Phase 7D timing and displacement tokens', () => {
    expect(PHASE7D_SWITCH_MS).toBe(500);
    expect(PHASE7D_SWITCH_PX).toBe(48);
    expect(PHASE7D_DRAWER_MS).toBe(450);
    expect(PHASE7D_SKELETON_FADE_MS).toBe(200);
    expect(PHASE7D_REDUCED_MS).toBe(150);
  });

  it('renders 3-layer Liquid Glass QuestionSheetDrawer and handles close interactions', () => {
    const onClose = vi.fn();
    root = createRoot(container);

    act(() => {
      root!.render(
        <QuestionSheetDrawer open={false} onClose={onClose}>
          <div>empty</div>
        </QuestionSheetDrawer>,
      );
    });
    expect(container.querySelector('[data-testid="answer-sheet"]')).toBeNull();

    act(() => {
      root!.render(
        <QuestionSheetDrawer
          open={true}
          onClose={onClose}
          summaryText="已答 1 / 20 题"
        >
          <div className="answer-sheet-grid">
            <button type="button" data-testid="sheet-item-0" className="sheet-btn">
              1
            </button>
          </div>
        </QuestionSheetDrawer>,
      );
    });

    const drawer = container.querySelector('[data-testid="answer-sheet"]');
    expect(drawer).not.toBeNull();
    expect(drawer?.classList.contains('qsheet-lg-shell')).toBe(true);
    expect(drawer?.querySelector('.qsheet-lg-clip .qsheet-lg-glass')).not.toBeNull();
    expect(drawer?.querySelector('.qsheet-lg-content')).not.toBeNull();
    expect(drawer?.querySelector('[data-testid="sheet-drag-zone"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="sheet-item-0"]')).not.toBeNull();

    act(() => {
      (container.querySelector('[data-testid="sheet-close"]') as HTMLButtonElement).click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      (container.querySelector('[data-testid="sheet-backdrop"]') as HTMLElement).click();
    });
    expect(onClose).toHaveBeenCalledTimes(2);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('renders SkeletonShimmer and transitions SkeletonCrossfade smoothly', () => {
    root = createRoot(container);
    act(() => {
      root!.render(
        <SkeletonCrossfade loading={true} variant="ai-explain" label="加载解析">
          <div data-testid="real-body">正式内容</div>
        </SkeletonCrossfade>,
      );
    });

    const wrap = container.querySelector('[data-testid="skeleton-crossfade"]');
    expect(wrap?.getAttribute('data-loading')).toBe('true');
    expect(container.querySelector('[data-testid="skeleton-shimmer"]')).not.toBeNull();

    act(() => {
      root!.render(
        <SkeletonCrossfade loading={false} variant="ai-explain" label="加载解析">
          <div data-testid="real-body">正式内容</div>
        </SkeletonCrossfade>,
      );
    });

    expect(wrap?.getAttribute('data-loading')).toBe('false');
    expect(container.querySelector('[data-testid="skeleton-shimmer"]')).toBeNull();
    expect(container.querySelector('[data-testid="real-body"]')?.textContent).toBe('正式内容');

    act(() => {
      root!.render(<SkeletonShimmer variant="question" />);
    });
    expect(container.querySelectorAll('.phase7d-skel-row')).toHaveLength(4);
  });

  it('contains zero Mac command glyph across Phase 7D motion modules and CSS', () => {
    const files = [
      'src/components/motion/QuestionSheetDrawer.tsx',
      'src/components/motion/SkeletonShimmer.tsx',
      'src/components/motion/phase7d.css',
    ];
    for (const rel of files) {
      const text = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(text.includes('\u2318')).toBe(false);
    }
  });
});
