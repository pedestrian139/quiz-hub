import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import './phase7c.css';

export interface ParsedReasoningContent {
  reasoningText: string;
  answerText: string;
  isThinkingTagOpen: boolean;
  hasExplicitThink: boolean;
}

/**
 * Extract `<think>...</think>` reasoning blocks (including unclosed streaming tags)
 * while stripping think markup from the formal answer content.
 */
export function parseReasoningContent(raw: string, isStreaming: boolean): ParsedReasoningContent {
  if (!raw) {
    return {
      reasoningText: '',
      answerText: '',
      isThinkingTagOpen: false,
      hasExplicitThink: false,
    };
  }

  const closedBlocks: string[] = [];
  let answerText = raw.replace(/<think(?:\s+[^>]*)?>([\s\S]*?)<\/think\s*>/gi, (_match, body: string) => {
    const trimmed = body.trim();
    if (trimmed) closedBlocks.push(trimmed);
    return '';
  });

  const openTagMatch = answerText.match(/<think(?:\s+[^>]*)?>([\s\S]*)$/i);
  let isThinkingTagOpen = false;
  if (openTagMatch) {
    isThinkingTagOpen = isStreaming;
    const openBody = (openTagMatch[1] ?? '').trim();
    if (openBody) closedBlocks.push(openBody);
    answerText = answerText.slice(0, openTagMatch.index).trim();
  } else {
    answerText = answerText.replace(/<\/?think(?:\s+[^>]*)?>/gi, '').trim();
  }

  const reasoningText = closedBlocks.join('\n\n').trim();
  const hasExplicitThink = closedBlocks.length > 0 || /<think(?:\s+[^>]*)?>/i.test(raw);

  return {
    reasoningText,
    answerText,
    isThinkingTagOpen,
    hasExplicitThink,
  };
}

export interface ReasoningCollapseProps {
  reasoningText: string;
  isThinking: boolean;
  elapsedSec: number;
  defaultExpanded?: boolean;
  children?: ReactNode;
}

function prefersReducedMotion(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isDesktopViewport(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(min-width: 768px)').matches;
}

/**
 * Seamless AI reasoning trace accordion with interruptible spring height clip,
 * fixed intrinsic inner height (zero text squish), and 30%/50% anti-ghosting opacity windows.
 */
export function ReasoningCollapse({
  reasoningText,
  isThinking,
  elapsedSec,
  defaultExpanded = true,
  children,
}: ReasoningCollapseProps) {
  const clipId = useId();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const clipRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const springRef = useRef<{ pos: number; vel: number; rafId: number }>({
    pos: defaultExpanded ? 1 : 0,
    vel: 0,
    rafId: 0,
  });
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const userToggledDuringThinkRef = useRef(false);
  const prevThinkingRef = useRef(isThinking);

  const applyVisuals = useCallback((progress: number, isOpening: boolean) => {
    const clip = clipRef.current;
    const inner = innerRef.current;
    if (!clip || !inner) return;

    const clamped = Math.max(0, Math.min(1.04, progress));
    const openRatio = Math.max(0, Math.min(1, clamped));
    const targetH = inner.scrollHeight;
    clip.style.height = `${Math.max(0, targetH * clamped)}px`;

    // Outgoing state fades out within 0-30%, incoming fades in past 50%
    if (isOpening) {
      const innerOpacity = openRatio < 0.5 ? 0 : (openRatio - 0.5) / 0.5;
      inner.style.opacity = String(innerOpacity);
      inner.style.transform = `translate3d(0, ${(1 - innerOpacity) * 5}px, 0)`;
    } else {
      const innerOpacity = openRatio <= 0.7 ? 0 : (openRatio - 0.7) / 0.3;
      inner.style.opacity = String(innerOpacity);
      inner.style.transform = `translate3d(0, ${(1 - innerOpacity) * -4}px, 0)`;
    }
  }, []);

  // Re-sync height while streaming new reasoning chunks when expanded
  useEffect(() => {
    if (expandedRef.current && springRef.current.pos >= 0.99) {
      applyVisuals(1, true);
    }
  }, [reasoningText, applyVisuals]);

  // Auto-expand when thinking starts; auto-collapse seamlessly once thinking finishes
  useEffect(() => {
    const wasThinking = prevThinkingRef.current;
    prevThinkingRef.current = isThinking;

    if (!wasThinking && isThinking) {
      userToggledDuringThinkRef.current = false;
      setExpanded(true);
    } else if (wasThinking && !isThinking && !userToggledDuringThinkRef.current) {
      setExpanded(false);
    }
  }, [isThinking]);

  // Interruptible rAF spring for open/collapse
  useEffect(() => {
    cancelAnimationFrame(springRef.current.rafId);

    const target = expanded ? 1 : 0;
    if (prefersReducedMotion()) {
      springRef.current.pos = target;
      springRef.current.vel = 0;
      applyVisuals(target, expanded);
      return;
    }

    const speedMult = isDesktopViewport() ? 1.5 : 1.0;
    const stiffness = 230;
    const damping = 25;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const rawDt = Math.min(0.032, (now - lastTime) / 1000);
      lastTime = now;
      const dt = rawDt * speedMult;

      const st = springRef.current;
      const force = (target - st.pos) * stiffness;
      const drag = st.vel * damping;
      st.vel += (force - drag) * dt;
      st.pos += st.vel * dt;

      if (Math.abs(target - st.pos) < 0.002 && Math.abs(st.vel) < 0.01) {
        st.pos = target;
        st.vel = 0;
        applyVisuals(target, expanded);
        return;
      }

      applyVisuals(st.pos, expanded);
      st.rafId = requestAnimationFrame(tick);
    };

    springRef.current.rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(springRef.current.rafId);
  }, [expanded, applyVisuals]);

  const handleToggle = () => {
    if (isThinking) {
      userToggledDuringThinkRef.current = true;
    }
    setExpanded((prev) => !prev);
  };

  const formattedElapsed = `${elapsedSec.toFixed(1)}s`;
  const doneLabel = elapsedSec > 0 ? `已完成深度思考（用时 ${formattedElapsed}）` : '已完成深度思考';

  return (
    <div className="reasoning-collapse" data-testid="reasoning-collapse">
      <div className="reasoning-collapse__panel">
        <button
          type="button"
          data-testid="reasoning-toggle"
          className="reasoning-collapse__header"
          aria-expanded={expanded}
          aria-controls={clipId}
          onClick={handleToggle}
        >
          <span className="reasoning-collapse__status-stack">
            <span
              className="reasoning-collapse__status-row"
              style={{ opacity: isThinking ? 1 : 0, pointerEvents: isThinking ? 'auto' : 'none' }}
            >
              <span className="reasoning-collapse__dot reasoning-collapse__dot--breathing" aria-hidden="true" />
              <span className="reasoning-collapse__shimmer">AI 正在推导</span>
              <span data-testid="reasoning-live-timer" className="reasoning-collapse__timer">
                · {formattedElapsed}
              </span>
            </span>

            <span
              className="reasoning-collapse__status-row"
              style={{ opacity: isThinking ? 0 : 1, pointerEvents: isThinking ? 'none' : 'auto' }}
            >
              <span className="reasoning-collapse__dot reasoning-collapse__dot--done" aria-hidden="true" />
              <span data-testid="reasoning-done-label">{doneLabel}</span>
            </span>
          </span>

          <svg
            className="reasoning-collapse__chevron"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        <div ref={clipRef} id={clipId} className="reasoning-collapse__clip" style={{ height: defaultExpanded ? 'auto' : '0px' }}>
          <div ref={innerRef} className="reasoning-collapse__inner">
            <div data-testid="reasoning-trace" className="reasoning-collapse__trace">
              {reasoningText}
            </div>
          </div>
        </div>
      </div>

      {children && (
        <div className={`reasoning-collapse__answer${isThinking ? ' is-thinking' : ''}`}>
          {children}
        </div>
      )}
    </div>
  );
}
