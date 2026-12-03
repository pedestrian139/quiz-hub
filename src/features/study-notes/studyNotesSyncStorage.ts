import { practiceStorageKey, type AccountPracticeScope } from '../../core/practiceScope';
import type { StudyNoteDocument } from '../../core/studyNotesParser';

type StoredStudyNote = Omit<StudyNoteDocument, 'outline'>;
// Match useStudyNotes without loading the Markdown parser in the app shell.
const prefix = 'quizhub:study-notes:v1:';

function noteKey(scope: AccountPracticeScope, bankId: string): string {
  return practiceStorageKey(`${prefix}${encodeURIComponent(bankId)}`, scope);
}

export function readAccountStudyNote(scope: AccountPracticeScope, bankId: string): StoredStudyNote | null {
  try {
    const note: Partial<StoredStudyNote> | null = JSON.parse(localStorage.getItem(noteKey(scope, bankId)) ?? 'null');
    if (note?.bankId === bankId && typeof note.title === 'string' && note.title.trim() &&
        typeof note.markdown === 'string' && note.markdown.trim() && typeof note.updatedAt === 'number' &&
        Number.isFinite(new Date(note.updatedAt).getTime()) &&
        (note.sourceType === 'manual_import' || note.sourceType === 'ai_synthesized' || note.sourceType === 'legacy_builtin')) {
      return note as StoredStudyNote;
    }
  } catch {
    // Ignore malformed or unavailable browser records.
  }
  return null;
}

export function listAccountStudyNoteIds(scope: AccountPracticeScope): string[] {
  const suffix = `:${scope}`;
  const bankIds: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix) || !key.endsWith(suffix)) continue;
    try {
      const bankId = decodeURIComponent(key.slice(prefix.length, -suffix.length));
      if (bankId) bankIds.push(bankId);
    } catch {
      // Unrecognized keys do not belong to the note storage format.
    }
  }
  return bankIds;
}

export function writeAccountStudyNote(scope: AccountPracticeScope, note: StoredStudyNote): void {
  const { bankId, title, markdown, sourceType, updatedAt } = note;
  const key = noteKey(scope, bankId);
  localStorage.setItem(key, JSON.stringify({ bankId, title, markdown, sourceType, updatedAt }));
  window.dispatchEvent(new CustomEvent('quizhub:study-note-changed', { detail: key }));
}
