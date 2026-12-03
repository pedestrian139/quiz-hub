import { accountIdFromScope, isAccountPracticeScope, type AccountPracticeScope, type PracticeScope } from '../core/practiceScope';
import { listAccountStudyNoteIds, readAccountStudyNote, writeAccountStudyNote } from '../features/study-notes/studyNotesSyncStorage';
import { getDatabaseClient, isDatabaseConfigured } from './db/client';

interface CloudStudyNote {
  user_id: string;
  bank_id: string;
  title: string;
  content: string;
  updated_at: string;
}

const TABLE = 'study_notes';
const COLUMNS = 'user_id,bank_id,title,content,updated_at';
const PAGE_SIZE = 100;
const DEBOUNCE_MS = 450;

class StudyNotesTableUnavailable extends Error {}

function assertResponse({ error, status }: { error: { code: string; message: string } | null; status: number }): void {
  if (!error) return;
  if (status === 404 || error.code === '42P01' || error.code === 'PGRST205') {
    throw new StudyNotesTableUnavailable();
  }
  throw new Error(error.message, { cause: error });
}

function applyCloudNote(scope: AccountPracticeScope, note: CloudStudyNote): void {
  const updatedAt = Date.parse(note.updated_at);
  if (!note.bank_id || !note.title.trim() || !note.content.trim() || !Number.isFinite(updatedAt)) return;
  const local = readAccountStudyNote(scope, note.bank_id);
  if (local && (local.updatedAt > updatedAt || (local.updatedAt === updatedAt &&
      local.title === note.title && local.markdown === note.content))) return;
  writeAccountStudyNote(scope, {
    bankId: note.bank_id,
    title: note.title,
    markdown: note.content,
    sourceType: 'manual_import',
    updatedAt,
  });
}

export function createStudyNotesSync(scope: PracticeScope, onChange?: () => void) {
  const accountScope = isAccountPracticeScope(scope) ? scope : null;
  const userId = accountIdFromScope(scope);
  const controller = new AbortController();
  const { signal } = controller;
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let operation = Promise.resolve();
  let tableUnavailable = false;
  let warned = false;
  let failed = false;

  function cancelTimer(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function run(refresh: boolean): Promise<void> {
    cancelTimer();
    operation = operation.then(async () => {
      if (!accountScope || !userId || signal.aborted || !isDatabaseConfigured() ||
          (!refresh && (tableUnavailable || pending.size === 0))) return;
      try {
        const client = getDatabaseClient();
        const auth = await client?.auth.getSession();
        if (signal.aborted) return;
        if (auth?.error) throw auth.error;
        if (auth?.data.session?.user.id !== userId) return;

        if (refresh) {
          const cloudVersions = new Map<string, number>();
          for (let offset = 0; ; offset += PAGE_SIZE) {
            const response = await client.from(TABLE).select(COLUMNS).eq('user_id', userId)
              .order('bank_id').range(offset, offset + PAGE_SIZE - 1).abortSignal(signal);
            if (signal.aborted) return;
            assertResponse(response);
            const rows = (response.data ?? []) as CloudStudyNote[];
            for (const row of rows) {
              if (row.user_id !== userId) continue;
              applyCloudNote(accountScope, row);
              const version = Date.parse(row.updated_at);
              cloudVersions.set(row.bank_id, version);
              const local = readAccountStudyNote(accountScope, row.bank_id);
              if (local && local.updatedAt <= version) pending.delete(row.bank_id);
            }
            if (rows.length < PAGE_SIZE) break;
          }
          tableUnavailable = false;
          for (const bankId of listAccountStudyNoteIds(accountScope)) {
            const local = readAccountStudyNote(accountScope, bankId);
            if (local && local.updatedAt > (cloudVersions.get(bankId) ?? -Infinity)) pending.add(bankId);
          }
        }

        const queued = [...pending];
        for (let offset = 0; offset < queued.length; offset += PAGE_SIZE) {
          const rows: CloudStudyNote[] = [];
          for (const bankId of queued.slice(offset, offset + PAGE_SIZE)) {
            const local = readAccountStudyNote(accountScope, bankId);
            if (local) rows.push({
              user_id: userId, bank_id: bankId, title: local.title, content: local.markdown,
              updated_at: new Date(local.updatedAt).toISOString(),
            });
            else pending.delete(bankId);
          }
          if (!rows.length) continue;
          const response = await client.from(TABLE).upsert(rows, { onConflict: 'user_id,bank_id', defaultToNull: false })
            .select(COLUMNS).abortSignal(signal);
          if (signal.aborted) return;
          assertResponse(response);
          const savedRows = (response.data ?? []) as CloudStudyNote[];
          if (savedRows.length !== rows.length) throw new Error('部分知识点手册写入未得到云端确认。');
          for (const row of savedRows) {
            if (row.user_id !== userId) continue;
            applyCloudNote(accountScope, row);
            const current = readAccountStudyNote(accountScope, row.bank_id);
            if (current && current.updatedAt <= Date.parse(row.updated_at)) pending.delete(row.bank_id);
          }
        }
        failed = false;
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof StudyNotesTableUnavailable) {
          tableUnavailable = true;
          pending.clear();
          failed = false;
          if (!warned) console.warn('QuizHub: Supabase study_notes 表尚不可用。知识点手册保留在本机，执行迁移后可点「立即同步」。');
          warned = true;
        } else {
          failed = true;
        }
      } finally {
        if (!signal.aborted) onChange?.();
      }
    });
    return operation;
  }

  return {
    refresh: () => run(true),
    flush: () => run(false),
    state: () => ({ pendingCount: pending.size, failed }),
    queueSave(bankId: string) {
      if (!accountScope || !bankId || signal.aborted || tableUnavailable || !isDatabaseConfigured()) return;
      pending.add(bankId);
      cancelTimer();
      timer = setTimeout(() => { void run(false); }, DEBOUNCE_MS);
      onChange?.();
    },
    close() {
      controller.abort();
      cancelTimer();
      pending.clear();
    },
  };
}
