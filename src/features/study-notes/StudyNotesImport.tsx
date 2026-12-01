import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../components/ui/Icons';
import { StudyNotesDialog } from './StudyNotesDialog';
import {
  createStudyNoteDraft,
  parseStudyNoteSections,
  type StudyNoteDocument,
  type StudyNoteDraft,
  type StudyNotesAdapter,
  type StudyNotesBank,
} from './studyNotesAdapter';

export type StudyNotesImportTab = 'direct' | 'ai';

const tabs = ['direct', 'ai'] as const;
const initialFields = { text: '', fileTitle: '', filename: '' };

interface StudyNotesImportProps {
  adapter: StudyNotesAdapter;
  bank: StudyNotesBank;
  existing: StudyNoteDocument | null;
  initialTab: StudyNotesImportTab;
  onClose: () => void;
  onSave: (draft: StudyNoteDraft) => void;
}

export function StudyNotesImport({ adapter, bank, existing, initialTab, onClose, onSave }: StudyNotesImportProps) {
  const [tab, setTab] = useState(initialTab);
  const [fields, setFields] = useState({ direct: initialFields, ai: initialFields });
  const [aiDraft, setAiDraft] = useState<StudyNoteDraft | null>(null);
  const [operation, setOperation] = useState<'file' | 'ai' | null>(null);
  const [error, setError] = useState('');
  const [append, setAppend] = useState(false);
  const [dragging, setDragging] = useState(false);
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const tabButtons = useRef<Partial<Record<StudyNotesImportTab, HTMLButtonElement>>>({});
  const id = useId();
  const { text, filename } = fields[tab];
  const directDraft = useMemo(() => fields.direct.text.trim()
    ? createStudyNoteDraft(fields.direct.text, fields.direct.fileTitle || `${bank.name} · 知识点手册`)
    : null, [fields.direct, bank.name]);
  const draft = tab === 'direct' ? directDraft : aiDraft;
  const headings = useMemo(() => draft
    ? parseStudyNoteSections(draft.markdown).flatMap(({ heading }) => heading ? [heading] : [])
    : [], [draft]);
  const previewOnly = adapter.aiMode === 'local-preview';

  useEffect(() => () => request.current?.abort(), []);

  function stopOperation() {
    request.current?.abort();
    request.current = null;
    setOperation(null);
  }

  function switchTab(next: StudyNotesImportTab) {
    if (next === tab) return;
    stopOperation();
    setDragging(false);
    setError('');
    setTab(next);
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const next = event.key === 'Home' ? 'direct' : event.key === 'End' ? 'ai'
      : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? (tab === 'ai' ? 'direct' : 'ai') : null;
    if (!next) return;
    event.preventDefault();
    switchTab(next);
    tabButtons.current[next]?.focus();
  }

  function updateText(value: string) {
    stopOperation();
    setError('');
    if (tab === 'ai') setAiDraft(null);
    setFields((current) => ({ ...current, [tab]: { ...current[tab], text: value } }));
  }

  async function runOperation(kind: 'file' | 'ai', run: (signal: AbortSignal) => Promise<void>) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setOperation(kind);
    setError('');
    try {
      await run(controller.signal);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '暂时无法处理资料，请重试。');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setOperation(null);
      }
    }
  }

  function importFile(file?: File) {
    if (!file) return;
    void runOperation('file', async (signal) => {
      const parsed = await adapter.readFile(file);
      if (signal.aborted) return;
      setFields((current) => ({
        ...current,
        [tab]: { text: parsed.markdown, fileTitle: parsed.title, filename: file.name },
      }));
      if (tab === 'ai') setAiDraft(null);
    });
  }

  function synthesize() {
    if (operation || !text.trim()) return;
    setAiDraft(null);
    void runOperation('ai', async (signal) => {
      const generated = await adapter.synthesize(bank, text, signal);
      if (!signal.aborted) setAiDraft(generated);
    });
  }

  function save() {
    if (!draft || operation) return;
    setError('');
    try {
      onSave(append && existing
        ? { ...draft, title: existing.title, markdown: `${existing.markdown.trimEnd()}\n\n---\n\n${draft.markdown}` }
        : draft);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '暂时无法保存手册，请重试。');
    }
  }

  return (
    <StudyNotesDialog labelId={`${id}-title`} className="study-import" onClose={onClose}>
      <div className="study-import__shell">
        <header className="study-import__header">
          <div>
            <h2 id={`${id}-title`}>导入知识点手册</h2>
            <p>{bank.name}</p>
          </div>
          <button type="button" className="study-button study-button--icon" aria-label="关闭导入手册" onClick={onClose}>
            <Icon name="x" size={19} />
          </button>
        </header>
        <div className="study-import__body">
          <div className="study-import__tabs" role="tablist" aria-label="导入方式">
            {tabs.map((value) => (
              <button
                key={value}
                ref={(el) => { if (el) tabButtons.current[value] = el; }}
                type="button"
                role="tab"
                id={`${id}-${value}-tab`}
                aria-selected={tab === value}
                aria-controls={`${id}-panel`}
                tabIndex={tab === value ? 0 : -1}
                onKeyDown={onTabKey}
                onClick={() => switchTab(value)}
              >
                <Icon name={value === 'direct' ? 'fileText' : 'sparkles'} size={17} />
                <span>{value === 'direct' ? '直接导入文档 / Markdown' : 'AI 智能整理资料'}</span>
              </button>
            ))}
          </div>
          <div className="study-import__workbench">
            <div className="study-import__editor" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}-tab`}>
              {tab === 'ai' && (
                <p className="study-import__notice">
                  <Icon name="alertTriangle" size={17} />
                  <span>{previewOnly
                    ? '正式 AI 整理将消耗 API 额度。当前可生成本地预览，资料保留在此浏览器。'
                    : '确认开始后，资料将发送到你配置的 AI 服务并消耗 API 额度。'}</span>
                </p>
              )}
              <input
                type="file"
                ref={fileInput}
                data-testid="study-notes-file"
                accept=".md,.markdown,.txt,.docx"
                hidden
                onChange={(event) => {
                  importFile(event.currentTarget.files?.[0]);
                  event.currentTarget.value = '';
                }}
              />
              <button
                type="button"
                className="study-import__drop"
                data-dragging={dragging}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  importFile(event.dataTransfer.files[0]);
                }}
                onClick={() => fileInput.current?.click()}
              >
                <Icon name="upload" size={20} />
                <span><strong>选择或拖入文件</strong><small>{filename || '.md / .txt / .docx'}</small></span>
              </button>
              <label className="study-import__label">
                {tab === 'direct' ? 'Markdown 或笔记正文' : '复习资料'}
                <textarea
                  rows={6}
                  value={text}
                  placeholder={tab === 'direct' ? '粘贴手册正文，可用 #、##、### 组织目录' : '粘贴课堂笔记、摘录或考前资料'}
                  onChange={(event) => updateText(event.target.value)}
                />
              </label>
              {tab === 'ai' && (
                <div className="study-import__generate">
                  <button type="button" className="study-button study-button--accent" disabled={!text.trim() || operation !== null} onClick={synthesize}>
                    <Icon name="sparkles" size={17} />
                    {previewOnly ? '生成整理预览' : '确认生成手册'}
                  </button>
                  {operation === 'ai' && <button type="button" className="study-button" onClick={stopOperation}>取消生成</button>}
                </div>
              )}
              {operation && <p className="study-import__status" role="status">{operation === 'file' ? '正在读取文件…' : '正在整理资料…'}</p>}
              {error && <p className="study-import__error" role="alert">{error}</p>}
            </div>
            <section className="study-import__preview" data-testid="study-notes-preview" aria-label="目录预览" aria-live="polite">
              <h3>目录预览</h3>
              {draft ? (
                <>
                  <p className="study-import__preview-title">{draft.title}</p>
                  {headings.length ? (
                    <ol className="study-outline">
                      {headings.map((heading) => <li key={heading.slug} data-level={heading.level}>{heading.title}</li>)}
                    </ol>
                  ) : <p className="study-muted">正文可直接保存，添加 Markdown 标题即可生成目录。</p>}
                </>
              ) : <p className="study-muted">{tab === 'direct' ? '导入文件或粘贴内容后显示目录。' : '生成整理结果后显示目录。'}</p>}
            </section>
          </div>
        </div>
        <footer className="study-import__footer">
          {existing && (
            <label className="study-import__save-mode">
              保存方式
              <select value={append ? 'append' : 'replace'} onChange={(event) => setAppend(event.target.value === 'append')}>
                <option value="replace">替换当前手册</option>
                <option value="append">追加到当前手册</option>
              </select>
            </label>
          )}
          <button type="button" className="study-button study-button--accent" disabled={!draft || !draft.markdown.trim() || operation !== null} onClick={save}>
            <Icon name="check" size={17} />
            保存到当前题库
          </button>
        </footer>
      </div>
    </StudyNotesDialog>
  );
}
