import { useId, useRef } from 'react';
import { Icon } from '../ui/Icons';
import { chapterSelectionLabel, invertChapters, type FilterChapter } from './workbenchFilters';
import { useWorkbenchMenu } from './useWorkbenchMenu';

export function ChapterFilter({ chapters, selection, onChange, counts, matchingCount }: {
  chapters: readonly FilterChapter[];
  selection: readonly number[];
  onChange: (chapters: number[]) => void;
  counts: ReadonlyMap<number, number>;
  matchingCount: number;
}) {
  const menu = useWorkbenchMenu();
  const panel = useRef<HTMLDivElement>(null);
  const start = useRef<number | undefined>(undefined);
  const id = useId();
  const ids = chapters.map(({ id: chapterId }) => chapterId);
  const selected = ids.filter((chapterId) => selection.includes(chapterId));
  function toggle(chapterId: number) {
    if (selected.includes(chapterId) && selected.length === 1) return;
    onChange(ids.filter((item) => item === chapterId ? !selected.includes(item) : selected.includes(item)));
  }

  return (
    <div
      className="workbench-menu"
      ref={menu.wrapper}
      data-open={menu.open}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menu.open) {
          event.preventDefault();
          event.stopPropagation();
          menu.dismiss(true);
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) menu.dismiss();
      }}
    >
      <button
        type="button"
        ref={menu.trigger}
        className="workbench-trigger"
        data-testid="chapter-filter-trigger"
        aria-expanded={menu.open}
        aria-controls={menu.open ? id : undefined}
        disabled={chapters.length === 0}
        onClick={() => menu.setOpen(!menu.open)}
      >
        <span className="workbench-trigger__text"><small>章节范围</small><span>{chapterSelectionLabel(chapters, selection)}</span></span>
        <Icon name="chevronDown" size={15} />
      </button>
      {menu.open && <>
        <div className="workbench-menu__scrim" aria-hidden="true" onClick={() => menu.dismiss(true)} />
        <div className="workbench-popover workbench-chapters" ref={panel} id={id} role="group" aria-label="章节范围" data-testid="chapter-filter-panel">
          <div
            className="workbench-chapters__handle"
            aria-hidden="true"
            onPointerDown={(event) => {
              start.current = event.clientY;
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (start.current !== undefined) panel.current?.style.setProperty('--sheet-drag', `${Math.max(0, event.clientY - start.current)}px`);
            }}
            onPointerUp={(event) => {
              if (start.current !== undefined && event.clientY - start.current >= 72) menu.dismiss(true);
              start.current = undefined;
              panel.current?.style.removeProperty('--sheet-drag');
            }}
            onPointerCancel={() => {
              start.current = undefined;
              panel.current?.style.removeProperty('--sheet-drag');
            }}
          ><span /></div>
          <div className="workbench-chapters__actions">
            <button type="button" data-testid="chapter-chip-all" aria-pressed={selected.length === ids.length} onClick={() => onChange(ids)}>全选</button>
            <button type="button" onClick={() => onChange(invertChapters(ids, selection))} disabled={selected.length === ids.length}>反选</button>
            <small>至少保留 1 章</small>
          </div>
          <div className="workbench-chapters__list">
            {chapters.map((chapter) => {
              const checked = selected.includes(chapter.id);
              return (
                <button
                  type="button"
                  key={chapter.id}
                  data-testid={`chapter-chip-${chapter.id}`}
                  aria-pressed={checked}
                  disabled={checked && selected.length === 1}
                  onClick={() => toggle(chapter.id)}
                >
                  <span className="workbench-chapters__check">{checked && <Icon name="check" size={14} />}</span>
                  <span>{chapter.title}</span>
                  <small>{counts.get(chapter.id) ?? 0} 题</small>
                </button>
              );
            })}
          </div>
          <div className="workbench-chapters__footer">
            <button type="button" className="btn btn--primary" onClick={() => menu.dismiss(true)}>完成 · 匹配 {matchingCount} 题</button>
          </div>
        </div>
      </>}
    </div>
  );
}
