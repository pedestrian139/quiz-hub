import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { exportStoreJson, importStoreJson } from '../../core/storage';
import type { UserStore } from '../../types/quiz';
import { FluidDrawer, FluidSegment, FluidSegmented } from '../motion';
import { registerLiquidFilter } from '../motion/liquidGlassFilter';
import type { Route } from '../../router/useHashRoute';
import { ROUTE_HASH } from '../../router/useHashRoute';
import { useTheme, type ThemePreference } from '../../hooks/useTheme';
import type { ImportModalTab } from '../../utils/BankLibraryContext';
import { isApiConfigReady, type ApiConfig } from '../../services/apiConfig';
import { isAuthConfigured, logout, resumeGuestUpgrade, syncLocalData } from '../../services/authService';
import { hydrateAccountFromCloud, retryCloudSync, useCloudSyncState } from '../../services/cloudSync';
import { openAuthModal, refreshAuthIdentity, useAuthUiState, type AuthModalMode } from '../Auth/authState';
import { Icon, type IconName } from '../ui/Icons';
import './RightSidebar.css';

interface NavItem {
  route: Route;
  label: string;
  icon: IconName;
}

const NAV_ITEMS: NavItem[] = [
  { route: 'hub', label: '复习中心', icon: 'home' },
  { route: 'quiz', label: '刷题工具', icon: 'pen' },
  { route: 'wrong', label: '错题本', icon: 'bookX' },
  { route: 'fav', label: '收藏夹', icon: 'star' },
  { route: 'notes', label: '知识点手册', icon: 'book' },
];

const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  shortLabel: string;
  icon: IconName;
}> = [
  { value: 'system', label: '跟随系统主题', shortLabel: '系统', icon: 'monitor' },
  { value: 'light', label: '浅色主题', shortLabel: '浅色', icon: 'sun' },
  { value: 'dark', label: '深色主题', shortLabel: '深色', icon: 'moon' },
];

interface BankProgress {
  id: string;
  name: string;
  practiced: number;
  total: number;
}

interface SidebarBankCardProps {
  bank: BankProgress;
  banks?: readonly BankProgress[];
  onSwitchBank?: (bankId: string) => void;
  onImport: () => void;
}

function SidebarBankCard({ bank, banks, onSwitchBank, onImport }: SidebarBankCardProps) {
  const [expanded, setExpanded] = useState(false);
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const pickerId = `sidebar-bank-picker-${safeId}`;
  const filterId = `lg-sidebar-pop-${safeId}`;
  const cardRef = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const canSwitch = Boolean(banks && onSwitchBank);

  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (event: PointerEvent) => {
      if (cardRef.current && !cardRef.current.contains(event.target as Node)) {
        setExpanded(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setExpanded(false);
        toggle.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [expanded]);

  useLayoutEffect(() => {
    if (!expanded) return;
    const popEl = popRef.current;
    if (!popEl) return;
    const handle = registerLiquidFilter(filterId);
    const sync = () => {
      const w = popEl.offsetWidth;
      const h = popEl.offsetHeight;
      if (w > 1 && h > 1) handle.update(w, h, 20, 24);
    };
    sync();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : undefined;
    observer?.observe(popEl);
    return () => {
      observer?.disconnect();
      handle.dispose();
    };
  }, [expanded, filterId, banks?.length]);

  function chooseBank(bankId: string) {
    setExpanded(false);
    toggle.current?.focus({ preventScroll: true });
    if (bankId !== bank.id) onSwitchBank?.(bankId);
  }

  return (
    <div ref={cardRef} className="right-sidebar__progress" data-testid="sidebar-bank-progress" data-open={expanded}>
      {canSwitch ? (
        <button ref={toggle} type="button" className="right-sidebar__bank-toggle" data-testid="sidebar-bank-switcher"
          aria-expanded={expanded} aria-controls={pickerId} onClick={() => setExpanded((value) => !value)}>
          <strong title={bank.name}>{bank.name}</strong>
          <span className="right-sidebar__bank-pill soft-control-pill">
            切换 <Icon name="chevronDown" className="liquid-chevron" size={13} />
          </span>
        </button>
      ) : <strong>{bank.name}</strong>}
      <span>已练 {bank.practiced} / {bank.total} 题</span>
      <div role="progressbar" aria-label="当前题库进度" aria-valuemin={0} aria-valuemax={Math.max(1, bank.total)} aria-valuenow={bank.practiced}>
        <span style={{ width: bank.total ? `${Math.min(100, bank.practiced / bank.total * 100)}%` : '0%' }} />
      </div>

      {canSwitch && expanded && (
        <div ref={popRef} className="right-sidebar__bank-popover" data-expanded="true">
          <div className="liquid-pop__glass" aria-hidden="true" />
          <div
            className="liquid-pop__refract"
            aria-hidden="true"
            style={{
              WebkitBackdropFilter: `url(#${filterId})`,
              backdropFilter: `url(#${filterId})`,
            }}
          />
          <ul id={pickerId} className="right-sidebar__bank-list" aria-label="可切换题库" data-testid="sidebar-bank-switcher-list">
            {banks?.map((option, idx) => (
              <li key={option.id}>
                <button
                  type="button"
                  className="right-sidebar__bank-option"
                  data-testid={`sidebar-bank-option-${option.id}`}
                  aria-current={option.id === bank.id ? true : undefined}
                  style={{ '--stagger-i': idx } as CSSProperties}
                  onClick={() => chooseBank(option.id)}
                >
                  <span className="right-sidebar__bank-option-label">
                    <strong>{option.name}</strong>
                    <small>已练 {option.practiced} / {option.total} 题</small>
                  </span>
                  {option.id === bank.id && <Icon name="check" size={17} />}
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                className="right-sidebar__bank-import"
                data-testid="sidebar-bank-import"
                style={{ '--stagger-i': banks?.length ?? 0 } as CSSProperties}
                onClick={onImport}
              >
                <span aria-hidden="true">+</span> 导入新题库
              </button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}

export interface RightSidebarProps {
  open: boolean;
  onClose: () => void;
  route: Route;
  wrongCount: number;
  favCount: number;
  onNavClick: (route: Route) => void;
  onOpenImport: (tab?: ImportModalTab) => void;
  apiConfig: ApiConfig;
  onOpenApiSettings: () => void;
  bank?: BankProgress & { store: UserStore };
  banks?: readonly BankProgress[];
  onSwitchBank?: (bankId: string) => void;
  onImportProgress?: (bankId: string, store: UserStore) => void;
  onClearProgress?: (bankId: string) => void;
  isMobile?: boolean;
}

export function RightSidebar({
  open,
  onClose,
  route,
  wrongCount,
  favCount,
  onNavClick,
  onOpenImport,
  apiConfig,
  onOpenApiSettings,
  bank,
  banks,
  onSwitchBank,
  onImportProgress,
  onClearProgress,
  isMobile = false,
}: RightSidebarProps) {
  const { theme, setTheme } = useTheme();
  const { user, migrationStatus } = useAuthUiState();
  const cloudSync = useCloudSyncState();

  const [accountExpanded, setAccountExpanded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const [progressMessage, setProgressMessage] = useState<{ text: string; error: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const currentBankId = useRef(bank?.id);
  const importAttempt = useRef(0);
  const restoreFocus = useRef(true);
  currentBankId.current = bank?.id;

  useEffect(() => () => { importAttempt.current += 1; }, []);
  useEffect(() => {
    if (!open) {
      setAccountExpanded(false);
      setProgressMessage(null);
      importAttempt.current += 1;
    }
  }, [open]);

  function dismiss(focus = true) {
    restoreFocus.current = focus;
    onClose();
  }

  function showAuth(mode: AuthModalMode) {
    // Preserve a return target that survives after the drawer leaves the DOM.
    document.querySelector<HTMLElement>('[data-testid="right-sidebar-toggle"]')?.focus({ preventScroll: true });
    dismiss(false);
    openAuthModal(mode);
  }
  useEffect(() => {
    setAccountError(null);
    if (!user || user.isGuest) {
      setAccountExpanded(false);
    }
  }, [user?.id, user?.isGuest]);

  const apiReady = isApiConfigReady(apiConfig);
  const configured = isAuthConfigured();
  const avatarInitial = user?.nickname ? user.nickname.slice(0, 1).toUpperCase() : 'U';
  const boundAccountValue = user?.email ?? '';
  const sameCloudAccount = Boolean(user && !user.isGuest && cloudSync.accountId === user.id);
  const showCloudBusy = sameCloudAccount && (cloudSync.status === 'hydrating' || cloudSync.status === 'syncing');
  const showCloudProblem = sameCloudAccount && (cloudSync.status === 'error' || cloudSync.status === 'conflict');
  const syncLabel = syncing
    ? '正在同步本机进度'
    : migrationStatus === 'pending'
      ? '同步待重试'
      : migrationStatus === 'conflict'
        ? '部分本机数据与云端冲突'
        : showCloudProblem
          ? cloudSync.status === 'conflict'
            ? '云端数据冲突'
            : '云端同步失败'
          : showCloudBusy
            ? '正在同步云端数据…'
            : migrationStatus === 'synced'
              ? '游客数据已同步'
              : '云端已同步';

  const badgeFor = (r: Route): number => (r === 'wrong' ? wrongCount : r === 'fav' ? favCount : 0);

  const handleSync = async (includeGuest = false) => {
    setSyncing(true);
    setAccountError(null);
    try {
      if (migrationStatus === 'pending' || migrationStatus === 'conflict') {
        await resumeGuestUpgrade();
        if (user && !user.isGuest) await hydrateAccountFromCloud(user.id, { force: true });
      } else if (
        !includeGuest &&
        user &&
        !user.isGuest &&
        cloudSync.accountId === user.id &&
        (cloudSync.status === 'error' || cloudSync.status === 'conflict' || cloudSync.pendingCount > 0)
      ) {
        await retryCloudSync(user.id);
      } else {
        await syncLocalData({ includeGuest });
        if (user && !user.isGuest) await hydrateAccountFromCloud(user.id, { force: true });
      }
    } catch {
      setAccountError('同步未完成，请稍后重试。');
    } finally {
      setSyncing(false);
    }
  };

  const handleRetryCloud = async () => {
    if (!user || user.isGuest) return;
    setSyncing(true);
    setAccountError(null);
    try {
      await retryCloudSync(user.id);
    } catch {
      setAccountError('云端同步重试失败，请稍后重试。');
    } finally {
      setSyncing(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      await refreshAuthIdentity();
      setAccountExpanded(false);
    } catch {
      setAccountError('退出登录失败，请稍后重试。');
    }
  };

  function downloadProgress() {
    if (!bank) return;
    const url = URL.createObjectURL(new Blob([exportStoreJson(bank.store)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.download = 'quizhub-backup.json';
    link.href = url;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setProgressMessage({ text: '进度备份已导出。', error: false });
  }

  async function importProgress(file: File) {
    if (!bank || !onImportProgress) return;
    const attempt = ++importAttempt.current;
    setProgressMessage(null);
    try {
      const result = importStoreJson(await file.text());
      if (attempt !== importAttempt.current || currentBankId.current !== bank.id) return;
      if (!result.ok) {
        setProgressMessage({ text: '导入失败：' + result.error, error: true });
        return;
      }
      onImportProgress(bank.id, result.store);
      setProgressMessage({ text: '题库进度已恢复。', error: false });
    } catch {
      if (attempt === importAttempt.current) setProgressMessage({ text: '无法读取进度备份，请重试。', error: true });
    }
  }

  return (
    <FluidDrawer open={open} label="个人与工具菜单" onClose={() => dismiss()} restoreFocus={() => restoreFocus.current}>
        <div className="right-sidebar__head">
          <span className="right-sidebar__title">个人与工具</span>
          <button
            data-sidebar-autofocus
            type="button"
            className="right-sidebar__close"
            data-testid="right-sidebar-close"
            aria-label="关闭菜单"
            onClick={() => dismiss()}
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="right-sidebar__body">
          <section className="right-sidebar__section right-sidebar__account" aria-label="账户与云端同步">
            {user === null && (
              <div className="right-sidebar__account-card">
                <div className="right-sidebar__sync-row">
                  <span className="right-sidebar__dot" aria-hidden="true" />
                  <span>本地游客</span>
                </div>
                <button
                  type="button"
                  className="auth-btn auth-btn--primary right-sidebar__auth-primary"
                  data-testid="auth-open-btn"
                  data-auth-dialog-trigger
                  onClick={() => showAuth('login')}
                >
                  <Icon name="shield" size={15} />
                  <span>{configured ? '登录同步' : '游客入口'}</span>
                </button>
              </div>
            )}

            {user !== null && user.isGuest && (
              <div className="right-sidebar__account-card">
                <div className="right-sidebar__sync-row">
                  <span className="right-sidebar__dot right-sidebar__dot--warn" aria-hidden="true" />
                  <span>本地游客</span>
                </div>
                <button
                  type="button"
                  className="right-sidebar__guest-btn"
                  data-testid="auth-guest-mode-btn"
                  data-auth-dialog-trigger
                  onClick={() => showAuth('upgrade')}
                >
                  <Icon name="shield" size={15} />
                  <span>登录同步</span>
                  {configured && <span className="right-sidebar__guest-cta">绑定账号</span>}
                </button>
              </div>
            )}

            {user !== null && !user.isGuest && (
              <div className="right-sidebar__account-card">
                <div className="right-sidebar__sync-row">
                  <span
                    className={`right-sidebar__dot ${
                      showCloudProblem
                        ? 'right-sidebar__dot--bad'
                        : showCloudBusy
                          ? 'right-sidebar__dot--warn'
                          : 'right-sidebar__dot--ok'
                    }`}
                    aria-hidden="true"
                  />
                  <span data-testid="auth-sync-status" role="status">
                    {syncLabel}
                  </span>
                  {showCloudProblem && !migrationStatus?.match(/pending|conflict/) && (
                    <button
                      type="button"
                      className="right-sidebar__inline-retry"
                      data-testid="auth-cloud-retry-btn"
                      disabled={syncing}
                      onClick={() => {
                        void handleRetryCloud();
                      }}
                    >
                      重试
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="right-sidebar__user-btn"
                  data-testid="user-menu-trigger"
                  data-auth-dialog-trigger
                  aria-expanded={accountExpanded}
                  onClick={() => setAccountExpanded((prev) => !prev)}
                >
                  <span className="right-sidebar__avatar" aria-hidden="true">
                    {avatarInitial}
                  </span>
                  <span className="right-sidebar__user-name">{user.nickname}</span>
                  <span className="right-sidebar__chevron" aria-hidden="true">
                    <Icon name={accountExpanded ? 'chevronUp' : 'chevronDown'} size={15} />
                  </span>
                </button>

                <p className="right-sidebar__identity-email">{boundAccountValue}</p>
                <button type="button" className="right-sidebar__account-action" data-testid="auth-sync-btn" disabled={syncing} onClick={() => { void handleSync(); }}>
                  {migrationStatus === 'pending' || migrationStatus === 'conflict' ? '重试同步' : '立即同步'}
                </button>
                {accountError && <p role="alert" className="right-sidebar__account-alert">{accountError}</p>}
                {accountExpanded && (
                  <div className="right-sidebar__account-panel" data-testid="user-menu-popover">
                    <div className="right-sidebar__bound-row">
                      <span className="right-sidebar__bound-badge">已绑定</span>
                      <span className="right-sidebar__bound-email" data-testid="user-menu-bound-account">
                        {boundAccountValue}
                      </span>
                    </div>
                    {migrationStatus !== 'pending' && migrationStatus !== 'conflict' && (
                      <button
                        type="button"
                        className="right-sidebar__account-action"
                        data-testid="auth-claim-guest-btn"
                        disabled={syncing}
                        onClick={() => {
                          void handleSync(true);
                        }}
                      >
                        导入此浏览器的游客数据
                      </button>
                    )}
                    <button
                      type="button"
                      className="right-sidebar__account-action"
                      data-testid="auth-switch-account-btn"
                      onClick={() => showAuth('login')}
                    >
                      切换账号
                    </button>
                  </div>
                )}
              </div>
            )}
            {bank && (
              <SidebarBankCard bank={bank} banks={banks} onSwitchBank={onSwitchBank && ((bankId) => {
                setProgressMessage(null);
                onSwitchBank(bankId);
              })} onImport={() => {
                dismiss(false);
                onOpenImport('import');
              }} />
            )}
          </section>
          {isMobile && <section className="right-sidebar__section right-sidebar__mobile-nav" aria-label="页面导航">
            <nav className="right-sidebar__nav" aria-label="主导航">
              {NAV_ITEMS.map((item) => {
                const active = item.route === route;
                const badge = badgeFor(item.route);
                return (
                  <a
                    key={item.route}
                    href={ROUTE_HASH[item.route]}
                    data-testid={`nav-${item.route}`}
                    className={`right-sidebar__nav-item${active ? ' is-active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                    aria-label={item.label}
                    onClick={(event) => {
                      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                        return;
                      }
                      event.preventDefault();
                      onNavClick(item.route);
                      dismiss();
                    }}
                  >
                    <span className="right-sidebar__nav-icon" aria-hidden="true">
                      <Icon name={item.icon} size={17} />
                    </span>
                    <span className="right-sidebar__nav-label">{item.label}</span>
                    {badge > 0 && (
                      <span className="right-sidebar__badge" aria-hidden="true">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </a>
                );
              })}

            </nav>
          </section>}

          <section className="right-sidebar__section" aria-label="题库与进度">
            <h2 className="right-sidebar__section-title">题库与进度</h2>
            <button type="button" className="right-sidebar__tool-item" data-testid="sidebar-open-import" onClick={() => { dismiss(false); onOpenImport("import"); }}>
              <Icon name="layers" size={17} />AI 洗题导入 / 题库管理
            </button>
            <button type="button" className="right-sidebar__tool-item" data-testid="btn-export-json" disabled={!bank} onClick={downloadProgress}>
              <Icon name="download" size={17} />导出当前题库进度
            </button>
            <button type="button" className="right-sidebar__tool-item" data-testid="btn-import-json" disabled={!bank || !onImportProgress} onClick={() => fileInput.current?.click()}>
              <Icon name="upload" size={17} />导入进度备份
            </button>
            <input type="file" ref={fileInput} hidden accept=".json,application/json" data-testid="input-import-file" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void importProgress(file);
            }} />
            <button type="button" className="right-sidebar__tool-item right-sidebar__danger" data-testid="btn-reset-store" disabled={!bank || !onClearProgress} onClick={() => {
              if (!bank) return;
              dismiss(false);
              onClearProgress?.(bank.id);
            }}>
              <Icon name="trash" size={17} />清空当前题库记录
            </button>
            {progressMessage && <p role={progressMessage.error ? "alert" : "status"} className={progressMessage.error ? "right-sidebar__account-alert" : "right-sidebar__progress-message"}>{progressMessage.text}</p>}
          </section>
          <section className="right-sidebar__section" aria-label="工具与外观">
            <button
              type="button"
              data-testid="btn-api-settings"
              data-configured={apiReady ? 'true' : 'false'}
              className="right-sidebar__tool-item"
              aria-label="API 设置"
              onClick={() => {
                dismiss(false);
                onOpenApiSettings();
              }}
            >
              <span className="right-sidebar__nav-icon" aria-hidden="true">
                <Icon name="settings" size={17} />
              </span>
              <span className="right-sidebar__tool-text">
                <span className="right-sidebar__tool-title">AI 接口与模型设置</span>
                <span className="right-sidebar__tool-sub">
                  {apiReady ? `${apiConfig.model}` : '未配置'}
                </span>
              </span>
              <span className="right-sidebar__chevron" aria-hidden="true">
                <Icon name="chevronRight" size={15} />
              </span>
            </button>

            <div className="right-sidebar__theme-wrap">
              <span className="right-sidebar__theme-label">外观模式</span>
              <div
                className="theme-toggle right-sidebar__theme-group"
                role="group"
                aria-label="主题模式切换"
                data-testid="theme-toggle"
              >
                <FluidSegmented id="drawer-theme-toggle">
                {THEME_OPTIONS.map((opt) => {
                  const active = theme === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`theme-option-${opt.value}`}
                      className={`right-sidebar__theme-btn fluid-segment-host${active ? ' is-active' : ''}`}
                      aria-label={opt.label}
                      aria-pressed={active ? 'true' : 'false'}
                      title={opt.label}
                      onClick={() => setTheme(opt.value)}
                    >
                      {active && <FluidSegment layoutId="drawer-theme-pill" />}
                      <Icon name={opt.icon} size={14} strokeWidth={1.75} />
                      <span>{opt.shortLabel}</span>
                    </button>
                  );
                })}
                </FluidSegmented>
              </div>
            </div>
          </section>

          {user && !user.isGuest && (
            <button type="button" className="right-sidebar__account-action right-sidebar__account-action--danger" data-testid="auth-logout-btn" onClick={() => { void handleLogout(); }}>
              退出登录
            </button>
          )}
        </div>
    </FluidDrawer>
  );
}
