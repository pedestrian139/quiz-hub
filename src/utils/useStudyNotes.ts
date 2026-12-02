import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { LEGACY_GUEST_SCOPE, practiceStorageKey, type PracticeScope } from '../core/practiceScope';
import {
  createLegacyStudyNote,
  extractStudyNoteOutline,
  normalizeStudyNoteMarkdown,
  type StudyNoteDocument,
} from '../core/studyNotesParser';
import { usePracticeScope } from '../hooks/practiceScope';
import { BUILTIN_AI_BANK_ID, type BankRecord } from './quizImportTypes';

export const STUDY_NOTES_STORAGE_KEY = 'quizhub:study-notes:v1';
const STUDY_NOTE_CHANGED_EVENT = 'quizhub:study-note-changed';

export type StudyNoteBank = Pick<BankRecord, 'id' | 'name' | 'builtin'>;
export type StudyNoteInput = Pick<StudyNoteDocument, 'title' | 'markdown' | 'sourceType'>;
type StoredStudyNote = Omit<StudyNoteDocument, 'outline'>;

function storageKey(bankId: string, scope: PracticeScope): string {
  return practiceStorageKey(`${STUDY_NOTES_STORAGE_KEY}:${encodeURIComponent(bankId)}`, scope);
}

function readRaw(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(key: string, record: StoredStudyNote | null): void {
  try {
    globalThis.localStorage.setItem(key, JSON.stringify(record));
  } catch (error) {
    throw new Error('无法保存知识点手册，请检查浏览器的本地存储权限或剩余空间。', { cause: error });
  }
  globalThis.window?.dispatchEvent(new CustomEvent(STUDY_NOTE_CHANGED_EVENT, { detail: key }));
}

function readDocument(raw: string, bankId: string): StudyNoteDocument | null {
  try {
    const record: Partial<StoredStudyNote> | null = JSON.parse(raw);
    if (
      record?.bankId !== bankId ||
      typeof record.title !== 'string' ||
      typeof record.markdown !== 'string' ||
      typeof record.updatedAt !== 'number' || !Number.isFinite(record.updatedAt) ||
      (record.sourceType !== 'manual_import' && record.sourceType !== 'ai_synthesized' && record.sourceType !== 'legacy_builtin')
    ) return null;

    const markdown = normalizeStudyNoteMarkdown(record.markdown);
    if (!record.title.trim() || !markdown) return null;
    return {
      bankId,
      title: record.title,
      markdown,
      updatedAt: record.updatedAt,
      sourceType: record.sourceType,
      outline: extractStudyNoteOutline(markdown),
    };
  } catch {
    return null;
  }
}

function isLegacyBank({ id, name, builtin }: StudyNoteBank): boolean {
  return id === BUILTIN_AI_BANK_ID || (builtin && /^(?:《人工智能导论》|人工智能导论)$/.test(name.trim()));
}

function persistLegacyIfUnbound(key: string, { outline: _outline, ...record }: StudyNoteDocument): void {
  if (readRaw(key) !== null) return;
  try {
    writeRaw(key, record);
  } catch {
    // The bundled manual remains readable when storage is unavailable.
  }
}

export function loadStudyNote(bank: StudyNoteBank, scope: PracticeScope = LEGACY_GUEST_SCOPE): StudyNoteDocument | null {
  const key = storageKey(bank.id, scope);
  const raw = readRaw(key);
  if (raw !== null) return readDocument(raw, bank.id);
  if (!isLegacyBank(bank)) return null;
  const document = createLegacyStudyNote(bank.id);
  persistLegacyIfUnbound(key, document);
  return document;
}

export function saveStudyNote(
  bankId: string,
  input: StudyNoteInput,
  scope: PracticeScope = LEGACY_GUEST_SCOPE,
): StudyNoteDocument {
  const title = input.title.replace(/\s+/g, ' ').trim();
  const markdown = normalizeStudyNoteMarkdown(input.markdown);
  if (!bankId.trim() || !title || !markdown) throw new Error('请提供目标题库、手册标题和正文。');
  const record = { bankId, title, markdown, sourceType: input.sourceType, updatedAt: Date.now() };
  const outline = extractStudyNoteOutline(markdown);
  writeRaw(storageKey(bankId, scope), record);
  return { ...record, outline };
}

export function removeStudyNote(bankId: string, scope: PracticeScope = LEGACY_GUEST_SCOPE): void {
  // A null record also remembers that the user removed an imported legacy manual.
  writeRaw(storageKey(bankId, scope), null);
}

export function useStudyNotes(bank: StudyNoteBank, scopeOverride?: PracticeScope) {
  const contextScope = usePracticeScope();
  const scope = scopeOverride ?? contextScope;
  const { id: bankId } = bank;
  const key = storageKey(bankId, scope);
  const legacy = isLegacyBank(bank);
  const subscribe = useCallback((notify: () => void) => {
    function onChange(event: Event) {
      if ((event as CustomEvent<string>).detail === key) notify();
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === key) notify();
    }
    window.addEventListener(STUDY_NOTE_CHANGED_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(STUDY_NOTE_CHANGED_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [key]);
  const getSnapshot = useCallback(() => readRaw(key), [key]);
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => null);
  const document = useMemo(() => {
    if (raw !== null) return readDocument(raw, bankId);
    return legacy ? createLegacyStudyNote(bankId) : null;
  }, [raw, bankId, legacy]);
  useEffect(() => {
    if (raw === null && document) persistLegacyIfUnbound(key, document);
  }, [raw, document, key]);

  const save = useCallback((input: StudyNoteInput) => saveStudyNote(bankId, input, scope), [bankId, scope]);
  const remove = useCallback(() => removeStudyNote(bankId, scope), [bankId, scope]);
  return { document, save, remove };
}
