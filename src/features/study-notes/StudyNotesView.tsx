import { AnimatePresence, motion } from 'motion/react';
import { SPRING_SMOOTH } from '../../components/motion';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RichContent } from '../../components/RichContent';
import { Icon } from '../../components/ui/Icons';
import { isAccountPracticeScope, type PracticeScope } from '../../core/practiceScope';
import {
  exportStudyNoteAsMarkdown,
  extractStudyNoteOutline,
  type StudyNoteDocument,
} from '../../core/studyNotesParser';
import { usePracticeScope } from '../../hooks/practiceScope';
import { requestOpenApiSettings } from '../../services';
import { queueCloudStudyNoteSave } from '../../services/cloudSync';
import { BUILTIN_GUIDE_BANK_ID } from '../../utils/quizImportTypes';
import { useStudyNotes, type StudyNoteBank } from '../../utils/useStudyNotes';
import { guidePracticeChapters, guideStudyNote } from './guideStudyNote';
import { StudyNotesDialog } from './StudyNotesDialog';
import { StudyNotesImport, type StudyNotesImportTab } from './StudyNotesImport';
import { splitStudyNoteSections, type StudyNoteSection } from './studyNotesAdapter';
import { readAccountStudyNote, writeAccountStudyNote } from './studyNotesSyncStorage';
import './studyNotes.css';

interface StudyNotesViewProps {
  bank: StudyNoteBank;
  onPracticeChapter?: (chapterId: number) => void;
  onOpenApiSettings?: () => void;
}

function readIsMobileSafe(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    try {
      const mql = window.matchMedia('(max-width: 767px)');
      if (mql && (!mql.media || mql.media.includes('max-width'))) {
        return Boolean(mql.matches);
      }
    } catch {
      // Fallback below
    }
  }
  return typeof window.innerWidth === 'number' && window.innerWidth > 0 && window.innerWidth <= 767;
}

export function StudyNotesView({
  bank,
  onPracticeChapter,
  onOpenApiSettings = requestOpenApiSettings,
}: StudyNotesViewProps) {
  const scope = usePracticeScope();
  return (
    <BankStudyNotes
      key={`${scope}:${bank.id}`}
      bank={bank}
      scope={scope}
      onPracticeChapter={onPracticeChapter}
      onOpenApiSettings={onOpenApiSettings}
    />
  );
}

function BankStudyNotes({
  bank,
  scope,
  onPracticeChapter,
  onOpenApiSettings,
}: {
  bank: StudyNoteBank;
  scope: PracticeScope;
  onPracticeChapter?: (chapterId: number) => void;
  onOpenApiSettings: () => void;
}) {
  const { document: storedNote, save } = useStudyNotes(bank, scope);
  const [importTab, setImportTab] = useState<StudyNotesImportTab | null>(null);

  const fallbackGuideNote = useMemo<StudyNoteDocument | null>(() => {
    if (storedNote || bank.id !== BUILTIN_GUIDE_BANK_ID) return null;
    return {
      bankId: bank.id,
      title: guideStudyNote.title,
      markdown: guideStudyNote.markdown,
      updatedAt: guideStudyNote.updatedAt,
      sourceType: 'legacy_builtin',
      outline: extractStudyNoteOutline(guideStudyNote.markdown),
    };
  }, [bank.id, storedNote]);

  const note = storedNote ?? fallbackGuideNote;

  return (
    <div className="study-notes">
      {note ? (
        <StudyNotesReader
          note={note}
          bankName={bank.name}
          onImport={() => setImportTab('direct')}
          onPracticeChapter={onPracticeChapter}
        />
      ) : (
        <section className="study-empty" data-testid="study-notes-empty">
          <span className="study-empty__icon" aria-hidden="true">
            <Icon name="book" size={26} />
          </span>
          <p className="study-empty__bank">{bank.name}</p>
          <h1>当前题库暂未绑定知识点手册</h1>
          <div className="study-empty__actions">
            <button
              type="button"
              className="study-button study-button--accent"
              onClick={() => setImportTab('direct')}
            >
              <Icon name="fileText" size={19} />
              <span>
                直接导入笔记
                <small>0 Token</small>
              </span>
            </button>
            <button type="button" className="study-button" onClick={() => setImportTab('ai')}>
              <Icon name="sparkles" size={19} />
              <span>
                AI 整理复习资料
                <small>正式整理消耗 API 额度</small>
              </span>
            </button>
          </div>
        </section>
      )}
      <AnimatePresence>
      {importTab && (
        <StudyNotesImport
          bank={bank}
          scope={scope}
          existing={note}
          initialTab={importTab}
          onClose={() => setImportTab(null)}
          onOpenApiSettings={onOpenApiSettings}
          onSave={(input) => {
            if (isAccountPracticeScope(scope)) {
              const previous = readAccountStudyNote(scope, bank.id);
              const saved = save(input);
              if (previous && previous.updatedAt >= saved.updatedAt) {
                writeAccountStudyNote(scope, { ...saved, updatedAt: previous.updatedAt + 1 });
              }
              queueCloudStudyNoteSave(scope, bank.id);
            } else {
              save(input);
            }
            setImportTab(null);
          }}
        />
      )}
      </AnimatePresence>
    </div>
  );
}

function filterSections(sections: StudyNoteSection[], query: string): StudyNoteSection[] {
  if (!query) return sections;
  const selected = new Set<number>();
  const parents: { index: number; level: number; matches: boolean }[] = [];
  for (const [index, { heading, body }] of sections.entries()) {
    const headingMatches = heading?.title.toLowerCase().includes(query) ?? false;
    if (heading) {
      while (parents.length && parents[parents.length - 1]!.level >= heading.level) parents.pop();
      parents.push({ index, level: heading.level, matches: headingMatches });
    }
    if (body.toLowerCase().includes(query) || parents.some(({ matches }) => matches)) {
      selected.add(index);
      parents.forEach((parent) => selected.add(parent.index));
    }
  }
  return sections.filter((_section, index) => selected.has(index));
}

function Outline({
  sections,
  current,
  onJump,
}: {
  sections: StudyNoteSection[];
  current: string;
  onJump: (slug: string) => void;
}) {
  const headings = sections.flatMap(({ heading }) => (heading ? [heading] : []));
  return headings.length ? (
    <ol className="study-outline">
      {headings.map(({ slug, level, title }) => (
        <li key={slug} data-level={level}>
          <button
            type="button"
            aria-current={current === slug ? 'location' : undefined}
            onClick={() => onJump(slug)}
          >
            {title}
          </button>
        </li>
      ))}
    </ol>
  ) : (
    <p className="study-muted">当前内容暂无可跳转的标题。</p>
  );
}

function StudyNotesReader({
  note,
  bankName,
  onImport,
  onPracticeChapter,
}: {
  note: StudyNoteDocument;
  bankName: string;
  onImport: () => void;
  onPracticeChapter?: (chapterId: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [sideOpen, setSideOpen] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(readIsMobileSafe);
  const [current, setCurrent] = useState('');
  const id = useId();
  const readerRef = useRef<HTMLElement>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const sectionsBySlug = useRef(new Map<string, HTMLElement>());

  const sections = useMemo(() => splitStudyNoteSections(note.markdown), [note.markdown]);
  const filtered = useMemo(
    () => filterSections(sections, query.trim().toLowerCase()),
    [sections, query],
  );
  const isGuide = note.bankId === BUILTIN_GUIDE_BANK_ID && note.sourceType === 'legacy_builtin';
  const hasTitle = sections.some(({ heading }) => heading?.level === 1);

  useLayoutEffect(() => {
    const masthead = document.querySelector('.site-masthead');
    const element = readerRef.current;
    const bar = toolbarRef.current;

    function measure() {
      const mastheadPos = masthead ? window.getComputedStyle(masthead).position : 'static';
      const stickyMastheadHeight =
        masthead && (mastheadPos === 'sticky' || mastheadPos === 'fixed')
          ? masthead.clientHeight
          : 0;
      element?.style.setProperty('--study-masthead-height', `${stickyMastheadHeight}px`);
      element?.style.setProperty('--study-toolbar-height', `${bar?.offsetHeight ?? 0}px`);
    }

    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer) {
      if (masthead) observer.observe(masthead);
      if (bar) observer.observe(bar);
    }

    const media = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 767px)') : null;
    const onMediaChange = () => {
      setIsMobile(readIsMobileSafe());
      setSideOpen(false);
    };
    media?.addEventListener?.('change', onMediaChange);
    measure();

    return () => {
      observer?.disconnect();
      media?.removeEventListener?.('change', onMediaChange);
    };
  }, []);

  useEffect(() => {
    let frame = 0;
    function update() {
      frame = 0;
      const mastheadEl = document.querySelector('.site-masthead');
      const mastheadBottom = mastheadEl ? Math.max(0, mastheadEl.getBoundingClientRect().bottom) : 0;
      const toolbarBottom = toolbarRef.current
        ? Math.max(0, toolbarRef.current.getBoundingClientRect().bottom)
        : 0;
      const offset = Math.max(mastheadBottom, toolbarBottom) + 32;
      const headings = filtered.flatMap(({ heading }) => (heading ? [heading] : []));
      if (
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
      ) {
        setCurrent(headings[headings.length - 1]?.slug ?? '');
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
      if (!frame && typeof window.requestAnimationFrame === 'function') {
        frame = window.requestAnimationFrame(update);
      }
    }
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(frame);
      }
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [filtered]);

  function jump(slug: string) {
    if (isMobile) setSideOpen(false);
    setCurrent(slug);
    const scrollToTarget = () => {
      const target = sectionsBySlug.current.get(slug);
      if (!target) return;
      target.focus({ preventScroll: true });
      const reduceMotion =
        typeof window.matchMedia === 'function' &&
        Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      target.scrollIntoView?.({
        behavior: reduceMotion ? 'instant' : 'smooth',
        block: 'start',
      });
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(scrollToTarget);
    } else {
      scrollToTarget();
    }
  }

  function exportMarkdown() {
    const { content, filename } = exportStudyNoteAsMarkdown(note);
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    }, 1000);
  }

  return (
    <section
      ref={readerRef}
      className="study-reader"
      data-testid="study-notes-reader"
      aria-label="知识点手册阅读器"
    >
      <header className="study-reader__toolbar" ref={toolbarRef}>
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
            <button type="button" className="study-button study-button--accent" aria-label="补充或重新导入" onClick={onImport}>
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

      <div data-fluid-layout className="study-reader__layout" data-open={!isMobile && sideOpen}>
        {!isMobile && (
          <motion.aside layout initial={false} transition={SPRING_SMOOTH}
            className="study-reader__sidebar"
            id={`${id}-outline`}
            data-testid="notes-toc"
            inert={!sideOpen}
            aria-label="手册目录"
          >
            <div className="study-reader__sidebar-content">
              <h2>手册目录</h2>
              <Outline sections={filtered} current={current} onJump={jump} />
            </div>
          </motion.aside>
        )}

        <motion.article layout initial={false} transition={SPRING_SMOOTH} className="study-reader__content" data-testid="study-notes-content">
          {!hasTitle && <h1 className="study-section__title">{note.title}</h1>}
          {filtered.length === 0 && (
            <p className="study-reader__no-results" role="status">
              没有匹配的知识点。
            </p>
          )}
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
                    <HeadingTag className="study-section__title">
                      <RichContent inline content={heading.label} />
                    </HeadingTag>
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
        </motion.article>
      </div>

      <AnimatePresence>
      {isMobile && sideOpen && (
        <StudyNotesDialog
          className="study-drawer"
          labelId={`${id}-drawer-title`}
          variant="drawer"
          onClose={() => setSideOpen(false)}
        >
          <div className="study-drawer__body" id={`${id}-outline`} data-testid="notes-toc">
            <div className="study-drawer__header">
              <h2 id={`${id}-drawer-title`}>手册目录</h2>
              <button
                type="button"
                className="study-button study-button--icon"
                aria-label="关闭目录"
                onClick={() => setSideOpen(false)}
              >
                <Icon name="x" size={19} />
              </button>
            </div>
            <Outline sections={filtered} current={current} onJump={jump} />
          </div>
        </StudyNotesDialog>
      )}
      </AnimatePresence>
    </section>
  );
}
