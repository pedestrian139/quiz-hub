import { useLayoutEffect, useRef } from 'react';
import { animate, type AnimationPlaybackControls } from 'motion/react';
import './continuity.css';

type CapsuleBox = { x: number; y: number; width: number; height: number };

function edgeProgress(time: number) {
  const progress = Math.max(0, Math.min(1, time));
  const remaining = progress - 1;
  return 1 + 2.25 * remaining ** 3 + 1.25 * remaining ** 2;
}

const mix = (from: number, to: number, progress: number) => from + (to - from) * progress;

/** The selected tab sets the resting geometry. Animation only transforms the capsule. */
export function ElasticTabCapsule({ selected, selector }: { selected: string | boolean; selector: string }) {
  const capsule = useRef<HTMLSpanElement>(null);
  const frame = useRef<CapsuleBox>(null);
  const frameOpacity = useRef(1);
  const previous = useRef<string | boolean>(null);
  const motion = useRef<AnimationPlaybackControls>(null);

  useLayoutEffect(() => {
    const element = capsule.current;
    const group = element?.parentElement;
    if (!element || !group) return;
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    const desktop = globalThis.matchMedia?.('(min-width: 768px)');

    function measure(animateSelection: boolean) {
      const target = group!.querySelector<HTMLElement>(selector);
      motion.current?.stop();
      if (!target || !target.offsetWidth) {
        element!.hidden = true;
        frame.current = null;
        return;
      }
      const next = {
        x: target.offsetLeft, y: target.offsetTop,
        width: target.offsetWidth, height: target.offsetHeight,
      };
      const from = frame.current;
      element!.hidden = false;
      Object.assign(element!.style, {
        left: `${next.x}px`, top: `${next.y}px`,
        width: `${next.width}px`, height: `${next.height}px`,
      });

      function draw(box: CapsuleBox) {
        frame.current = box;
        element!.style.transform = `translate3d(${box.x - next.x}px, ${box.y - next.y + (box.height - next.height) / 2}px, 0) scale(${box.width / next.width}, ${box.height / next.height})`;
      }

      if (!animateSelection || !from || reduced?.matches) {
        draw(next);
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
          draw({
            x: left, y: mix(from.y, next.y, time), width: Math.max(1, right - left),
            height: mix(from.height, next.height, time) * (1 - 0.15 * Math.sin(Math.PI * time)),
          });
        },
      });
    }

    const changed = previous.current !== null && previous.current !== selected;
    previous.current = selected;
    measure(changed);
    const observe = () => measure(false);
    // The observer's initial notification is not a resize.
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
    return () => {
      motion.current?.stop();
      observer?.disconnect();
      reduced?.removeEventListener?.('change', observe);
    };
  }, [selected, selector]);

  return <span ref={capsule} className="elastic-tab-capsule" data-elastic-capsule="" aria-hidden="true" />;
}
