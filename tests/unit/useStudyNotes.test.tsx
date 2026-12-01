import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_GUEST_SCOPE, practiceStorageKey, type PracticeScope } from '../../src/core/practiceScope';
import { PracticeScopeContext } from '../../src/hooks/practiceScope';
import {
  loadStudyNote,
  removeStudyNote,
  saveStudyNote,
  STUDY_NOTES_STORAGE_KEY,
  useStudyNotes,
  type StudyNoteBank,
} from '../../src/utils/useStudyNotes';

const firstBank = { id: 'math', name: '高等数学', builtin: false };
const secondBank = { id: 'other', name: '人工智能导论', builtin: false };
const legacyBank = { id: 'builtin-ai-intro', name: '旧题库', builtin: true };
const notes = { title: '积分', markdown: '# 积分\n\n## 换元\n正文', sourceType: 'manual_import' } as const;

describe('bank-scoped study notes', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('isolates documents by exact bank ID, account and guest scope', () => {
    expect(loadStudyNote(secondBank)).toBeNull();
    const saved = saveStudyNote(firstBank.id, notes, 'account:a');
    expect(saved).toMatchObject({ bankId: firstBank.id, title: '积分', sourceType: 'manual_import', updatedAt: expect.any(Number) });
    expect(saved.outline.map(({ slug }) => slug)).toEqual(['积分', '换元']);
    expect(loadStudyNote(firstBank, 'account:a')).toEqual(saved);
    expect(loadStudyNote(secondBank, 'account:a')).toBeNull();
    expect(loadStudyNote(firstBank, 'account:b')).toBeNull();
    expect(loadStudyNote(firstBank, LEGACY_GUEST_SCOPE)).toBeNull();
    saveStudyNote(firstBank.id, { ...notes, title: '游客笔记' }, 'guest:local');
    expect(loadStudyNote(firstBank, 'guest:local')?.title).toBe('游客笔记');
    expect(loadStudyNote(firstBank, 'guest:other')).toBeNull();
    expect(loadStudyNote(firstBank, 'account:a')?.title).toBe('积分');
  });

  it('migrates the original course only for the legacy built-in and never overwrites a bound note', () => {
    const migrated = loadStudyNote(legacyBank, 'account:a');
    expect(migrated).toMatchObject({
      bankId: 'builtin-ai-intro',
      title: '人工智能导论期末复习资料',
      sourceType: 'legacy_builtin',
      updatedAt: Date.parse('2026-11-23T12:39:44Z'),
    });
    expect(migrated?.outline.filter(({ level }) => level === 3)).toHaveLength(64);
    expect(migrated?.outline.filter(({ level }) => level === 2)).toHaveLength(14);
    expect(migrated?.markdown).toContain('麦卡洛克-皮茨神经元模型');
    expect(migrated?.markdown).toContain('信息增益');
    expect(migrated?.markdown).toContain('模板一：概念定义与核心要素类');
    expect(migrated?.markdown).not.toContain('QuizHub 使用指南');
    expect(localStorage.length).toBe(1);
    expect(loadStudyNote(legacyBank, 'account:a')).toEqual(migrated);
    expect(localStorage.length).toBe(1);

    const alias = { id: 'archived-course', name: '《人工智能导论》', builtin: true };
    expect(loadStudyNote(alias)?.bankId).toBe(alias.id);
    expect(loadStudyNote({ ...alias, id: 'custom', builtin: false })).toBeNull();
    expect(loadStudyNote({ id: 'builtin-quizhub-guide', name: 'QuizHub 使用引导示例题库', builtin: true })).toBeNull();

    const replacement = saveStudyNote(legacyBank.id, notes, 'account:a');
    expect(loadStudyNote(legacyBank, 'account:a')).toEqual(replacement);
    expect(loadStudyNote(legacyBank, 'account:b')?.sourceType).toBe('legacy_builtin');
    removeStudyNote(legacyBank.id, 'account:a');
    expect(loadStudyNote(legacyBank, 'account:a')).toBeNull();
  });

  it('rejects corrupted and mismatched records, and recomputes the outline from Markdown', () => {
    const key = practiceStorageKey(`${STUDY_NOTES_STORAGE_KEY}:math`, 'account:a');
    localStorage.setItem(key, '{broken');
    expect(loadStudyNote(firstBank, 'account:a')).toBeNull();
    localStorage.setItem(key, JSON.stringify({ ...notes, bankId: 'other', updatedAt: 1 }));
    expect(loadStudyNote(firstBank, 'account:a')).toBeNull();
    localStorage.setItem(key, JSON.stringify({ ...notes, bankId: 'math', updatedAt: 1, outline: [{ title: '伪章节' }] }));
    expect(loadStudyNote(firstBank, 'account:a')?.outline.map(({ title }) => title)).toEqual(['积分', '换元']);
  });

  it('immediately switches scope and bank and observes writes in the same tab or another tab', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const rendered: string[] = [];
    function Reader({ bank }: { bank: StudyNoteBank }) {
      const { document } = useStudyNotes(bank);
      const title = document?.title ?? '未绑定';
      rendered.push(title);
      return <span>{title}</span>;
    }
    const render = (bank: StudyNoteBank, scope: PracticeScope) => act(() => {
      root.render(<PracticeScopeContext.Provider value={scope}><Reader bank={bank} /></PracticeScopeContext.Provider>);
    });

    try {
      saveStudyNote(firstBank.id, notes, 'account:a');
      render(firstBank, 'account:a');
      expect(container.textContent).toBe('积分');
      rendered.length = 0;
      render(firstBank, 'account:b');
      expect(rendered).toEqual(['未绑定']);
      act(() => { saveStudyNote(firstBank.id, { ...notes, title: '账号 B' }, 'account:b'); });
      expect(container.textContent).toBe('账号 B');
      render(secondBank, 'account:b');
      expect(container.textContent).toBe('未绑定');

      const key = practiceStorageKey(`${STUDY_NOTES_STORAGE_KEY}:other`, 'account:b');
      act(() => {
        localStorage.setItem(key, JSON.stringify({ ...notes, title: '另一个标签页', bankId: 'other', updatedAt: 42 }));
        window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage }));
      });
      expect(container.textContent).toBe('另一个标签页');
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  });
});
