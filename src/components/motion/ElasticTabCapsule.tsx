import { useId, useLayoutEffect, useRef } from 'react';
import { animate, type AnimationPlaybackControls } from 'motion/react';
import { registerLiquidFilter } from './liquidGlassFilter';
import './continuity.css';

type CapsuleBox = { x: number; y: number; width: number; height: number };

function edgeProgress(time: number) {
  const progress = Math.max(0, Math.min(1, time));
  const remaining = progress - 1;
  return 1 + 2.25 * remaining ** 3 + 1.25 * remaining ** 2;
}

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;

/**
 * Shared 16px SDF liquid-glass tab capsule with elastic horizontal stretch,
 * boundary rubber-band damping (14px max / 48px auto-snapback), and zero text filtering.
 */
export function ElasticTabCapsule({ selected, selector }: { selected: string | boolean; selector: string }) {
  const capsule = useRef<HTMLSpanElement>(null);
  const frame = useRef<CapsuleBox | null>(null);
  const frameOpacity = useRef(1);
  const previous = useRef<string | boolean | null>(null);
  const motion = useRef<AnimationPlaybackControls | null>(null);
  const rawId = useId();
  const filterId = `lg-tab-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  useLayoutEffect(() => {
    const element = capsule.current;
    const group = element?.parentElement;
    if (!element || !group) return;
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    const desktop = globalThis.matchMedia?.('(min-width: 768px)');
    const liquidFilter = registerLiquidFilter(filterId);

    let restingBox: CapsuleBox | null = null;
    let activeTarget: HTMLElement | null = null;

    function getSelectableTabs() {
      return [...group!.children].filter(
        (child): child is HTMLElement => child !== element && (child as HTMLElement).offsetWidth > 0,
      );
    }

    function drawBox(next: CapsuleBox, box: CapsuleBox) {
      frame.current = box;
      element!.style.transform = `translate3d(${box.x - next.x}px, ${box.y - next.y + (box.height - next.height) / 2}px, 0) scale(${box.width / next.width}, ${box.height / next.height})`;
    }

    function animateFrom(from: CapsuleBox, next: CapsuleBox) {
      motion.current?.stop();
      if (reduced?.matches) {
        drawBox(next, next);
        return;
      }
      element!.style.opacity = '1';
      const rightward = next.x + next.width / 2 >= from.x + from.width / 2;
      motion.current = animate(0, 1, {
        duration: desktop?.matches ? 0.24 : 0.36,
        ease: 'linear',
        onUpdate: (time) => {
          const front = edgeProgress(time / 0.86);
          const rear = edgeProgress((time - 0.14) / 0.86);
          const left = mix(from.x, next.x, rightward ? rear : front);
          const right = mix(from.x + from.width, next.x + next.width, rightward ? front : rear);
          drawBox(next, {
            x: left,
            y: mix(from.y, next.y, time),
            width: Math.max(1, right - left),
            height: mix(from.height, next.height, time) * (1 - 0.15 * Math.sin(Math.PI * time)),
          });
        },
      });
    }

    function measure(animateSelection: boolean) {
      const target = group!.querySelector<HTMLElement>(selector);
      activeTarget = target;
      motion.current?.stop();
      if (!target || !target.offsetWidth) {
        element!.hidden = true;
        frame.current = null;
        restingBox = null;
        return;
      }
      const next = {
        x: target.offsetLeft,
        y: target.offsetTop,
        width: target.offsetWidth,
        height: target.offsetHeight,
      };
      restingBox = next;
      const from = frame.current;
      element!.hidden = false;
      Object.assign(element!.style, {
        left: `${next.x}px`,
        top: `${next.y}px`,
        width: `${next.width}px`,
        height: `${next.height}px`,
      });
      liquidFilter.update(next.width, next.height, next.height / 2, next.height * 0.46);

      if (!animateSelection || !from || reduced?.matches) {
        drawBox(next, next);
        if (animateSelection && from && reduced?.matches) {
          const start = Math.min(frameOpacity.current, 0.45);
          element!.style.opacity = String(start);
          motion.current = animate(start, 1, {
            duration: 0.15,
            onUpdate: (opacity) => {
              frameOpacity.current = opacity;
              element!.style.opacity = String(opacity);
            },
          });
        } else {
          frameOpacity.current = 1;
          element!.style.opacity = '1';
        }
        return;
      }

      animateFrom(from, next);
    }

    const changed = previous.current !== null && previous.current !== selected;
    previous.current = selected;
    measure(changed);

    let pendingGrab = false;
    let dragging = false;
    let grabOff = 0;
    let startClientX = 0;
    let activePointerId = -1;
    let skipNextClick = false;
    let dragX = 0;

    function finishDrag(targetTab: HTMLElement | null) {
      pendingGrab = false;
      dragging = false;
      if (targetTab && targetTab !== activeTarget) {
        targetTab.click();
        return;
      }
      if (restingBox && frame.current) {
        animateFrom(frame.current, restingBox);
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || reduced?.matches || !restingBox) return;
      const tabs = getSelectableTabs();
      if (tabs.length < 2) return;
      const cur = frame.current ?? restingBox;
      const px = event.clientX - group!.getBoundingClientRect().left;
      if (px < cur.x || px > cur.x + cur.width) return;

      // Defer pointer capture until movement exceeds drag threshold so normal fast clicks never get hijacked.
      pendingGrab = true;
      grabOff = px - cur.x;
      startClientX = event.clientX;
      activePointerId = event.pointerId;
      skipNextClick = false;
      dragX = cur.x;
    };

    const onPointerMove = (event: PointerEvent) => {
      if ((!pendingGrab && !dragging) || !restingBox) return;
      if (!dragging) {
        if (Math.abs(event.clientX - startClientX) <= 4) return;
        dragging = true;
        pendingGrab = false;
        motion.current?.stop();
        try {
          group!.setPointerCapture(activePointerId);
        } catch {
          // Ignore browsers that reject pointer capture for synthetic pointers.
        }
      }
      const tabs = getSelectableTabs();
      if (!tabs.length) return;
      const minX = tabs[0]!.offsetLeft;
      const lastTab = tabs[tabs.length - 1]!;
      const maxX = lastTab.offsetLeft;
      const px = event.clientX - group!.getBoundingClientRect().left;
      const raw = px - grabOff;
      const overflow = raw < minX ? minX - raw : raw > maxX ? raw - maxX : 0;

      if (overflow > 48) {
        skipNextClick = true;
        setTimeout(() => {
          skipNextClick = false;
        }, 0);
        try {
          group!.releasePointerCapture(event.pointerId);
        } catch {
          // Ignore release failure.
        }
        finishDrag(raw < minX ? tabs[0]! : lastTab);
        return;
      }

      const over = overflow ? 14 * Math.tanh(overflow / 45) : 0;
      const overScale = over > 0 ? 1 + 0.04 * Math.min(over / 14, 1) : 1;

      if (overflow && raw < minX) {
        dragX = minX - over;
        drawBox(restingBox, {
          x: dragX,
          y: restingBox.y,
          width: tabs[0]!.offsetWidth * overScale,
          height: restingBox.height,
        });
      } else if (overflow && raw > maxX) {
        const w = lastTab.offsetWidth * overScale;
        dragX = maxX + lastTab.offsetWidth + over - w;
        drawBox(restingBox, {
          x: dragX,
          y: restingBox.y,
          width: w,
          height: restingBox.height,
        });
      } else {
        dragX = raw;
        const clampedCenter = dragX + restingBox.width / 2;
        let width = restingBox.width;
        for (let i = 0; i < tabs.length - 1; i += 1) {
          const a = tabs[i]!;
          const b = tabs[i + 1]!;
          const ca = a.offsetLeft + a.offsetWidth / 2;
          const cb = b.offsetLeft + b.offsetWidth / 2;
          if (clampedCenter >= ca && clampedCenter <= cb && cb > ca) {
            const frac = (clampedCenter - ca) / (cb - ca);
            width = mix(a.offsetWidth, b.offsetWidth, frac);
            break;
          }
        }
        drawBox(restingBox, {
          x: dragX,
          y: restingBox.y,
          width,
          height: restingBox.height,
        });
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      pendingGrab = false;
      if (!dragging || !restingBox) return;
      const tabs = getSelectableTabs();
      skipNextClick = true;
      setTimeout(() => {
        skipNextClick = false;
      }, 0);
      try {
        group!.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore release failure.
      }
      const cur = frame.current ?? restingBox;
      const center = cur.x + cur.width / 2;
      let nearest = activeTarget;
      let bestDist = Infinity;
      for (const tab of tabs) {
        const dist = Math.abs(tab.offsetLeft + tab.offsetWidth / 2 - center);
        if (dist < bestDist) {
          bestDist = dist;
          nearest = tab;
        }
      }
      finishDrag(nearest);
    };

    const onClickCapture = (event: MouseEvent) => {
      if (skipNextClick && event.isTrusted) {
        event.preventDefault();
        event.stopPropagation();
        skipNextClick = false;
      }
    };

    const observe = () => measure(false);
    const geometry = () => [...group.children].filter((child) => child !== element).map((child) => {
      const item = child as HTMLElement;
      return [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight].join(':');
    }).join(',');
    let size = geometry();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
      const next = geometry();
      if (size !== next) {
        size = next;
        observe();
      }
    }) : undefined;
    observer?.observe(group);
    for (const child of group.children) if (child !== element) observer?.observe(child);
    reduced?.addEventListener?.('change', observe);
    group.addEventListener('pointerdown', onPointerDown);
    group.addEventListener('pointermove', onPointerMove);
    group.addEventListener('pointerup', onPointerUp);
    group.addEventListener('pointercancel', onPointerUp);
    group.addEventListener('click', onClickCapture, true);

    return () => {
      motion.current?.stop();
      observer?.disconnect();
      reduced?.removeEventListener?.('change', observe);
      group.removeEventListener('pointerdown', onPointerDown);
      group.removeEventListener('pointermove', onPointerMove);
      group.removeEventListener('pointerup', onPointerUp);
      group.removeEventListener('pointercancel', onPointerUp);
      group.removeEventListener('click', onClickCapture, true);
      liquidFilter.dispose();
    };
  }, [selected, selector, filterId]);

  return (
    <span ref={capsule} className="elastic-tab-capsule" data-elastic-capsule="" aria-hidden="true">
      <span className="elastic-tab-capsule__clip">
        <span className="elastic-tab-capsule__lens" style={{ filter: `url(#${filterId})` }}>
          <span className="elastic-tab-capsule__refract-bg" />
        </span>
        <span className="elastic-tab-capsule__tint" />
      </span>
    </span>
  );
}
