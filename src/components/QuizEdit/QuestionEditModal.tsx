import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { getOptionLabel } from '../../core/questionUtils';
import { validateQuestionEdit, type QuestionEditPatch } from '../../core/questionEdit';
import { TYPE_NAME } from '../../data/catalog';
import type { ChapterMeta, Question } from '../../types/quiz';
import { FluidModal, FluidModalSurface, useModalFocus } from '../motion';
import { Icon } from '../ui/Icons';
import './QuestionEditModal.css';

interface QuestionEditModalProps {
  open: boolean;
  question: Question;
  chapters: readonly ChapterMeta[];
  onClose: () => void;
  onSave: (patch: QuestionEditPatch) => Promise<void> | void;
}

function initialChapterLabel(question: Question, chapters: readonly ChapterMeta[]): string {
  const matched = chapters.find((ch) => ch.id === question.chapter);
  return matched?.short || `第 ${question.chapter} 章`;
}

export function QuestionEditModal({
  open,
  question,
  chapters,
  onClose,
  onSave,
}: QuestionEditModalProps) {
  const modalRef = useModalFocus(open);
  const chapterListId = useId();
  const [stem, setStem] = useState(question.stem);
  const [options, setOptions] = useState<string[]>(() => [...(question.options ?? [])]);
  const [answer, setAnswer] = useState<Question['answer']>(() =>
    Array.isArray(question.answer) ? [...question.answer] : question.answer,
  );
  const [explanation, setExplanation] = useState(
    () => (question.explain ?? '').trim() || (question.explanation ?? '').trim(),
  );
  const [chapterInput, setChapterInput] = useState(() => initialChapterLabel(question, chapters));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStem(question.stem);
    setOptions([...(question.options ?? [])]);
    setAnswer(Array.isArray(question.answer) ? [...question.answer] : question.answer);
    setExplanation((question.explain ?? '').trim() || (question.explanation ?? '').trim());
    setChapterInput(initialChapterLabel(question, chapters));
    setSaving(false);
    setSaveError(null);
  }, [chapters, open, question]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open, saving]);

  const draftPatch = useMemo<QuestionEditPatch>(
    () => ({
      stem,
      ...(question.type === 'choice' || question.type === 'multi' ? { options } : {}),
      answer,
      explanation,
      chapterInput,
    }),
    [answer, chapterInput, explanation, options, question.type, stem],
  );

  const validation = useMemo(
    () => validateQuestionEdit(question, draftPatch),
    [draftPatch, question],
  );

  const multiSet = useMemo(
    () => new Set<number>(Array.isArray(answer) ? answer : []),
    [answer],
  );

  const handleToggleMultiAnswer = (idx: number) => {
    const next = new Set(multiSet);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    setAnswer(Array.from(next).sort((a, b) => a - b));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!validation.valid || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(draftPatch);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存失败，请稍后重试。');
      setSaving(false);
    }
  };

  return (
    <FluidModal
      open={open}
      className="qedit-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <FluidModalSurface
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="question-edit-title"
        data-testid="question-edit-modal"
        className="qedit-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="qedit-modal__head">
          <div>
            <span className="pill pill--primary">{TYPE_NAME[question.type]} · 快速纠错</span>
            <h2 id="question-edit-title" className="qedit-modal__title">
              编辑本题内容
            </h2>
          </div>
          <button
            type="button"
            data-testid="btn-close-question-edit"
            className="qedit-modal__close"
            aria-label="关闭编辑弹窗"
            disabled={saving}
            onClick={onClose}
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <form className="qedit-form" onSubmit={(e) => void handleSubmit(e)}>
          <label className="qedit-field">
            <span className="qedit-field__label">题干（支持 Markdown 与 LaTeX 公式）</span>
            <textarea
              data-testid="edit-q-stem"
              rows={4}
              value={stem}
              onChange={(e) => setStem(e.target.value)}
              placeholder="请输入题干内容..."
            />
          </label>

          {(question.type === 'choice' || question.type === 'multi') && (
            <div className="qedit-field">
              <span className="qedit-field__label">
                选项内容与正确答案（{question.type === 'choice' ? '单选唯一项' : '多选勾选全部正确项'}）
              </span>
              <div className="qedit-options-list">
                {options.map((optText, idx) => {
                  const isCorrect =
                    question.type === 'choice' ? answer === idx : multiSet.has(idx);
                  return (
                    <div key={idx} className={`qedit-option-row${isCorrect ? ' is-correct' : ''}`}>
                      <label className="qedit-option-check">
                        <input
                          type={question.type === 'choice' ? 'radio' : 'checkbox'}
                          name={question.type === 'choice' ? 'edit-choice-answer' : undefined}
                          data-testid={
                            question.type === 'choice'
                              ? `edit-q-answer-radio-${idx}`
                              : `edit-q-answer-check-${idx}`
                          }
                          aria-label={`设选项 ${getOptionLabel(idx)} 为正确答案`}
                          checked={isCorrect}
                          onChange={() => {
                            if (question.type === 'choice') setAnswer(idx);
                            else handleToggleMultiAnswer(idx);
                          }}
                        />
                        <span className="qedit-option-badge">{getOptionLabel(idx)}</span>
                      </label>
                      <input
                        type="text"
                        data-testid={`edit-q-option-${idx}`}
                        aria-label={`选项 ${getOptionLabel(idx)} 文本`}
                        value={optText}
                        onChange={(e) => {
                          const next = [...options];
                          next[idx] = e.target.value;
                          setOptions(next);
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {question.type === 'tf' && (
            <div className="qedit-field">
              <span className="qedit-field__label">正确答案</span>
              <div className="qedit-tf-row" role="group" aria-label="判断题正确答案">
                <button
                  type="button"
                  data-testid="edit-q-tf-true"
                  aria-pressed={answer === true ? 'true' : 'false'}
                  className={`qedit-tf-btn${answer === true ? ' is-active' : ''}`}
                  onClick={() => setAnswer(true)}
                >
                  <Icon name="check" size={16} />
                  正确
                </button>
                <button
                  type="button"
                  data-testid="edit-q-tf-false"
                  aria-pressed={answer === false ? 'true' : 'false'}
                  className={`qedit-tf-btn${answer === false ? ' is-active' : ''}`}
                  onClick={() => setAnswer(false)}
                >
                  <Icon name="x" size={16} />
                  错误
                </button>
              </div>
            </div>
          )}

          {question.type !== 'choice' && question.type !== 'multi' && question.type !== 'tf' && (
            <label className="qedit-field">
              <span className="qedit-field__label">参考正确答案</span>
              <textarea
                data-testid="edit-q-answer-text"
                rows={4}
                value={typeof answer === 'string' ? answer : String(answer ?? '')}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="请输入参考答案与采分要点..."
              />
            </label>
          )}

          <label className="qedit-field">
            <span className="qedit-field__label">解析内容</span>
            <textarea
              data-testid="edit-q-explanation"
              rows={4}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              placeholder="补充或修正题目解析（可选）..."
            />
          </label>

          <label className="qedit-field">
            <span className="qedit-field__label">所属章节</span>
            <input
              type="text"
              data-testid="edit-q-chapter"
              list={chapterListId}
              value={chapterInput}
              onChange={(e) => setChapterInput(e.target.value)}
              placeholder="输入章节名或章号（如：3 或 第 3 章）"
            />
            <datalist id={chapterListId}>
              {chapters.map((ch) => (
                <option key={ch.id} value={ch.short}>
                  {ch.title}
                </option>
              ))}
            </datalist>
          </label>

          {(!validation.valid || saveError) && (
            <div data-testid="edit-q-validation-error" className="qedit-error" role="alert">
              <Icon name="alertTriangle" size={16} />
              <span>{saveError || (!validation.valid ? validation.error : '')}</span>
            </div>
          )}

          <div className="qedit-modal__actions">
            <button
              type="button"
              data-testid="btn-cancel-question-edit"
              className="btn btn--ghost"
              disabled={saving}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              data-testid="btn-save-question-edit"
              className="btn btn--primary"
              disabled={!validation.valid || saving}
            >
              {saving ? '保存中...' : '保存修改'}
            </button>
          </div>
        </form>
      </FluidModalSurface>
    </FluidModal>
  );
}
