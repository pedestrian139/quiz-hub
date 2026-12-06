import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ActivityRings,
  ReasoningCollapse,
  RollingNumber,
  parseReasoningContent,
} from '../../src/components/motion';

describe('Phase 7C Motion Primitives', () => {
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

  it('extracts closed and open <think> reasoning blocks cleanly', () => {
    const open = parseReasoningContent('<think>正在拆解约束条件', true);
    expect(open.hasExplicitThink).toBe(true);
    expect(open.isThinkingTagOpen).toBe(true);
    expect(open.reasoningText).toBe('正在拆解约束条件');
    expect(open.answerText).toBe('');

    const closed = parseReasoningContent('<think>步骤1\n步骤2</think>\n\n### 【核心考点】\n正式解析', false);
    expect(closed.hasExplicitThink).toBe(true);
    expect(closed.isThinkingTagOpen).toBe(false);
    expect(closed.reasoningText).toBe('步骤1\n步骤2');
    expect(closed.answerText).toBe('### 【核心考点】\n正式解析');
  });

  it('renders RollingNumber with exact textContent, locked defaults (900ms/40ms), and smooth updates', async () => {
    root = createRoot(container);
    act(() => {
      root!.render(<RollingNumber data-testid="roll-test" value={84} suffix="%" />);
    });

    const node = container.querySelector('[data-testid="roll-test"]') as HTMLElement;
    expect(node.textContent).toBe('84%');
    expect(node.style.getPropertyValue('--rolling-duration')).toBe('900ms');
    expect(node.style.getPropertyValue('--rolling-stagger')).toBe('40ms');

    const strips = Array.from(node.querySelectorAll('.rolling-number__strip')) as HTMLElement[];
    expect(strips).toHaveLength(2);
    expect(strips[0]!.style.getPropertyValue('--digit')).toBe('8');
    expect(strips[1]!.style.getPropertyValue('--digit')).toBe('4');

    act(() => {
      root!.render(<RollingNumber data-testid="roll-test" value={96} suffix="%" />);
    });
    expect(node.textContent).toBe('96%');
    expect(strips[0]!.style.getPropertyValue('--digit')).toBe('9');
    expect(strips[1]!.style.getPropertyValue('--digit')).toBe('6');
  });

  it('renders ActivityRings with 3 concentric arcs, OKLCH gradients, and RollingNumber readouts', () => {
    root = createRoot(container);
    act(() => {
      root!.render(
        <ActivityRings
          progressPct={68}
          progressSub="136 / 200 题"
          accuracyPct={84}
          accuracySub="答对 114 / 136 题"
          masteryPct={62}
          masterySub="待攻克 19 题"
          compositePct={74}
        />,
      );
    });

    const rings = container.querySelector('[data-testid="activity-rings"]')!;
    expect(rings.querySelectorAll('.activity-rings__arc')).toHaveLength(3);
    expect(rings.querySelectorAll('linearGradient')).toHaveLength(3);
    expect(rings.querySelector('[data-testid="activity-rings-composite"]')?.textContent).toBe('74%');
  });

  it('auto-collapses ReasoningCollapse when thinking completes and handles rapid mid-flight toggles', () => {
    root = createRoot(container);
    act(() => {
      root!.render(
        <ReasoningCollapse reasoningText="思考链路正文" isThinking={true} elapsedSec={1.4}>
          <div>正式解析正文</div>
        </ReasoningCollapse>,
      );
    });

    const toggle = container.querySelector('[data-testid="reasoning-toggle"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    act(() => {
      root!.render(
        <ReasoningCollapse reasoningText="思考链路正文" isThinking={false} elapsedSec={2.3}>
          <div>正式解析正文</div>
        </ReasoningCollapse>,
      );
    });

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-testid="reasoning-done-label"]')?.textContent).toBe(
      '已完成深度思考（用时 2.3s）',
    );

    // Rapid consecutive toggles mid-flight
    act(() => {
      toggle.click();
      toggle.click();
      toggle.click();
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});
