import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountPracticeScope, LEGACY_GUEST_SCOPE, practiceStorageKey } from '../../src/core/practiceScope';
import { clearCloudSyncSession, getCloudSyncSnapshot, hydrateAccountFromCloud, queueCloudStudyNoteSave, retryCloudSync } from '../../src/services/cloudSync';
import { createStudyNotesSync } from '../../src/services/studyNotesSync';
import { loadStudyNote, saveStudyNote, STUDY_NOTES_STORAGE_KEY } from '../../src/utils/useStudyNotes';

const mock = vi.hoisted(() => ({ getClient: vi.fn(), getSession: vi.fn(), from: vi.fn(), list: vi.fn(), upsert: vi.fn() }));
vi.mock('../../src/services/db/client', () => ({
  getDatabaseClient: mock.getClient,
  isDatabaseConfigured: () => true,
}));
vi.mock('../../src/services/db/cloudData', () => ({
  listCloudBanks: async () => [],
  listCloudProgress: async () => ({}),
  restoreCloudApiConfig: async () => null,
}));

const userId = 'study-user';
const scope = accountPracticeScope(userId);
const otherScope = accountPracticeScope('other-user');
const bank = (id: string) => ({ id, name: id, builtin: false });
const timestamp = (seconds: number) => new Date(seconds * 1000).toISOString();
const remote = (bankId: string, markdown: string, seconds: number) => ({
  user_id: userId, bank_id: bankId, title: bankId, content: markdown, updated_at: timestamp(seconds),
});

function local(id: string, markdown: string, seconds: number, noteScope = scope) {
  const key = practiceStorageKey(`${STUDY_NOTES_STORAGE_KEY}:${encodeURIComponent(id)}`, noteScope);
  localStorage.setItem(key, JSON.stringify({
    bankId: id, title: id, markdown, sourceType: 'manual_import', updatedAt: seconds * 1000,
  }));
}

describe('study notes cloud sync', () => {
  let sync: ReturnType<typeof createStudyNotesSync>;

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mock.getSession.mockResolvedValue({ data: { session: { user: { id: userId } } }, error: null });
    mock.getClient.mockReturnValue({ auth: { getSession: mock.getSession }, from: mock.from });
    mock.from.mockImplementation(() => ({
      select: () => ({ eq: (column: string, value: string) => ({
        order: () => ({ range: () => ({ abortSignal: (signal: AbortSignal) => mock.list(column, value, signal) }) }),
      }) }),
      upsert: (rows: unknown[], options: unknown) => ({
        select: () => ({ abortSignal: (signal: AbortSignal) => mock.upsert(rows, options, signal) }),
      }),
    }));
    mock.list.mockResolvedValue({ data: [], error: null });
    mock.upsert.mockImplementation(async (rows) => ({ data: rows, error: null }));
    sync = createStudyNotesSync(scope);
  });

  afterEach(() => {
    sync.close();
    clearCloudSyncSession();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps guest notes local without contacting Supabase', async () => {
    const guest = createStudyNotesSync(LEGACY_GUEST_SCOPE);
    saveStudyNote('guest-bank', { title: '游客笔记', markdown: '# 测试', sourceType: 'manual_import' }, LEGACY_GUEST_SCOPE);
    guest.queueSave('guest-bank');
    await guest.refresh();
    await guest.flush();
    guest.close();
    expect(mock.getClient).not.toHaveBeenCalled();
    expect(loadStudyNote(bank('guest-bank'), LEGACY_GUEST_SCOPE)?.markdown).toBe('# 测试\n');
  });

  it('merges by timestamp, uploads local-only records and isolates other accounts', async () => {
    local('local:newer', '# 本机更新', 30);
    local('cloud-newer', '# 旧本机笔记', 10);
    local('local-only', '# 仅在本机', 40);
    local('other-account', '# 另一个账号', 99, otherScope);
    mock.list.mockResolvedValue({ data: [
      remote('local:newer', '# 云端旧版本', 20), remote('cloud-newer', '# 云端更新', 25), remote('cloud-only', '# 仅在云端', 50),
    ], error: null });
    const changed = vi.fn();
    window.addEventListener('quizhub:study-note-changed', changed, { once: true });
    await sync.refresh();
    expect(mock.list).toHaveBeenCalledWith('user_id', userId, expect.any(AbortSignal));
    expect(mock.upsert.mock.calls.flatMap(([rows]) => rows)).toEqual(expect.arrayContaining([
      remote('local:newer', '# 本机更新', 30), remote('local-only', '# 仅在本机', 40),
    ]));
    expect(mock.upsert.mock.calls.flatMap(([rows]) => rows)).toHaveLength(2);
    expect(loadStudyNote(bank('cloud-newer'), scope)).toMatchObject({ markdown: '# 云端更新\n', updatedAt: 25000 });
    expect(loadStudyNote(bank('cloud-only'), scope)?.outline[0]?.title).toBe('仅在云端');
    expect(loadStudyNote(bank('other-account'), otherScope)?.markdown).toBe('# 另一个账号\n');
    expect(changed).toHaveBeenCalled();
  });

  it('debounces automatic saves and reconciles the winner returned by an atomic upsert', async () => {
    vi.useFakeTimers();
    local('bank-a', '# 第一次保存', 10);
    sync.queueSave('bank-a');
    local('bank-a', '# 最后一次保存', 20);
    sync.queueSave('bank-a');
    mock.upsert.mockResolvedValue({ data: [remote('bank-a', '# 另一台设备的新笔记', 30)], error: null });
    await vi.advanceTimersByTimeAsync(449);
    expect(mock.upsert).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(mock.upsert).toHaveBeenCalledExactlyOnceWith(
      [remote('bank-a', '# 最后一次保存', 20)],
      { onConflict: 'user_id,bank_id', defaultToNull: false },
      expect.any(AbortSignal),
    );
    expect(loadStudyNote(bank('bank-a'), scope)?.markdown).toBe('# 另一台设备的新笔记\n');
  });

  it.each([
    { error: { code: '42P01' }, status: 400 },
    { error: { code: 'PGRST205' }, status: 400 },
    { error: { code: '' }, status: 404 },
  ])('keeps local notes when the table is missing (%j)', async (response) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    local('bank-a', '# 保留本地', 10);
    mock.list.mockResolvedValue({ data: null, ...response });
    await expect(sync.refresh()).resolves.toBeUndefined();
    sync.queueSave('bank-a');
    await sync.flush();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('study_notes'));
    expect(mock.upsert).not.toHaveBeenCalled();
    expect(loadStudyNote(bank('bank-a'), scope)?.markdown).toBe('# 保留本地\n');

    mock.list.mockResolvedValue({ data: [], error: null });
    await sync.refresh();
    expect(mock.upsert.mock.calls[0]?.[0]).toEqual([remote('bank-a', '# 保留本地', 10)]);
  });

  it('preserves a failed write and retries from the latest local value', async () => {
    local('bank-a', '# 离线编辑', 10);
    sync.queueSave('bank-a');
    mock.upsert.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    await sync.flush();
    expect(sync.state()).toMatchObject({ pendingCount: 1, failed: true });
    expect(loadStudyNote(bank('bank-a'), scope)?.markdown).toBe('# 离线编辑\n');
    local('bank-a', '# 离线后再次编辑', 20);
    await sync.refresh();
    expect(mock.upsert.mock.calls[1]?.[0]).toEqual([remote('bank-a', '# 离线后再次编辑', 20)]);
    expect(sync.state()).toMatchObject({ pendingCount: 0, failed: false });
  });

  it('keeps a newer local edit when an earlier save finishes', async () => {
    let resolveWrite!: (value: unknown) => void;
    mock.upsert.mockImplementationOnce(() => new Promise((resolve) => { resolveWrite = resolve; }));
    local('bank-a', '# 修改一', 10);
    sync.queueSave('bank-a');
    const outgoing = sync.flush();
    await vi.waitFor(() => expect(mock.upsert).toHaveBeenCalledTimes(1));
    local('bank-a', '# 修改二', 20);
    sync.queueSave('bank-a');
    resolveWrite({ data: [remote('bank-a', '# 修改一', 10)], error: null });
    await outgoing;
    expect(loadStudyNote(bank('bank-a'), scope)?.markdown).toBe('# 修改二\n');
    expect(sync.state().pendingCount).toBe(1);
    await sync.flush();
    expect(mock.upsert.mock.calls[1]?.[0]).toEqual([remote('bank-a', '# 修改二', 20)]);
  });

  it('uses the existing account initialization and manual retry entry points', async () => {
    mock.list.mockResolvedValueOnce({ data: [remote('from-login', '# 登录恢复', 10)], error: null });
    await hydrateAccountFromCloud(userId);
    expect(loadStudyNote(bank('from-login'), scope)?.markdown).toBe('# 登录恢复\n');

    const saved = saveStudyNote('from-local', { title: 'from-local', markdown: '# 保存后同步', sourceType: 'manual_import' }, scope);
    queueCloudStudyNoteSave(scope, saved.bankId);
    expect(getCloudSyncSnapshot()).toMatchObject({ pendingCount: 1, status: 'syncing' });
    mock.list.mockResolvedValueOnce({ data: [
      remote('from-login', '# 登录恢复', 10), remote('from-other-device', '# 立即同步恢复', 20),
      { ...remote('from-local', saved.markdown, 0), updated_at: new Date(saved.updatedAt).toISOString() },
    ], error: null });
    await retryCloudSync(userId);
    expect(mock.upsert).toHaveBeenCalledTimes(1);
    expect(loadStudyNote(bank('from-other-device'), scope)?.markdown).toBe('# 立即同步恢复\n');
    expect(getCloudSyncSnapshot()).toMatchObject({ pendingCount: 0, status: 'synced' });
  });

  it('drops late responses after logout and skips cloud calls after an account switch', async () => {
    let resolveList!: (value: unknown) => void;
    mock.list.mockImplementation(() => new Promise((resolve) => { resolveList = resolve; }));
    const loading = sync.refresh();
    await vi.waitFor(() => expect(mock.list).toHaveBeenCalled());
    sync.close();
    resolveList({ data: [remote('bank-a', '# 过期响应', 10)], error: null });
    await loading;
    expect(loadStudyNote(bank('bank-a'), scope)).toBeNull();
    expect(mock.list.mock.calls[0]?.[2].aborted).toBe(true);

    mock.getSession.mockResolvedValue({ data: { session: { user: { id: 'other-user' } } }, error: null });
    const stale = createStudyNotesSync(scope);
    await stale.refresh();
    stale.close();
    expect(mock.from).toHaveBeenCalledTimes(1);
  });
});
