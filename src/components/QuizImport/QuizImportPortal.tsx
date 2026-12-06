import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { usePracticeScope } from '../../hooks/practiceScope';
import { buildQuestionContentToken } from '../../core/bankDedup';
import { computeHomeStats } from '../../core/quizEngine';
import { materialTaskPersistence } from '../../features/material-import/storage/taskPersistence';
import { safeConfirm } from '../../pages/quizTypes';
import type { QuestionType } from '../../types/quiz';
import { computeV1BankCounts } from '../../utils/bankCatalog';
import {
  useOptionalBankLibraryContext,
  type ImportModalTab,
} from '../../utils/BankLibraryContext';
import { exportBankSharePackage } from '../../utils/bankDb';
import {
  appendDraftsToBank,
  downloadExcelTemplate,
  downloadTxtTemplate,
} from '../../utils/importers';
import { type BankRecord } from '../../utils/quizImportTypes';
import { useBankLibrary, type BankLibraryApi } from '../../utils/useBankLibrary';
import { CustomBankPractice } from './CustomBankPractice';
import { classifyImportIntent, UNIFIED_IMPORT_ACCEPT } from './importRouting';
import { ImportWorkbench } from './ImportWorkbench';
import { FluidModal, FluidModalSurface, useModalFocus } from '../motion';
import { ElasticTabCapsule } from '../motion/ElasticTabCapsule';
import { switchTabPanel } from '../motion/tabPanelTransition';
import { Icon } from '../ui/Icons';
import './QuizImport.css';

type PortalTab = 'import' | 'banks';
type ImportStage = 'hub' | 'structured' | 'ai_material';
const MaterialImportPanel = lazy(() => import('./MaterialImportPanel').then((module) => ({ default: module.MaterialImportPanel })));

interface MaterialPortalProps {
  materialRequest?: number;
  apiReady?: boolean;
  onMaterialEnter?: () => void;
  onMaterialAbort?: (taskId: string) => void;
  onMaterialImported?: (name: string) => void;
}

function downloadShareJson(bank: BankRecord): void {
  const payload = exportBankSharePackage(bank);
  const safeBase =
    bank.name
      .trim()
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 48) || bank.id;
  const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeBase}.quizhub.json`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface QuizImportPortalInnerProps extends MaterialPortalProps {
  library: BankLibraryApi;
  open: boolean;
  setOpen: (open: boolean) => void;
  initialTab: ImportModalTab;
  onOpenDefault?: () => void;
  hideLauncher?: boolean;
}

function QuizImportPortalInner({
  library,
  open,
  setOpen,
  initialTab,
  onOpenDefault,
  hideLauncher = false,
  materialRequest,
  apiReady = false,
  onMaterialEnter,
  onMaterialAbort,
  onMaterialImported,
}: QuizImportPortalInnerProps) {
  const scope = usePracticeScope();
  const dialogRef = useModalFocus(open);
  const [tab, setTab] = useState<PortalTab>(() => (initialTab === 'import' ? 'import' : 'banks'));
  const [practiceBankId, setPracticeBankId] = useState<string | null>(null);
  const [importStage, setImportStage] = useState<ImportStage>('hub');
  const [hubInputMode, setHubInputMode] = useState<'file' | 'paste'>('file');
  const [hubPasteText, setHubPasteText] = useState('');
  const [hubDragging, setHubDragging] = useState(false);
  const [hubPasteDragging, setHubPasteDragging] = useState(false);
  const [routedFiles, setRoutedFiles] = useState<File[]>([]);
  const [routedPaste, setRoutedPaste] = useState<{ text: string; autoParse: boolean } | null>(null);
  const [routeRunKey, setRouteRunKey] = useState(0);
  const unifiedFileInputRef = useRef<HTMLInputElement | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(
    null,
  );

  const [showNewForm, setShowNewForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [starterStem, setStarterStem] = useState('');
  const [starterType, setStarterType] = useState<QuestionType>('tf');
  const [starterAnswer, setStarterAnswer] = useState('正确');

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const notify = (msg: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ msg, tone });
  };

  const resetToUnifiedHub = () => {
    setImportStage('hub');
    setHubInputMode('file');
    setHubPasteText('');
    setHubDragging(false);
    setHubPasteDragging(false);
    setRoutedFiles([]);
    setRoutedPaste(null);
  };

  useEffect(() => {
    if (!open) {
      setPracticeBankId(null);
      resetToUnifiedHub();
      return;
    }

    if (materialRequest) {
      setTab('import');
      setPracticeBankId(null);
      onMaterialEnter?.();
      setImportStage('ai_material');
      return;
    }

    if (initialTab === 'banks') {
      setTab('banks');
      setPracticeBankId(null);
      return;
    }

    if (initialTab === 'practice') {
      const firstCustom =
        library.activeBank && !library.activeBank.builtin
          ? library.activeBank
          : (library.banks.find((b) => !b.builtin) ?? null);
      setTab('banks');
      setPracticeBankId(firstCustom?.id ?? null);
      return;
    }

    setTab('import');
    setPracticeBankId(null);
    let cancelled = false;
    void materialTaskPersistence
      .load(scope)
      .then((task) => {
        if (!cancelled && task) {
          onMaterialEnter?.();
          setImportStage('ai_material');
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // Intentionally keyed to modal open / requested tab / scope rather than library array mutations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab, materialRequest, scope]);

  useEffect(() => {
    if (!open) return;
    const closeAfterFocusLoss = (event: KeyboardEvent) => {
      // Replacing the start button with progress can leave focus on the document body.
      if (event.key === 'Escape' && !event.defaultPrevented && document.activeElement === document.body) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', closeAfterFocusLoss);
    return () => window.removeEventListener('keydown', closeAfterFocusLoss);
  }, [open, setOpen]);

  useEffect(() => {
    if (library.migratedFromV1) {
      setToast({
        msg: '已自动同步并升级历史本地刷题进度',
        tone: 'success',
      });
    }
  }, [library.migratedFromV1]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const customBanks = library.banks.filter((b) => !b.builtin);
  const detailPracticeBank = practiceBankId
    ? (library.banks.find((b) => b.id === practiceBankId) ?? null)
    : null;

  const routeFiles = (selected: readonly File[]) => {
    if (selected.length === 0) return;
    const files = Array.from(selected);
    const decision = classifyImportIntent({ files });
    setRouteRunKey((prev) => prev + 1);
    setRoutedFiles(files);
    setRoutedPaste(null);
    if (decision.route === 'structured') {
      setImportStage('structured');
    } else {
      onMaterialEnter?.();
      setImportStage('ai_material');
    }
  };

  const routePastedContent = (rawText: string) => {
    const decision = classifyImportIntent({ text: rawText });
    setRouteRunKey((prev) => prev + 1);
    if (decision.route === 'structured') {
      setRoutedFiles([]);
      setRoutedPaste({ text: rawText, autoParse: true });
      setImportStage('structured');
      return;
    }
    const virtualFile = new File([rawText], '粘贴复习资料.txt', {
      type: 'text/plain;charset=utf-8',
    });
    onMaterialEnter?.();
    setRoutedFiles([virtualFile]);
    setRoutedPaste(null);
    setImportStage('ai_material');
  };

  const routeDirectStructuredPaste = (rawText: string) => {
    setRouteRunKey((prev) => prev + 1);
    setRoutedFiles([]);
    setRoutedPaste({ text: rawText, autoParse: true });
    setImportStage('structured');
  };

  const handleCreateEmptyOrStarter = async () => {
    const trimmedName = newName.trim();
    if (!trimmedName) {
      notify('请输入新题库名称', 'error');
      return;
    }

    const questions = starterStem.trim()
      ? [
          {
            id: `man-c1-${starterType}-001`,
            type: starterType,
            chapter: 1,
            stem: starterStem.trim(),
            ...(starterType === 'choice' || starterType === 'multi'
              ? { options: ['选项 A', '选项 B', '选项 C', '选项 D'] }
              : {}),
            answer:
              starterType === 'tf'
                ? starterAnswer !== '错误'
                : starterType === 'choice'
                  ? 0
                  : starterType === 'multi'
                    ? [0, 1]
                    : starterAnswer.trim() || '参考答案',
            explain: '',
            source: {
              origin: 'comprehensive_bank' as const,
              file: trimmedName,
              ref: '手动录入 #1',
            },
          },
        ]
      : [];

    const created = await library.importNewBank(
      {
        name: trimmedName,
        description: newDesc.trim() || undefined,
        sourceFormat: 'manual',
        chapters: [{ id: 1, short: '默认章节', title: '第 1 章 默认章节' }],
        questions,
      },
      true,
    );

    setNewName('');
    setNewDesc('');
    setStarterStem('');
    setShowNewForm(false);
    notify(`已新建题库《${created.name}》`, 'success');
  };

  return (
    <>
      {!hideLauncher && <div className="qi-bar" role="region" aria-label="多题库离线导入扩展栏">
        <div className="qi-bar__inner">
          <div className="qi-bar__info">
            <span className="qi-bar__badge">AI 洗题 &amp; 多题库中心</span>
            <span>
              已保存 {library.banks.length} 个题库
              {customBanks.length > 0 ? `（含 ${customBanks.length} 个自定义题库）` : ''}
            </span>
          </div>

          <div className="qi-bar__actions">
            <button
              type="button"
              data-testid="btn-open-quiz-import"
              className="qi-trigger-btn"
              onClick={() => {
                if (onOpenDefault) {
                  onOpenDefault();
                } else {
                  setTab('import');
                  setOpen(true);
                }
              }}
            >
              AI 洗题导入 / 题库管理
            </button>
          </div>
        </div>
      </div>}

        <FluidModal open={open}
          className="qi-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <FluidModalSurface
            ref={dialogRef}
            tabIndex={-1}
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.stopPropagation(); setOpen(false); }
            }}
            data-testid="quiz-import-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="多题库管理与 AI 智能洗题导入"
            className="qi-modal"
          >
            <div className="qi-modal__header">
              <div className="qi-modal__title-wrap">
                <h2 className="qi-modal__title">QuizHub 智能洗题与多题库管理中心</h2>
                <span className="qi-modal__sub">
                  支持 AI 非结构化洗题、Excel / CSV / Word / TXT / Markdown / JSON 导入与云端同步
                </span>
              </div>
              <button
                type="button"
                data-testid="btn-close-quiz-import"
                className="qi-close-btn"
                onClick={() => setOpen(false)}
              >
                关闭
              </button>
            </div>

            <div className="qi-tabs elastic-tabs" role="tablist">
              <ElasticTabCapsule selected={tab} selector="[aria-selected='true']" />
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'import'}
                data-testid="qi-tab-import"
                className={`qi-tab${tab === 'import' ? ' is-active' : ''}`}
                onClick={() => {
                  const select = () => { setTab('import'); setPracticeBankId(null); };
                  switchTabPanel('import', tab === 'import' ? 0 : -1, select);
                }}
              >
                导入与整理
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'banks'}
                data-testid="qi-tab-banks"
                className={`qi-tab${tab === 'banks' ? ' is-active' : ''}`}
                onClick={() => {
                  const select = () => { setTab('banks'); setPracticeBankId(null); };
                  switchTabPanel('import', tab === 'banks' ? 0 : 1, select);
                }}
              >
                我的题库 ({library.banks.length})
              </button>
            </div>

            <div className={`qi-modal__body${tab === 'import' && importStage !== 'ai_material' ? ' qi-modal__body--workbench' : ''}`}>
              {toast && (
                <div
                  role="status"
                  className={`qi-toast${toast.tone === 'success' ? ' qi-toast--success' : toast.tone === 'error' ? ' qi-toast--error' : ''}`}
                >
                  {toast.msg}
                </div>
              )}

              {tab === 'import' && importStage === 'hub' && (
                <div className="qi-workbench qi-workbench--initial">
                  <div className="qi-workbench__input qi-workbench__input--initial">
                    <section className="qi-card qi-unified-hub" data-testid="unified-import-hub">
                      <div className="qi-unified-hub__head">
                        <div className="qi-unified-hub__titles">
                          <h3 className="qi-unified-hub__title">
                            {hubInputMode === 'file' ? '拖入文件，自动分流导入或 AI 整理' : '粘贴文本或题库 JSON'}
                          </h3>
                          <span className="qi-unified-hub__sub">
                            {hubInputMode === 'file'
                              ? '结构化题库 0 Token 本地秒导；讲义与多模态资料自动转入 AI 后台整理'
                              : '标准题库 JSON 自动秒导预览，杂乱复习文本直接送入 AI 后台整理'}
                          </span>
                        </div>
                        {hubInputMode === 'file' ? (
                          <button
                            type="button"
                            data-testid="import-tab-paste"
                            aria-pressed="false"
                            className="qi-btn qi-btn--sm"
                            onClick={() => setHubInputMode('paste')}
                          >
                            粘贴文本 / JSON
                          </button>
                        ) : (
                          <button
                            type="button"
                            data-testid="import-tab-file"
                            aria-pressed="false"
                            className="qi-btn qi-btn--sm"
                            onClick={() => setHubInputMode('file')}
                          >
                            返回拖拽上传
                          </button>
                        )}
                      </div>

                      {hubInputMode === 'file' ? (
                        <div
                          data-testid="unified-import-dropzone"
                          className={`qi-dropzone qi-unified-dropzone${hubDragging ? ' is-dragging' : ''}`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setHubDragging(true);
                          }}
                          onDragLeave={(e) => {
                            const next = e.relatedTarget;
                            if (!(next instanceof Node) || !e.currentTarget.contains(next)) {
                              setHubDragging(false);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            setHubDragging(false);
                            const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
                            routeFiles(files);
                          }}
                        >
                          <Icon name="upload" size={26} />
                          <strong>拖拽或选择文件到此处</strong>
                          <span className="qi-unified-dropzone__formats">
                            支持 Excel / CSV / JSON（本地秒导）· PPT / PDF / Word / 图片 / TXT / Markdown（AI 智能整理）
                          </span>
                          <input
                            ref={unifiedFileInputRef}
                            data-testid="bank-import-file-input"
                            type="file"
                            accept={UNIFIED_IMPORT_ACCEPT}
                            multiple
                            style={{ display: 'none' }}
                            onChange={(e) => {
                              const files = e.target.files ? Array.from(e.target.files) : [];
                              e.target.value = '';
                              routeFiles(files);
                            }}
                          />
                          <button
                            type="button"
                            data-testid="btn-pick-import-file"
                            className="qi-btn qi-btn--primary"
                            onClick={() => unifiedFileInputRef.current?.click()}
                          >
                            选择文件
                          </button>
                          <div className="qi-template-links">
                            <span className="qi-template-links__label">标准模板：</span>
                            <button
                              type="button"
                              data-testid="btn-download-xlsx-tpl"
                              className="qi-text-link"
                              onClick={() => {
                                void downloadExcelTemplate().then(() => {
                                  notify('已下载标准 Excel 导入模板（quizhub-template.xlsx）', 'success');
                                });
                              }}
                            >
                              下载 Excel 模板
                            </button>
                            <span className="qi-template-links__sep" aria-hidden="true">
                              ·
                            </span>
                            <button
                              type="button"
                              data-testid="btn-download-txt-tpl"
                              className="qi-text-link"
                              onClick={() => {
                                downloadTxtTemplate();
                                notify('已下载标准 TXT 导入模板（quizhub-template.txt）', 'success');
                              }}
                            >
                              下载 TXT 模板
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          className={`qi-field qi-paste-dropwrap qi-unified-paste${hubPasteDragging ? ' is-dragging' : ''}`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setHubPasteDragging(true);
                          }}
                          onDragLeave={(e) => {
                            const next = e.relatedTarget;
                            if (!(next instanceof Node) || !e.currentTarget.contains(next)) {
                              setHubPasteDragging(false);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            setHubPasteDragging(false);
                            const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
                            if (files.length > 0) {
                              routeFiles(files);
                              return;
                            }
                            const droppedText =
                              e.dataTransfer?.getData('text/plain') || e.dataTransfer?.getData('text') || '';
                            if (droppedText) {
                              setHubPasteText(droppedText);
                            }
                          }}
                        >
                          <label className="qi-field__label" htmlFor="qi-hub-paste-area">
                            粘贴题库 JSON 或复习文本内容
                          </label>
                          <textarea
                            id="qi-hub-paste-area"
                            data-testid="import-paste-textarea"
                            className="qi-textarea"
                            placeholder={`可粘贴标准题库 JSON（0 Token 秒导），或杂乱网页试题、讲义笔记（自动送入 AI 后台整理）`}
                            value={hubPasteText}
                            onChange={(e) => setHubPasteText(e.target.value)}
                            onKeyDown={(e) => e.stopPropagation()}
                          />
                          <div className="qi-btn-group">
                            <button
                              type="button"
                              data-testid="unified-paste-continue"
                              className="qi-btn qi-btn--primary"
                              disabled={!hubPasteText.trim()}
                              onClick={() => routePastedContent(hubPasteText)}
                            >
                              识别并继续
                            </button>
                            <button
                              type="button"
                              data-testid="btn-parse-paste"
                              className="qi-btn"
                              onClick={() => routeDirectStructuredPaste(hubPasteText)}
                            >
                              本地规则解析预览
                            </button>
                            {hubPasteText.length > 0 && (
                              <button
                                type="button"
                                className="qi-btn qi-btn--sm"
                                onClick={() => setHubPasteText('')}
                              >
                                清空
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {tab === 'import' && importStage === 'structured' && (
                <ImportWorkbench
                  key={routeRunKey}
                  existingBanks={library.switchableBanks}
                  initialFiles={routedFiles}
                  initialPasteText={routedPaste?.text}
                  autoParsePaste={routedPaste?.autoParse}
                  onReselect={resetToUnifiedHub}
                  notify={notify}
                  onUseExistingBank={async (bankId) => {
                    const target =
                      library.switchableBanks.find((b) => b.id === bankId) ??
                      library.banks.find((b) => b.id === bankId);
                    await library.selectBank(bankId);
                    notify(
                      `已直接使用已有题库《${target?.name ?? bankId}》`,
                      'success',
                    );
                    setOpen(false);
                    if (typeof window !== 'undefined' && window.location.hash !== '#/quiz') {
                      window.location.hash = '#/quiz';
                    }
                  }}
                  onReplaceExistingBank={async (targetBankId, input) => {
                    const target = library.banks.find(
                      (b) => b.id === targetBankId && !b.builtin,
                    );
                    if (!target) {
                      throw new Error('未找到目标自定义题库，请重新选择');
                    }
                    const idQueueByToken = new Map<string, string[]>();
                    for (const prevQ of target.data.questions) {
                      const token = buildQuestionContentToken(prevQ);
                      const queue = idQueueByToken.get(token);
                      if (queue) {
                        queue.push(prevQ.id);
                      } else {
                        idQueueByToken.set(token, [prevQ.id]);
                      }
                    }
                    const reboundQuestions = input.questions.map((nextQ) => {
                      const token = buildQuestionContentToken(nextQ);
                      const preservedId = idQueueByToken.get(token)?.shift();
                      return preservedId ? { ...nextQ, id: preservedId } : nextQ;
                    });
                    const updatedBank: BankRecord = {
                      ...target,
                      description: input.description ?? target.description,
                      sourceFormat: input.sourceFormat ?? target.sourceFormat,
                      updatedAt: Date.now(),
                      data: {
                        ...target.data,
                        meta: {
                          ...target.data.meta,
                          title: target.name,
                          generatedAt: new Date().toISOString(),
                          counts: computeV1BankCounts(reboundQuestions),
                        },
                        chapters: input.chapters,
                        questions: reboundQuestions,
                      },
                    };
                    const saved = await library.saveBank(updatedBank);
                    await library.selectBank(saved.id);
                    notify(
                      `已更新题库《${saved.name}》内容（保留现有刷题进度）`,
                      'success',
                    );
                    setOpen(false);
                    if (typeof window !== 'undefined' && window.location.hash !== '#/quiz') {
                      window.location.hash = '#/quiz';
                    }
                  }}
                  onCommit={async (payload) => {
                    if (payload.mode === 'new') {
                      const created = await library.importNewBank(payload.input, true);
                      await library.selectBank(created.id);
                      notify(
                        `成功导入题库《${created.name}》（共 ${created.data.questions.length} 题）`,
                        'success',
                      );
                    } else {
                      const target = library.banks.find(
                        (b) => b.id === payload.targetBankId && !b.builtin,
                      );
                      if (!target) {
                        throw new Error('未找到目标自定义题库，请重新选择');
                      }
                      const merged = appendDraftsToBank(target, payload.drafts, {
                        sourceFormat: payload.sourceFormat,
                      });
                      const saved = await library.saveBank(merged);
                      await library.selectBank(saved.id);
                      notify(
                        `已向题库《${saved.name}》追加题目（当前共 ${saved.data.questions.length} 题）`,
                        'success',
                      );
                    }
                    setOpen(false);
                    if (typeof window !== 'undefined' && window.location.hash !== '#/quiz') {
                      window.location.hash = '#/quiz';
                    }
                  }}
                />
              )}

              {tab === 'import' && importStage === 'ai_material' && (
                <Suspense fallback={<p role="status">正在打开资料整理…</p>}>
                  <MaterialImportPanel
                    key={routeRunKey}
                    scope={scope} apiReady={apiReady} library={library}
                    initialFiles={routedFiles}
                    onReselect={resetToUnifiedHub}
                    onMinimize={() => setOpen(false)}
                    onAbort={(taskId) => onMaterialAbort?.(taskId)}
                    onImported={(name) => {
                      if (onMaterialImported) onMaterialImported(name);
                      else notify(`已将整理结果保存到《${name}》`, 'success');
                      setOpen(false);
                    }}
                  />
                </Suspense>
              )}

              {tab === 'banks' && !detailPracticeBank && (
                <div className="qi-draft-list">
                  <div className="qi-toolbar">
                    <span style={{ fontSize: '13.5px', color: 'var(--apple-text-tertiary)' }}>
                      每个题库的答题进度、错题本、收藏夹与掌握度均按题库独立隔离存储
                    </span>
                    <div className="qi-btn-group">
                      <button
                        type="button"
                        data-testid="btn-new-bank"
                        className="qi-btn qi-btn--primary"
                        onClick={() => setShowNewForm((v) => !v)}
                      >
                        {showNewForm ? '收起新建表单' : '+ 新建自定义题库'}
                      </button>
                    </div>
                  </div>

                  {showNewForm && (
                    <div className="qi-card" data-testid="new-bank-form">
                      <div className="qi-grid-two">
                        <label className="qi-field">
                          <span className="qi-field__label">题库名称（必填）</span>
                          <input
                            type="text"
                            data-testid="new-bank-name"
                            className="qi-input"
                            placeholder="例如：数据结构期末复习"
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            onKeyDown={(e) => e.stopPropagation()}
                          />
                        </label>
                        <label className="qi-field">
                          <span className="qi-field__label">题库简介（选填）</span>
                          <input
                            type="text"
                            data-testid="new-bank-desc"
                            className="qi-input"
                            value={newDesc}
                            onChange={(e) => setNewDesc(e.target.value)}
                            onKeyDown={(e) => e.stopPropagation()}
                          />
                        </label>
                      </div>

                      <div className="qi-grid-two">
                        <label className="qi-field">
                          <span className="qi-field__label">首道示例题干（选填，留空可建空库）</span>
                          <input
                            type="text"
                            data-testid="new-bank-starter-stem"
                            className="qi-input"
                            placeholder="选填：快速录入 1 道题干"
                            value={starterStem}
                            onChange={(e) => setStarterStem(e.target.value)}
                            onKeyDown={(e) => e.stopPropagation()}
                          />
                        </label>
                        <label className="qi-field">
                          <span className="qi-field__label">首题类型与答案（选填）</span>
                          <div className="qi-opt-row">
                            <select
                              className="qi-select"
                              value={starterType}
                              onChange={(e) => setStarterType(e.target.value as QuestionType)}
                            >
                              <option value="tf">判断</option>
                              <option value="short">简答</option>
                            </select>
                            <input
                              type="text"
                              className="qi-input"
                              value={starterAnswer}
                              onChange={(e) => setStarterAnswer(e.target.value)}
                              onKeyDown={(e) => e.stopPropagation()}
                            />
                          </div>
                        </label>
                      </div>

                      <div className="qi-btn-group">
                        <button
                          type="button"
                          data-testid="btn-create-bank-submit"
                          className="qi-btn qi-btn--primary"
                          onClick={() => void handleCreateEmptyOrStarter()}
                        >
                          确认创建题库
                        </button>
                      </div>
                    </div>
                  )}

                  <div data-testid="bank-list" className="qi-bank-grid">
                    {library.banks.map((bank) => {
                      const bankStore = library.getProgressFor(bank.id);
                      const stats = computeHomeStats(bank.data.questions, bankStore);
                      const isActive = library.activeBankId === bank.id;
                      const isRenaming = renamingId === bank.id;

                      const canPractice = bank.data.questions.length > 0;
                      const enterBankPractice = async () => {
                        if (!canPractice) return;
                        await library.selectBank(bank.id);
                        setPracticeBankId(bank.id);
                      };

                      return (
                        <article
                          key={bank.id}
                          data-testid={`bank-card-${bank.id}`}
                          data-active={isActive ? 'true' : 'false'}
                          className={`qi-bank-card${isActive ? ' is-active' : ''}${canPractice && !isRenaming ? ' qi-bank-card--clickable' : ''}`}
                          onClick={(e) => {
                            if (isRenaming || !canPractice) return;
                            const target = e.target as HTMLElement | null;
                            if (target?.closest('button, input, select, textarea, a, label')) return;
                            void enterBankPractice();
                          }}
                        >
                          <div className="qi-bank-card__head">
                            {isRenaming ? (
                              <div className="qi-opt-row" style={{ flex: 1 }}>
                                <input
                                  type="text"
                                  data-testid="rename-bank-input"
                                  className="qi-input"
                                  value={renameValue}
                                  onChange={(e) => setRenameValue(e.target.value)}
                                  onKeyDown={(e) => e.stopPropagation()}
                                />
                                <button
                                  type="button"
                                  data-testid="btn-rename-save"
                                  className="qi-btn qi-btn--sm qi-btn--primary"
                                  onClick={async () => {
                                    const ok = await library.renameBank(bank.id, renameValue);
                                    if (ok) {
                                      setRenamingId(null);
                                      notify('题库名称已更新', 'success');
                                    } else {
                                      notify('题库名称不能为空', 'error');
                                    }
                                  }}
                                >
                                  保存
                                </button>
                                <button
                                  type="button"
                                  className="qi-btn qi-btn--sm"
                                  onClick={() => setRenamingId(null)}
                                >
                                  取消
                                </button>
                              </div>
                            ) : (
                              <>
                                <h3 className="qi-bank-card__title">{bank.name}</h3>
                                <div className="qi-pill-row">
                                  <span
                                    className={`qi-pill${bank.builtin ? ' qi-pill--brand' : ''}`}
                                  >
                                    {bank.builtin ? '内置示例' : '自定义'}
                                  </span>
                                  {isActive && (
                                    <span className="qi-pill qi-pill--ok">当前激活</span>
                                  )}
                                </div>
                              </>
                            )}
                          </div>

                          {bank.description && (
                            <p className="qi-bank-card__desc">{bank.description}</p>
                          )}

                          <div className="qi-pill-row">
                            <span className="qi-pill">共 {bank.data.questions.length} 题</span>
                            <span className="qi-pill">{bank.data.chapters.length} 章</span>
                            <span className="qi-pill">已练 {stats.practicedCount}</span>
                            <span className="qi-pill">错题 {stats.wrongCount}</span>
                            <span className="qi-pill">收藏 {stats.favCount}</span>
                          </div>

                          <div className="qi-btn-group">
                              <button
                                type="button"
                                data-testid={`btn-practice-bank-${bank.id}`}
                                className="qi-btn qi-btn--sm qi-btn--primary"
                                disabled={!canPractice}
                                onClick={() => void enterBankPractice()}
                              >
                                进入刷题
                              </button>

                            <button
                              type="button"
                              data-testid={`btn-export-bank-${bank.id}`}
                              className="qi-btn qi-btn--sm"
                              onClick={() => {
                                downloadShareJson(bank);
                                notify(`已导出分享包（${bank.name}.quizhub.json）`, 'success');
                              }}
                            >
                              导出分享包
                            </button>

                            <button
                              type="button"
                              data-testid={`btn-clear-bank-progress-${bank.id}`}
                              className="qi-btn qi-btn--sm"
                              onClick={async () => {
                                if (
                                  safeConfirm(
                                    `确定要清空题库《${bank.name}》在多题库中心中的练习进度吗？（不影响其他题库）`,
                                  )
                                ) {
                                  await library.clearBankProgress(bank.id);
                                  notify(`已清空《${bank.name}》进度`, 'info');
                                }
                              }}
                            >
                              清空进度
                            </button>

                            {!bank.builtin && (
                              <>
                                <button
                                  type="button"
                                  data-testid={`btn-rename-bank-${bank.id}`}
                                  className="qi-btn qi-btn--sm"
                                  onClick={() => {
                                    setRenamingId(bank.id);
                                    setRenameValue(bank.name);
                                  }}
                                >
                                  重命名
                                </button>
                                <button
                                  type="button"
                                  data-testid={`btn-delete-bank-${bank.id}`}
                                  className="qi-btn qi-btn--sm qi-btn--danger"
                                  onClick={async () => {
                                    if (
                                      safeConfirm(
                                        `确定要永久删除自定义题库《${bank.name}》及其独立答题记录吗？`,
                                      )
                                    ) {
                                      if (practiceBankId === bank.id) setPracticeBankId(null);
                                      await library.deleteBank(bank.id);
                                      notify(`已删除题库《${bank.name}》`, 'info');
                                    }
                                  }}
                                >
                                  删除
                                </button>
                              </>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}

              {tab === 'banks' && detailPracticeBank && (
                <div className="qi-draft-list" data-testid="my-banks-detail-subview">
                  <div className="qi-subview-bar">
                    <button
                      type="button"
                      data-testid="back-to-my-banks-btn"
                      className="qi-btn qi-btn--sm qi-back-btn soft-control-pill"
                      onClick={() => setPracticeBankId(null)}
                    >
                      <Icon name="arrowLeft" size={15} />
                      <span>返回我的题库</span>
                    </button>
                    <span className="qi-subview-bar__label">{detailPracticeBank.name}</span>
                  </div>
                  <CustomBankPractice
                    key={detailPracticeBank.id}
                    bank={detailPracticeBank}
                    store={library.getProgressFor(detailPracticeBank.id)}
                    onUpdateStore={(fn) =>
                      library.storeApiFor(detailPracticeBank.id).update(fn)
                    }
                    onResetProgress={async () => {
                      await library.clearBankProgress(detailPracticeBank.id);
                      notify(`已清空《${detailPracticeBank.name}》独立刷题进度`, 'info');
                    }}
                    notify={notify}
                  />
                </div>
              )}
            </div>
          </FluidModalSurface>
        </FluidModal>
    </>
  );
}

function QuizImportPortalStandalone(props: MaterialPortalProps) {
  const library = useBankLibrary();
  const [open, setOpen] = useState(false);
  return (
    <QuizImportPortalInner
      {...props}
      library={library}
      open={open}
      setOpen={setOpen}
      initialTab="import"
    />
  );
}

export function QuizImportPortal({ hideLauncher = false, ...props }: MaterialPortalProps & { hideLauncher?: boolean } = {}) {
  const ctx = useOptionalBankLibraryContext();
  if (ctx) {
    return (
      <QuizImportPortalInner
        {...props}
        library={ctx}
        open={ctx.importModalOpen}
        setOpen={ctx.setImportModalOpen}
        initialTab={ctx.importInitialTab}
        hideLauncher={hideLauncher}
        onOpenDefault={() => ctx.openImportModal('import')}
      />
    );
  }
  return <QuizImportPortalStandalone {...props} />;
}
