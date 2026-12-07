import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MorphButton, type MorphButtonState } from '../motion';
import { formatAnswerText } from '../../core/questionUtils';
import type { PracticeScope } from '../../core/practiceScope';
import { TYPE_NAME } from '../../data/catalog';
import { materialImportStore } from '../../features/material-import/engine/materialImportStore';
import type { MaterialImportResult } from '../../features/material-import/types';
import type { Question } from '../../types/quiz';
import type { BankLibraryApi } from '../../utils/useBankLibrary';
import { loadStudyNote } from '../../utils/useStudyNotes';
import { RichContent } from '../RichContent';
import { appendMaterialQuestions, saveMaterialStudyNote } from './materialReviewStorage';

export function MaterialReview({ result, title, scope, taskId, library, onImported }: {
  result: MaterialImportResult;
  title: string;
  scope: PracticeScope;
  taskId: string;
  library: BankLibraryApi;
  onImported: (name: string) => void;
}) {
  const [questions, setQuestions] = useState(result.bank?.questions ?? []);
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState(title);
  const [targetId, setTargetId] = useState('');
  const [replaceNote, setReplaceNote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [morphState, setMorphState] = useState<MorphButtonState>('idle');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const morphResetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (morphResetTimerRef.current !== null) {
        window.clearTimeout(morphResetTimerRef.current);
      }
    };
  }, []);
  const note = result.studyNote;
  const candidates = library.banks.filter(({ builtin }) => !builtin);
  const target = candidates.find(({ id }) => id === targetId);
  const newBankId = `bank-material-${taskId}`;
  const previousAttempt = candidates.find(({ id }) => id === newBankId);
  const destination = target ?? previousAttempt;
  const currentNote = note && destination ? loadStudyNote(destination, scope) : null;
  const needsReplace = Boolean(currentNote && currentNote.markdown.trim() !== note?.markdown.trim());
  const valid = (questions.length > 0 || Boolean(note)) && questions.every(({ stem }) => stem.trim()) &&
    (targetId ? Boolean(target) : Boolean(name.trim())) && (!needsReplace || replaceNote);

  function edit(id: string, change: Partial<Question>) {
    setQuestions((items) => items.map((item) => item.id === id ? { ...item, ...change } : item));
  }

  async function commit(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy.current) return;
    const current = () => {
      const snapshot = materialImportStore.getSnapshot();
      return snapshot.scope === scope && snapshot.taskId === taskId;
    };
    if (!current()) return;
    busy.current = true;
    setSaving(true);
    setMorphState('loading');
    setError('');
    if (morphResetTimerRef.current !== null) {
      window.clearTimeout(morphResetTimerRef.current);
      morphResetTimerRef.current = null;
    }
    try {
      const items = questions.map((question) => ({ ...question, stem: question.stem.trim(), explain: question.explain.trim() }));
      const chapters = result.bank?.chapters ?? note?.outline.filter(({ level }) => level === 2)
        .map(({ title: chapter }, index) => ({ id: index + 1, title: chapter, short: chapter })) ?? [];
      let saved = destination;
      if (saved) {
        const merged = appendMaterialQuestions(saved, chapters, items);
        if (merged !== saved) saved = await library.saveBank(merged);
      } else {
        saved = await library.importNewBank({ id: newBankId, name: name.trim(), sourceFormat: 'manual', chapters, questions: items }, false);
      }
      if (!current()) return;
      if (note) saveMaterialStudyNote(saved.id, note, scope);
      await library.selectBank(saved.id);
      if (!current()) return;
      await materialImportStore.markImported();
      setMorphState('success');
      morphResetTimerRef.current = window.setTimeout(() => {
        setMorphState('idle');
        morphResetTimerRef.current = null;
      }, 1500);
      onImported(saved.name);
    } catch (cause) {
      setMorphState('idle');
      if (current()) setError(cause instanceof Error ? cause.message : '入库失败，已保留待审核结果，请重试。');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="material-workbench" onSubmit={(event) => { void commit(event); }} data-testid="material-review">
      <h3>审核并入库</h3>
      <fieldset disabled={saving}>
        <legend>保存位置</legend>
        {candidates.length > 0 && (
          <label className="material-field">
            目标题库
            <select value={targetId} onChange={(event) => { setTargetId(event.target.value); setReplaceNote(false); }}>
              <option value="">新建题库</option>
              {candidates.map(({ id, name: bankName }) => <option key={id} value={id}>{bankName}</option>)}
            </select>
          </label>
        )}
        {!targetId && <label className="material-field">
          新题库名称
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} />
        </label>}
        {needsReplace && (
          <label className="material-warning material-option">
            <input type="checkbox" checked={replaceNote} onChange={(event) => setReplaceNote(event.target.checked)} />
            目标题库已有手册，确认用本次整理的手册替换。
          </label>
        )}
      </fieldset>

      {result.bank && (
        <section className="material-review-section" aria-label="题目预览">
          <h4>题目预览 · {questions.length} 题</h4>
          {questions.map((question, index) => (
            <article className="material-review-card" key={question.id}>
              <div className="material-review-card__header">
                <strong>第 {index + 1} 题 · {TYPE_NAME[question.type]}</strong>
                <div className="material-actions">
                  <button type="button" className="material-button material-button--quiet" disabled={saving}
                    onClick={() => setEditing(editing === question.id ? undefined : question.id)}>
                    {editing === question.id ? '完成校对' : '校对'}
                  </button>
                  <button type="button" className="material-button material-button--danger" disabled={saving}
                    aria-label={`删除第 ${index + 1} 题`}
                    onClick={() => setQuestions((items) => items.filter(({ id }) => id !== question.id))}>删除</button>
                </div>
              </div>
              {editing === question.id ? (
                <div className="material-review-section">
                  <label className="material-field">题干<textarea value={question.stem} disabled={saving}
                    onChange={(event) => edit(question.id, { stem: event.target.value })} rows={3} /></label>
                  <label className="material-field">解析<textarea value={question.explain} disabled={saving}
                    onChange={(event) => edit(question.id, { explain: event.target.value })} rows={3} /></label>
                </div>
              ) : <RichContent content={question.stem} />}
              {Boolean(question.options?.length) && (
                <ol type="A">
                  {question.options?.map((option, optionIndex) => <li key={optionIndex}><RichContent inline content={option} /></li>)}
                </ol>
              )}
              <p>答案：<RichContent inline content={formatAnswerText(question)} /></p>
              {editing !== question.id && question.explain && (
                <details>
                  <summary>查看解析</summary>
                  <RichContent content={question.explain} />
                </details>
              )}
            </article>
          ))}
        </section>
      )}
      {note && (
        <section className="material-review-section" aria-label="知识点手册预览">
          <h4>知识点手册预览</h4>
          <div className="material-review-card"><RichContent content={note.markdown} /></div>
        </section>
      )}
      {error && <p className="material-warning" role="alert">{error}</p>}
      <div className="material-actions">
        <MorphButton
          type="submit"
          state={morphState}
          idleLabel="确认入库"
          loadingLabel="正在入库…"
          successLabel="已入库"
          disabled={!valid || saving}
          data-testid="material-confirm-import-btn"
        />
      </div>
    </form>
  );
}
