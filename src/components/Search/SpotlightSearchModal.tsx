import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createQuestionSearchIndex, type HighlightRange } from '../../core/fuzzySearch';
import { TYPE_NAME } from '../../data/catalog';
import type { ChapterMeta, Question } from '../../types/quiz';
import { Icon } from '../ui/Icons';
import { useIsPresent, useReducedMotion } from 'motion/react';
import { FluidModalSurface } from '../motion';
import '../motion/phase7b.css';
import './SpotlightSearchModal.css';

interface SpotlightSearchModalProps {
  questions: readonly Question[];
  chapterById: ReadonlyMap<number, ChapterMeta>;
  bankName: string;
  onClose: () => void;
  onStart: (ids: string[]) => void;
}

function HighlightedStem({ stem, ranges }: { stem: string; ranges: readonly HighlightRange[] }) {
  return <>
    {ranges.map(({ start, end }, index) => (
      <Fragment key={start}>
        {stem.slice(ranges[index - 1]?.end ?? 0, start)}
        <mark>{stem.slice(start, end)}</mark>
      </Fragment>
    ))}
    {stem.slice(ranges.at(-1)?.end ?? 0)}
  </>;
}

export function SpotlightSearchModal({ questions, chapterById, bankName, onClose, onStart }: SpotlightSearchModalProps) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const prevHeightRef = useRef<number | null>(null);
  const prevRectsRef = useRef<Map<string, number>>(new Map());

  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const index = useMemo(() => createQuestionSearchIndex(questions, { chapters: chapterById }), [questions, chapterById]);
  const results = useMemo(() => index.search(query), [index, query]);
  const availableIds = useMemo(() => new Set(questions.map(({ id }) => id)), [questions]);
  const selected = [...checked].filter((id) => availableIds.has(id));
  const allResultsSelected = results.length > 0 && results.every(({ question }) => checked.has(question.id));
  const hasQuery = query.trim().length > 0;

  const quickChips = useMemo(() => {
    const chapterChips = Array.from(chapterById.values())
      .map((item) => item.short.trim())
      .filter((label) => label.length > 0 && label.length <= 12)
      .slice(0, 3);
    return chapterChips.length > 0 ? [...chapterChips, '关键'] : ['单选', '多选', '判断'];
  }, [chapterById]);

  useEffect(() => {
    const dialog = dialogRef.current!;
    const previouslyFocused = document.activeElement;
    dialog.showModal();
    inputRef.current?.focus();
    return () => {
      dialog.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  }, []);

  // Pattern 7.1: Smooth auto-height container transition on query/result changes
  useLayoutEffect(() => {
    const sizer = sizerRef.current;
    const body = bodyRef.current;
    if (!sizer || !body) return;
    const targetHeight = body.scrollHeight;
    if (targetHeight <= 0) return;

    const prevHeight = prevHeightRef.current;
    prevHeightRef.current = targetHeight;

    if (reducedMotion || prevHeight === null || Math.abs(prevHeight - targetHeight) < 1) {
      sizer.style.height = `${targetHeight}px`;
      return;
    }

    sizer.style.height = `${prevHeight}px`;
    void sizer.offsetHeight;
    const rafId = requestAnimationFrame(() => {
      sizer.style.height = `${targetHeight}px`;
    });
    return () => cancelAnimationFrame(rafId);
  }, [query, results.length, reducedMotion]);

  // Pattern 1.4: FLIP reorder on matching result rows
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      prevRectsRef.current = new Map();
      return;
    }

    const items = Array.from(list.querySelectorAll<HTMLElement>('[data-flip-id]'));
    const nextRects = new Map<string, number>();

    for (const item of items) {
      const id = item.dataset.flipId;
      if (!id) continue;
      const top = item.getBoundingClientRect().top;
      if (top > 0 || item.getBoundingClientRect().height > 0) {
        nextRects.set(id, top);
      }
    }

    if (!reducedMotion && prevRectsRef.current.size > 0) {
      const moved: { item: HTMLElement; dy: number }[] = [];
      for (const item of items) {
        const id = item.dataset.flipId;
        if (!id) continue;
        const prevTop = prevRectsRef.current.get(id);
        const nextTop = nextRects.get(id);
        if (prevTop !== undefined && nextTop !== undefined) {
          const dy = prevTop - nextTop;
          if (Math.abs(dy) > 1) {
            moved.push({ item, dy });
          }
        }
      }

      if (moved.length > 0) {
        for (const { item, dy } of moved) {
          item.style.transition = 'none';
          item.style.transform = `translate3d(0, ${dy}px, 0)`;
        }
        void list.offsetHeight;
        requestAnimationFrame(() => {
          for (const { item } of moved) {
            item.style.transition = 'transform 595ms cubic-bezier(0.22, 1, 0.36, 1), background-color 140ms ease-out';
            item.style.transform = 'translate3d(0, 0, 0)';
          }
        });
      }
    }

    prevRectsRef.current = nextRects;
  }, [results, reducedMotion]);

  function toggleQuestion(id: string) {
    setChecked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <dialog
      ref={dialogRef}
      id="spotlight-search"
      className="spotlight"
      inert={!present}
      data-fluid-exiting={!present || undefined}
      role="dialog"
      aria-labelledby="spotlight-title"
      aria-modal="true"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <FluidModalSurface
        className="spotlight__panel p7b-lg-shell"
        transition={reducedMotion ? { duration: 0.15 } : { duration: 0.7, ease: [0.22, 1.08, 0.36, 1] }}
      >
        <div className="p7b-lg-clip" aria-hidden="true">
          <div className="p7b-lg-glass" />
        </div>
        <div className="p7b-lg-content spotlight__inner">
          <h2 id="spotlight-title" className="spotlight__visually-hidden">搜索题目</h2>

          <div className="spotlight__search">
            <span className="spotlight__search-icon" aria-hidden="true">
              <Icon name="search" size={20} />
            </span>
            <input
              ref={inputRef}
              type="search"
              aria-label="搜索当前题库"
              placeholder="搜索题目、知识点或选项…"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {hasQuery && (
              <button
                type="button"
                className="spotlight__clear"
                aria-label="清空搜索"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
              >
                <Icon name="x" size={14} />
              </button>
            )}
            <span className="spotlight__bank-pill spotlight__bank-pill--desktop tnum" title={bankName}>
              <span className="spotlight__bank-dot" aria-hidden="true" />
              <span className="spotlight__bank-name">{bankName}</span>
              <span>· {questions.length} 题</span>
            </span>
            <button type="button" className="spotlight__close" aria-label="关闭搜题" onClick={onClose}>
              <Icon name="x" size={17} />
            </button>
          </div>

          <div className="spotlight__divider" aria-hidden="true" />

          {(hasQuery || selected.length > 0) && (
            <div className="spotlight__toolbar">
              <div className="spotlight__summary tnum">
                {hasQuery && <span role="status" data-testid="spotlight-results-count">匹配 {results.length} 题</span>}
              </div>
              {(results.length > 0 || selected.length > 0) && (
                <div className="spotlight__selection">
                  {results.length > 0 && (
                    <button
                      type="button"
                      disabled={allResultsSelected}
                      onClick={() => setChecked((current) => new Set([...current, ...results.map(({ question }) => question.id)]))}
                    >
                      全选当前结果
                    </button>
                  )}
                  <button type="button" disabled={!selected.length} onClick={() => setChecked(new Set())}>清空已选</button>
                </div>
              )}
            </div>
          )}

          <div ref={sizerRef} className="spotlight__body-sizer">
            <div ref={bodyRef} className="spotlight__body-content">
              {results.length > 0 ? (
                <ul ref={listRef} className="spotlight__results" aria-label="匹配题目">
                  {results.map(({ question, matchedFields, stemHighlights }) => {
                    const { id, stem, type, chapter } = question;
                    const hideFieldText = !matchedFields.includes('stem');
                    return (
                      <li
                        key={id}
                        data-flip-id={id}
                        className="spotlight__result"
                        data-testid={`spotlight-result-${id}`}
                      >
                        <label className="spotlight__question">
                          <input type="checkbox" checked={checked.has(id)} onChange={() => toggleQuestion(id)} />
                          <span className="spotlight__question-copy">
                            <span className="spotlight__meta tnum">
                              <span className="spotlight__tag">{TYPE_NAME[type]}</span>
                              <span>{chapterById.get(chapter)?.short || `第 ${chapter} 章`}</span>
                              {hideFieldText && matchedFields.includes('options') && <span className="spotlight__tag">命中选项</span>}
                              {hideFieldText && matchedFields.includes('explanation') && <span className="spotlight__tag">命中解析</span>}
                            </span>
                            <span className="spotlight__stem"><HighlightedStem stem={stem} ranges={stemHighlights} /></span>
                          </span>
                        </label>
                        <button type="button" className="spotlight__practice" onClick={() => onStart([id])}>刷这题</button>
                      </li>
                    );
                  })}
                </ul>
              ) : hasQuery ? (
                <p className="spotlight__empty">没有找到匹配的题目</p>
              ) : (
                <div className="spotlight__empty-box">
                  <div className="spotlight__chips-label">快捷检索建议</div>
                  <div className="spotlight__chips">
                    {quickChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        className="spotlight__chip"
                        onClick={() => {
                          setQuery(chip);
                          inputRef.current?.focus();
                        }}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <p className="spotlight__empty spotlight__empty--hint">支持多词乱序、跳字和错别字检索</p>
                </div>
              )}
            </div>
          </div>

          <div className="spotlight__footer">
            <span className="spotlight__bank-pill spotlight__bank-pill--mobile tnum" title={bankName}>
              <span className="spotlight__bank-dot" aria-hidden="true" />
              <span className="spotlight__bank-name">{bankName}</span>
              <span>· {questions.length} 题</span>
            </span>
            {selected.length > 0 && (
              <button type="button" className="spotlight__start-btn tnum" data-testid="spotlight-start" onClick={() => onStart(selected)}>
                <Icon name="arrowRight" size={17} />开始专项刷题（已选 {selected.length} 题）
              </button>
            )}
          </div>
        </div>
      </FluidModalSurface>
    </dialog>
  );
}
