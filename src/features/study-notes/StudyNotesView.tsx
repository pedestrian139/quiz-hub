import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RichContent } from '../../components/RichContent';
import { Icon } from '../../components/ui/Icons';
import { usePracticeScope } from '../../hooks/practiceScope';
import { BUILTIN_GUIDE_BANK_ID } from '../../utils/quizImportTypes';
import { guidePracticeChapters } from './guideStudyNote';
import { StudyNotesDialog } from './StudyNotesDialog';
import { StudyNotesImport, type StudyNotesImportTab } from './StudyNotesImport';
import {
  downloadStudyNote,
  localStudyNotesAdapter,
  parseStudyNoteSections,
  type StudyNoteDocument,
  type StudyNotesAdapter,
  type StudyNotesBank,
} from './studyNotesAdapter';
import './studyNotes.css';

interface StudyNotesViewProps {
  bank: Pick<StudyNotesBank, 'id' | 'name'>;
  adapter?: StudyNotesAdapter;
  onPracticeChapter?: (chapterId: number) => void;
}

type Sections = ReturnType<typeof parseStudyNoteSections>;

export function StudyNotesView({ bank, adapter = localStudyNotesAdapter, onPracticeChapter }: StudyNotesViewProps) {
  const scope = usePracticeScope();
  return <BankStudyNotes key={JSON.stringify([scope, bank.id])} bank={{ ...bank, scope }} adapter={adapter} onPracticeChapter={onPracticeChapter} />;
}

function BankStudyNotes({ bank, adapter, onPracticeChapter }: {
  bank: StudyNotesBank;
  adapter: StudyNotesAdapter;
  onPracticeChapter?: (chapterId: number) => void;
}) {
  const [note, setNote] = useState(() => adapter.load(bank));
  const [importTab, setImportTab] = useState<StudyNotesImportTab | null>(null);
  return (
    <div className="study-notes">
      {note ? (
        <StudyNotesReader
          key={note.updatedAt}
          note={note}
          bankName={bank.name}
          onImport={() => setImportTab('direct')}
          onPracticeChapter={onPracticeChapter}
        />
      ) : (
        <section className="study-empty" data-testid="study-notes-empty">
          <span className="study-empty__icon"><Icon name="book" size={26} /></span>
          <p className="study-empty__bank">{bank.name}</p>
          <h1>当前题库暂未绑定知识点手册</h1>
          <div className="study-empty__actions">
            <button type="button" className="study-button study-button--accent" onClick={() => setImportTab('direct')}>
              <Icon name="fileText" size={19} />
              <span>直接导入笔记<small>0 Token</small></span>
            </button>
            <button type="button" className="study-button" onClick={() => setImportTab('ai')}>
              <Icon name="sparkles" size={19} />
              <span>AI 整理复习资料<small>正式整理消耗 API 额度</small></span>
            </button>
          </div>
        </section>
      )}
      {importTab && (
        <StudyNotesImport
          adapter={adapter}
          bank={bank}
          existing={note}
          initialTab={importTab}
          onClose={() => setImportTab(null)}
          onSave={(draft) => {
            setNote(adapter.save(bank, draft));
            setImportTab(null);
          }}
        />
      )}
    </div>
  );
}

function filterSections(sections: Sections, query: string): Sections {
  if (!query) return sections;
  const selected = new Set<number>();
  const parents: { index: number; level: number; matches: boolean }[] = [];
  for (const [index, { heading, body }] of sections.entries()) {
    const headingMatches = heading?.title.toLowerCase().includes(query) ?? false;
    if (heading) {
      while (parents.length && parents.at(-1)!.level >= heading.level) parents.pop();
      parents.push({ index, level: heading.level, matches: headingMatches });
    }
    if (body.toLowerCase().includes(query) || parents.some(({ matches }) => matches)) {
      selected.add(index);
      parents.forEach((parent) => selected.add(parent.index));
    }
  }
  return sections.filter((_section, index) => selected.has(index));
}

function Outline({ sections, current, onJump }: {
  sections: Sections;
  current: string;
  onJump: (slug: string) => void;
}) {
  const headings = sections.flatMap(({ heading }) => heading ? [heading] : []);
  return headings.length ? (
    <ol className="study-outline">
      {headings.map(({ slug, level, title }) => (
        <li key={slug} data-level={level}>
          <button type="button" aria-current={current === slug ? 'location' : undefined} onClick={() => onJump(slug)}>{title}</button>
        </li>
      ))}
    </ol>
  ) : <p className="study-muted">当前内容暂无可跳转的标题。</p>;
}

function StudyNotesReader({ note, bankName, onImport, onPracticeChapter }: {
  note: StudyNoteDocument;
  bankName: string;
  onImport: () => void;
  onPracticeChapter?: (chapterId: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [sideOpen, setSideOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const [current, setCurrent] = useState('');
  const id = useId();
  const reader = useRef<HTMLElement>(null);
  const toolbar = useRef<HTMLElement>(null);
  const sectionsBySlug = useRef(new Map<string, HTMLElement>());
  const sections = useMemo(() => parseStudyNoteSections(note.markdown), [note.markdown]);
  const filtered = useMemo(() => filterSections(sections, query.trim().toLowerCase()), [sections, query]);
  const isGuide = note.bankId === BUILTIN_GUIDE_BANK_ID && note.sourceType === 'legacy_builtin';
  const hasTitle = sections.some(({ heading }) => heading?.level === 1);

  useLayoutEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');
    const masthead = document.querySelector('.site-masthead');
    const element = reader.current;
    const bar = toolbar.current;
    function measure() {
      element?.style.setProperty('--study-masthead-height', `${masthead?.clientHeight ?? 0}px`);
      element?.style.setProperty('--study-toolbar-height', `${bar?.offsetHeight ?? 0}px`);
    }
    const observer = new ResizeObserver(measure);
    if (masthead) observer.observe(masthead);
    if (bar) observer.observe(bar);
    const onChange = () => {
      setIsMobile(media.matches);
      setSideOpen(false);
    };
    media.addEventListener('change', onChange);
    measure();
    return () => {
      observer.disconnect();
      media.removeEventListener('change', onChange);
    };
  }, []);

  useEffect(() => {
    let frame = 0;
    function update() {
      frame = 0;
      const offset = (toolbar.current?.getBoundingClientRect().bottom ?? 0) + 32;
      const headings = filtered.flatMap(({ heading }) => heading ? [heading] : []);
      if (window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
        setCurrent(headings.at(-1)?.slug ?? '');
        return;
      }
      let slug = headings[0]?.slug ?? '';
      for (const heading of headings) {
        const target = sectionsBySlug.current.get(heading.slug);
        if (target && target.getBoundingClientRect().top <= offset) slug = heading.slug;
      }
      setCurrent(slug);
    }
    function onScroll() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [filtered]);

  function jump(slug: string) {
    if (isMobile) setSideOpen(false);
    setCurrent(slug);
    window.requestAnimationFrame(() => {
      const target = sectionsBySlug.current.get(slug);
      if (!target) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        block: 'start',
      });
    });
  }

  function exportMarkdown() {
    const { content, filename } = downloadStudyNote(note);
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section ref={reader} className="study-reader" data-testid="study-notes-reader" aria-label="知识点手册阅读器">
      <header className="study-reader__toolbar" ref={toolbar}>
        <div className="study-reader__toolbar-main">
          <button
            type="button"
            className="study-button study-button--icon"
            aria-label={sideOpen ? '收起目录' : '展开目录'}
            aria-expanded={sideOpen}
            aria-controls={sideOpen || !isMobile ? `${id}-outline` : undefined}
            data-testid="study-notes-toc-toggle"
            onClick={() => setSideOpen(!sideOpen)}
          >
            <Icon name="panelLeft" size={20} />
          </button>
          <div className="study-reader__identity">
            <span>{bankName}</span>
            <strong>{note.title}</strong>
          </div>
          <div className="study-reader__actions">
            <button type="button" className="study-button" aria-label="补充或重新导入" onClick={onImport}>
              <Icon name="upload" size={17} />
              <span>补充 / 重新导入</span>
            </button>
            <button type="button" className="study-button" aria-label="导出 .md" onClick={exportMarkdown}>
              <Icon name="download" size={17} />
              <span>导出 .md</span>
            </button>
          </div>
        </div>
        <label className="study-reader__search">
          <Icon name="search" size={16} />
          <input
            type="search"
            data-testid="notes-search"
            aria-label="搜索知识点"
            placeholder="搜索知识点"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </header>
      <div className="study-reader__layout" data-open={!isMobile && sideOpen}>
        {!isMobile && (
          <aside className="study-reader__sidebar" id={`${id}-outline`} data-testid="notes-toc" inert={!sideOpen} aria-label="手册目录">
            <div className="study-reader__sidebar-content">
              <h2>手册目录</h2>
              <Outline sections={filtered} current={current} onJump={jump} />
            </div>
          </aside>
        )}
        <article className="study-reader__content" data-testid="study-notes-content">
          {!hasTitle && <h1 className="study-section__title">{note.title}</h1>}
          {filtered.length === 0 && <p className="study-reader__no-results" role="status">没有匹配的知识点。</p>}
          {filtered.map(({ heading, body }) => {
            const chapterId = isGuide && heading ? guidePracticeChapters.get(heading.title) : undefined;
            const HeadingTag = heading ? (`h${heading.level}` as const) : undefined;
            return (
              <section
                key={heading?.slug ?? 'preamble'}
                className="study-section"
                id={heading ? `${id}-${heading.slug}` : undefined}
                tabIndex={heading ? -1 : undefined}
                data-testid={chapterId === undefined ? undefined : `notes-chapter-${chapterId}`}
                ref={(node) => {
                  if (!heading) return;
                  if (node) sectionsBySlug.current.set(heading.slug, node);
                  else sectionsBySlug.current.delete(heading.slug);
                }}
              >
                {HeadingTag && heading && (
                  <div className="study-section__header">
                    <HeadingTag className="study-section__title"><RichContent inline content={heading.label} /></HeadingTag>
                    {chapterId !== undefined && onPracticeChapter && (
                      <button
                        type="button"
                        className="study-button study-section__practice"
                        data-testid={`btn-quiz-chapter-${chapterId}`}
                        onClick={() => onPracticeChapter(chapterId)}
                      >
                        <Icon name="pen" size={15} />
                        刷本章题
                      </button>
                    )}
                  </div>
                )}
                <RichContent content={body} />
              </section>
            );
          })}
        </article>
      </div>
      {isMobile && sideOpen && (
        <StudyNotesDialog className="study-drawer" labelId={`${id}-drawer-title`} onClose={() => setSideOpen(false)}>
          <div className="study-drawer__body" id={`${id}-outline`} data-testid="notes-toc">
            <div className="study-drawer__header">
              <h2 id={`${id}-drawer-title`}>手册目录</h2>
              <button type="button" className="study-button study-button--icon" aria-label="关闭目录" onClick={() => setSideOpen(false)}>
                <Icon name="x" size={19} />
              </button>
            </div>
            <Outline sections={filtered} current={current} onJump={jump} />
          </div>
        </StudyNotesDialog>
      )}
    </section>
  );
}
