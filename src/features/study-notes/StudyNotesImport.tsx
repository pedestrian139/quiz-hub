import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../components/ui/Icons';
import type { PracticeScope } from '../../core/practiceScope';
import {
  extractStudyNoteOutline,
  normalizeStudyNoteMarkdown,
  parseStudyNoteFile,
} from '../../core/studyNotesParser';
import {
  isApiConfigReady,
  LlmApiError,
  loadApiConfig,
  MAX_STUDY_NOTES_INPUT_LENGTH,
  requestOpenApiSettings,
  subscribeApiConfig,
  type ApiConfig,
} from '../../services';
import { synthesizeStudyNotes } from '../../services/studyNotesAiService';
import { StudyNotesDialog } from './StudyNotesDialog';
import { FluidSegment, FluidSegmented } from '../../components/motion';
import {
  buildManualStudyNoteDraft,
  mergeAppendedStudyNote,
  type StudyNoteBank,
  type StudyNoteDocument,
  type StudyNoteDraft,
  type StudyNoteInput,
} from './studyNotesAdapter';

export type StudyNotesImportTab = 'direct' | 'ai';

const TABS = ['direct', 'ai'] as const;
const INITIAL_FIELDS = { text: '', fileTitle: '', filename: '' };

interface StudyNotesImportProps {
  bank: StudyNoteBank;
  scope: PracticeScope;
  existing: StudyNoteDocument | null;
  initialTab: StudyNotesImportTab;
  onClose: () => void;
  onSave: (input: StudyNoteInput) => void;
  onOpenApiSettings?: () => void;
}

export function StudyNotesImport({
  bank,
  scope,
  existing,
  initialTab,
  onClose,
  onSave,
  onOpenApiSettings = requestOpenApiSettings,
}: StudyNotesImportProps) {
  const [tab, setTab] = useState<StudyNotesImportTab>(initialTab);
  const [fields, setFields] = useState({ direct: INITIAL_FIELDS, ai: INITIAL_FIELDS });
  const [preference, setPreference] = useState('');
  const [aiDraft, setAiDraft] = useState<StudyNoteDraft | null>(null);
  const [operation, setOperation] = useState<'file' | 'ai' | null>(null);
  const [error, setError] = useState('');
  const [missingKeyPrompt, setMissingKeyPrompt] = useState(false);
  const [append, setAppend] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [apiConfig, setApiConfig] = useState<ApiConfig>(() => loadApiConfig(scope));

  const mountedRef = useRef(true);
  const requestRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tabButtonsRef = useRef<Partial<Record<StudyNotesImportTab, HTMLButtonElement>>>({});
  const id = useId();

  useEffect(() => {
    setApiConfig(loadApiConfig(scope));
    return subscribeApiConfig((next) => {
      setApiConfig(next);
      if (isApiConfigReady(next)) {
        setMissingKeyPrompt(false);
      }
    }, scope);
  }, [scope]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
      requestRef.current = null;
    };
  }, []);

  const apiReady = isApiConfigReady(apiConfig);
  const { text, filename } = fields[tab];
  const overLengthLimit = tab === 'ai' && text.length > MAX_STUDY_NOTES_INPUT_LENGTH;

  const directDraft = useMemo(
    () => buildManualStudyNoteDraft(fields.direct.text, fields.direct.fileTitle || `${bank.name} · 知识点手册`),
    [fields.direct.fileTitle, fields.direct.text, bank.name],
  );
  const draft = tab === 'direct' ? directDraft : aiDraft;
  const headings = draft?.outline ?? [];

  function stopOperation() {
    if (requestRef.current) {
      requestRef.current.abort();
      requestRef.current = null;
    }
    setOperation(null);
  }

  function handleClose() {
    stopOperation();
    onClose();
  }

  function switchTab(next: StudyNotesImportTab) {
    if (next === tab) return;
    stopOperation();
    setDragging(false);
    setError('');
    setMissingKeyPrompt(false);
    setTab(next);
  }

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    const next =
      event.key === 'Home'
        ? 'direct'
        : event.key === 'End'
          ? 'ai'
          : event.key === 'ArrowLeft' || event.key === 'ArrowRight'
            ? tab === 'ai'
              ? 'direct'
              : 'ai'
            : null;
    if (!next) return;
    event.preventDefault();
    switchTab(next);
    tabButtonsRef.current[next]?.focus();
  }

  function updateText(value: string) {
    stopOperation();
    setError('');
    setMissingKeyPrompt(false);
    if (tab === 'ai') setAiDraft(null);
    setFields((current) => ({ ...current, [tab]: { ...current[tab], text: value } }));
  }

  async function runOperation(kind: 'file' | 'ai', run: (signal: AbortSignal) => Promise<void>) {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setOperation(kind);
    setError('');
    setMissingKeyPrompt(false);
    try {
      await run(controller.signal);
    } catch (failure) {
      if (!mountedRef.current || controller.signal.aborted || requestRef.current !== controller) {
        return;
      }
      if (failure instanceof LlmApiError && failure.code === 'NOT_CONFIGURED') {
        setMissingKeyPrompt(true);
        return;
      }
      setError(failure instanceof Error ? failure.message : '暂时无法处理资料，请重试。');
    } finally {
      if (mountedRef.current && requestRef.current === controller) {
        requestRef.current = null;
        setOperation(null);
      }
    }
  }

  function importFile(file?: File) {
    if (!file) return;
    void runOperation('file', async (signal) => {
      const parsed = await parseStudyNoteFile(file);
      if (!mountedRef.current || signal.aborted || !requestRef.current || requestRef.current.signal !== signal) {
        return;
      }
      setFields((current) => ({
        ...current,
        [tab]: { text: parsed.markdown, fileTitle: parsed.title, filename: file.name },
      }));
      if (tab === 'ai') setAiDraft(null);
    });
  }

  function synthesize() {
    if (operation || !text.trim()) return;
    if (text.length > MAX_STUDY_NOTES_INPUT_LENGTH) {
      setError(
        `复习资料超长（当前 ${text.length.toLocaleString()} 字，单次上限 ${MAX_STUDY_NOTES_INPUT_LENGTH.toLocaleString()} 字），请精简或分段后再整理。`,
      );
      return;
    }
    if (!apiReady) {
      setError('');
      setMissingKeyPrompt(true);
      return;
    }

    setAiDraft(null);
    void runOperation('ai', async (signal) => {
      const generatedMarkdown = await synthesizeStudyNotes(
        {
          bankName: bank.name,
          rawText: text,
          preference: preference.trim() || undefined,
        },
        { practiceScope: scope, signal },
      );
      if (!mountedRef.current || signal.aborted || requestRef.current?.signal !== signal) {
        return;
      }
      const markdown = normalizeStudyNoteMarkdown(generatedMarkdown);
      const outline = extractStudyNoteOutline(markdown);
      const title =
        outline.find(({ level }) => level === 1)?.title ||
        `${bank.name} · 知识点手册`;
      setAiDraft({
        title,
        markdown,
        sourceType: 'ai_synthesized',
        outline,
      });
    });
  }

  function save() {
    if (!draft || operation) return;
    setError('');
    try {
      const payload: StudyNoteInput =
        append && existing
          ? mergeAppendedStudyNote(existing, draft)
          : {
              title: draft.title,
              markdown: draft.markdown,
              sourceType: draft.sourceType,
            };
      onSave(payload);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '暂时无法保存手册，请重试。');
    }
  }

  return (
    <StudyNotesDialog labelId={`${id}-title`} className="study-import" onClose={handleClose}>
      <div className="study-import__shell">
        <header className="study-import__header">
          <div>
            <h2 id={`${id}-title`}>导入知识点手册</h2>
            <p>{bank.name}</p>
          </div>
          <button
            type="button"
            className="study-button study-button--icon"
            aria-label="关闭导入手册"
            onClick={handleClose}
          >
            <Icon name="x" size={19} />
          </button>
        </header>

        <div className="study-import__body">
          <div className="study-import__tabs" role="tablist" aria-label="导入方式">
            <FluidSegmented id="study-import-tabs">
            {TABS.map((value) => (
              <button
                key={value}
                className="fluid-segment-host"
                ref={(el) => {
                  if (el) tabButtonsRef.current[value] = el;
                }}
                type="button"
                role="tab"
                id={`${id}-${value}-tab`}
                aria-selected={tab === value}
                aria-controls={`${id}-panel`}
                tabIndex={tab === value ? 0 : -1}
                onKeyDown={onTabKey}
                onClick={() => switchTab(value)}
              >
                {tab === value && <FluidSegment layoutId="study-import-pill" />}
                <Icon name={value === 'direct' ? 'fileText' : 'sparkles'} size={17} />
                <span>{value === 'direct' ? '直接导入文档 / Markdown' : 'AI 智能整理资料'}</span>
              </button>
            ))}
            </FluidSegmented>
          </div>

          <div className="study-import__workbench">
            <div
              className="study-import__editor"
              role="tabpanel"
              id={`${id}-panel`}
              aria-labelledby={`${id}-${tab}-tab`}
            >
              {tab === 'ai' && (
                <p className="study-import__notice" data-testid="study-notes-ai-notice">
                  <Icon name="alertTriangle" size={17} />
                  <span>
                    {apiReady
                      ? `点击「确认生成手册」后将调用当前已配置的模型（${apiConfig.model}）整理资料并消耗 API 额度；切换页签或导入文档不会自动请求。`
                      : '正式 AI 整理将调用你配置的大模型 API 并消耗额度；切换页签或导入文档不会自动请求。'}
                  </span>
                </p>
              )}

              <input
                type="file"
                ref={fileInputRef}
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
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragging(false);
                  importFile(event.dataTransfer.files[0]);
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Icon name="upload" size={20} />
                <span>
                  <strong>选择或拖入文件</strong>
                  <small>{filename || '.md / .txt / .docx（本地 0 Token 解析）'}</small>
                </span>
              </button>

              {tab === 'ai' && (
                <label className="study-import__label">
                  <span>整理偏好（选填）</span>
                  <input
                    type="text"
                    data-testid="study-notes-ai-preference"
                    value={preference}
                    placeholder="例如：按高频考点与对比表格梳理，突出易错点"
                    onChange={(event) => setPreference(event.target.value)}
                  />
                </label>
              )}

              <label className="study-import__label">
                <span className="study-import__label-row">
                  <span>{tab === 'direct' ? 'Markdown 或笔记正文' : '复习资料'}</span>
                  {tab === 'ai' && (
                    <span className={`study-import__counter${overLengthLimit ? ' is-over' : ''}`}>
                      {text.length.toLocaleString()} / {MAX_STUDY_NOTES_INPUT_LENGTH.toLocaleString()}
                    </span>
                  )}
                </span>
                <textarea
                  rows={6}
                  value={text}
                  placeholder={
                    tab === 'direct'
                      ? '粘贴手册正文，可用 #、##、### 组织目录'
                      : '粘贴课堂笔记、摘录或考前资料'
                  }
                  onChange={(event) => updateText(event.target.value)}
                />
              </label>

              {tab === 'ai' && (
                <div className="study-import__generate">
                  <button
                    type="button"
                    data-testid="study-notes-ai-generate"
                    className="study-button study-button--accent"
                    disabled={!text.trim() || operation !== null}
                    onClick={synthesize}
                  >
                    <Icon name="sparkles" size={17} />
                    <span>{operation === 'ai' ? '正在整理…' : '确认生成手册'}</span>
                  </button>
                  {operation === 'ai' && (
                    <button
                      type="button"
                      data-testid="study-notes-ai-cancel"
                      className="study-button"
                      onClick={stopOperation}
                    >
                      取消生成
                    </button>
                  )}
                </div>
              )}

              {missingKeyPrompt && (
                <div className="study-import__missing-key" data-testid="study-notes-missing-key" role="alert">
                  <div className="study-import__missing-key-text">
                    <strong>尚未配置大模型 API 密钥</strong>
                    <span>完成配置后可直接继续整理，当前已输入的资料内容会完整保留。</span>
                  </div>
                  <button
                    type="button"
                    data-testid="study-notes-open-api-settings"
                    className="study-button study-button--accent"
                    onClick={onOpenApiSettings}
                  >
                    <Icon name="settings" size={16} />
                    <span>配置 API 密钥</span>
                  </button>
                </div>
              )}

              {operation && (
                <p className="study-import__status" role="status">
                  {operation === 'file' ? '正在读取并解析文档…' : '正在调用 AI 整理资料…'}
                </p>
              )}
              {error && (
                <p className="study-import__error" data-testid="study-notes-import-error" role="alert">
                  {error}
                </p>
              )}
            </div>

            <section
              className="study-import__preview"
              data-testid="study-notes-preview"
              aria-label="目录预览"
              aria-live="polite"
            >
              <h3>目录预览</h3>
              {draft ? (
                <>
                  <p className="study-import__preview-title">{draft.title}</p>
                  {headings.length ? (
                    <ol className="study-outline">
                      {headings.map((heading) => (
                        <li key={heading.slug} data-level={heading.level}>
                          {heading.title}
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="study-muted">正文可直接保存，添加 Markdown 标题即可生成目录。</p>
                  )}
                </>
              ) : (
                <p className="study-muted">
                  {tab === 'direct' ? '导入文件或粘贴内容后显示目录。' : '点击生成后在此预览章节目录。'}
                </p>
              )}
            </section>
          </div>
        </div>

        <footer className="study-import__footer">
          {existing && (
            <label className="study-import__save-mode">
              保存方式
              <select
                value={append ? 'append' : 'replace'}
                onChange={(event) => setAppend(event.target.value === 'append')}
              >
                <option value="replace">替换当前手册</option>
                <option value="append">追加到当前手册</option>
              </select>
            </label>
          )}
          <button
            type="button"
            className="study-button study-button--accent"
            disabled={!draft || !draft.markdown.trim() || operation !== null}
            onClick={save}
          >
            <Icon name="check" size={17} />
            <span>保存到当前题库</span>
          </button>
        </footer>
      </div>
    </StudyNotesDialog>
  );
}
