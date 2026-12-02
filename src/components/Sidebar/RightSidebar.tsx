import { useCallback, useEffect, useRef, useState } from 'react';
import type { Route } from '../../router/useHashRoute';
import { ROUTE_HASH } from '../../router/useHashRoute';
import { useTheme, type ThemePreference } from '../../hooks/useTheme';
import type { ImportModalTab } from '../../utils/BankLibraryContext';
import { isApiConfigReady, type ApiConfig } from '../../services';
import { isAuthConfigured, logout, resumeGuestUpgrade, syncLocalData } from '../../services/authService';
import { hydrateAccountFromCloud, retryCloudSync, useCloudSyncState } from '../../services/cloudSync';
import { openAuthModal, refreshAuthIdentity, useAuthUiState } from '../Auth/authState';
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

const DRAWER_CLOSE_DURATION_MS = 180;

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
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

function restoreHeaderToggleFocus(): void {
  if (typeof document === 'undefined') return;
  const trigger = document.querySelector<HTMLElement>('[data-testid="right-sidebar-toggle"]');
  trigger?.focus({ preventScroll: true });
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
}: RightSidebarProps) {
  const { theme, setTheme } = useTheme();
  const { user, migrationStatus } = useAuthUiState();
  const cloudSync = useCloudSyncState();

  const [rendered, setRendered] = useState(open);
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const [accountExpanded, setAccountExpanded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);

  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const enterFrameRef = useRef<number | null>(null);

  const clearMotionTimers = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (enterFrameRef.current !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(enterFrameRef.current);
      enterFrameRef.current = null;
    }
  }, []);

  const finishCloseImmediate = useCallback(
    (restoreFocus = false) => {
      clearMotionTimers();
      setClosing(false);
      setEntered(false);
      setRendered(false);
      setAccountExpanded(false);
      onClose();
      if (restoreFocus) {
        restoreHeaderToggleFocus();
      }
    },
    [clearMotionTimers, onClose],
  );

  const requestClose = useCallback(
    (options?: { immediate?: boolean; restoreFocus?: boolean }) => {
      const immediate = Boolean(options?.immediate) || prefersReducedMotion();
      const restoreFocus = Boolean(options?.restoreFocus);
      if (immediate) {
        finishCloseImmediate(restoreFocus);
        return;
      }
      clearMotionTimers();
      setClosing(true);
      setEntered(false);
      onClose();
      if (restoreFocus) {
        restoreHeaderToggleFocus();
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setClosing(false);
        setRendered(false);
        setAccountExpanded(false);
      }, DRAWER_CLOSE_DURATION_MS);
    },
    [clearMotionTimers, finishCloseImmediate, onClose],
  );

  useEffect(() => {
    if (open) {
      clearMotionTimers();
      setClosing(false);
      setRendered(true);
      if (prefersReducedMotion() || typeof window.requestAnimationFrame !== 'function') {
        setEntered(true);
      } else {
        setEntered(false);
        enterFrameRef.current = window.requestAnimationFrame(() => {
          enterFrameRef.current = null;
          setEntered(true);
        });
      }
      return;
    }

    if (rendered && !closing) {
      finishCloseImmediate(false);
    }
  }, [clearMotionTimers, closing, finishCloseImmediate, open, rendered]);

  useEffect(() => {
    return () => {
      clearMotionTimers();
      if (typeof document !== 'undefined') {
        document.body.style.overflow = '';
      }
    };
  }, [clearMotionTimers]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (open && !closing) {
      document.body.style.overflow = 'hidden';
      const timer = window.setTimeout(() => {
        closeButtonRef.current?.focus({ preventScroll: true });
      }, 0);
      return () => {
        window.clearTimeout(timer);
        document.body.style.overflow = '';
      };
    }
    document.body.style.overflow = '';
    return undefined;
  }, [open, closing]);

  useEffect(() => {
    if (!open || closing) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        requestClose({ restoreFocus: true });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closing, open, requestClose]);

  useEffect(() => {
    setAccountError(null);
    if (!user || user.isGuest) {
      setAccountExpanded(false);
    }
  }, [user?.id, user?.isGuest]);

  if (!rendered) {
    return null;
  }

  const isDialogActive = open && !closing;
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
              : '账号已登录';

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

  return (
    <div
      className={`right-sidebar-layer${entered && !closing ? ' is-open' : ''}${closing ? ' is-closing' : ''}`}
      aria-hidden={isDialogActive ? undefined : 'true'}
    >
      <div
        className="right-sidebar-backdrop"
        data-testid="right-sidebar-backdrop"
        onClick={() => requestClose({ restoreFocus: true })}
      />

      <aside
        id="mobile-right-sidebar"
        data-testid="right-sidebar"
        className="right-sidebar"
        role={isDialogActive ? 'dialog' : undefined}
        aria-modal={isDialogActive ? 'true' : undefined}
        aria-label={isDialogActive ? '导航与账户菜单' : undefined}
      >
        <div className="right-sidebar__head">
          <span className="right-sidebar__title">导航菜单</span>
          <button
            ref={closeButtonRef}
            type="button"
            className="right-sidebar__close"
            data-testid="right-sidebar-close"
            aria-label="关闭菜单"
            onClick={() => requestClose({ restoreFocus: true })}
          >
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="right-sidebar__body">
          {/* 1. Primary Navigation */}
          <section className="right-sidebar__section" aria-label="页面导航">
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
                      requestClose({ immediate: true });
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

              <button
                type="button"
                className="right-sidebar__nav-item right-sidebar__nav-item--btn"
                data-testid="sidebar-open-import"
                onClick={() => {
                  requestClose({ immediate: true });
                  onOpenImport('import');
                }}
              >
                <span className="right-sidebar__nav-icon" aria-hidden="true">
                  <Icon name="layers" size={17} />
                </span>
                <span className="right-sidebar__nav-label">导入与题库管理</span>
                <span className="right-sidebar__chevron" aria-hidden="true">
                  <Icon name="chevronRight" size={15} />
                </span>
              </button>
            </nav>
          </section>

          <div className="right-sidebar__divider" role="separator" />

          {/* 2. Tools & Theme */}
          <section className="right-sidebar__section" aria-label="工具与外观">
            <button
              type="button"
              data-testid="btn-api-settings"
              data-configured={apiReady ? 'true' : 'false'}
              className="right-sidebar__tool-item"
              aria-label="API 设置"
              onClick={() => {
                requestClose({ immediate: true });
                onOpenApiSettings();
              }}
            >
              <span className="right-sidebar__nav-icon" aria-hidden="true">
                <Icon name="settings" size={17} />
              </span>
              <span className="right-sidebar__tool-text">
                <span className="right-sidebar__tool-title">AI 接口配置</span>
                <span className="right-sidebar__tool-sub">
                  {apiReady ? `已配置 · ${apiConfig.model}` : '未配置 API 密钥'}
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
                {THEME_OPTIONS.map((opt) => {
                  const active = theme === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      data-testid={`theme-option-${opt.value}`}
                      className={`right-sidebar__theme-btn${active ? ' is-active' : ''}`}
                      aria-label={opt.label}
                      aria-pressed={active ? 'true' : 'false'}
                      title={opt.label}
                      onClick={() => setTheme(opt.value)}
                    >
                      <Icon name={opt.icon} size={14} strokeWidth={1.75} />
                      <span>{opt.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          <div className="right-sidebar__divider" role="separator" />

          {/* 3. Account & Cloud Sync */}
          <section className="right-sidebar__section right-sidebar__account" aria-label="账户与云端同步">
            {user === null && (
              <div className="right-sidebar__account-card">
                <div className="right-sidebar__sync-row">
                  <span className="right-sidebar__dot" aria-hidden="true" />
                  <span>本地刷题模式</span>
                </div>
                <button
                  type="button"
                  className="auth-btn auth-btn--primary right-sidebar__auth-primary"
                  data-testid="auth-open-btn"
                  data-auth-dialog-trigger
                  onClick={() => {
                    requestClose({ immediate: true });
                    openAuthModal('login');
                  }}
                >
                  <Icon name="shield" size={15} />
                  <span>{configured ? '登录 / 注册' : '游客入口'}</span>
                </button>
              </div>
            )}

            {user !== null && user.isGuest && (
              <div className="right-sidebar__account-card">
                <div className="right-sidebar__sync-row">
                  <span className="right-sidebar__dot right-sidebar__dot--warn" aria-hidden="true" />
                  <span>游客模式 · 数据保存在当前浏览器</span>
                </div>
                <button
                  type="button"
                  className="right-sidebar__guest-btn"
                  data-testid="auth-guest-mode-btn"
                  data-auth-dialog-trigger
                  onClick={() => {
                    requestClose({ immediate: true });
                    openAuthModal('upgrade');
                  }}
                >
                  <Icon name="shield" size={15} />
                  <span>游客模式</span>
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

                {accountExpanded && (
                  <div className="right-sidebar__account-panel" data-testid="user-menu-popover">
                    <div className="right-sidebar__bound-row">
                      <span className="right-sidebar__bound-badge">已绑定</span>
                      <span className="right-sidebar__bound-email" data-testid="user-menu-bound-account">
                        {boundAccountValue}
                      </span>
                    </div>
                    {accountError && (
                      <p role="alert" className="right-sidebar__account-alert">
                        {accountError}
                      </p>
                    )}
                    <button
                      type="button"
                      className="right-sidebar__account-action"
                      data-testid="auth-sync-btn"
                      disabled={syncing}
                      onClick={() => {
                        void handleSync();
                      }}
                    >
                      {migrationStatus === 'pending' || migrationStatus === 'conflict'
                        ? '重试同步'
                        : '同步当前账号进度'}
                    </button>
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
                      onClick={() => {
                        requestClose({ immediate: true });
                        openAuthModal('login');
                      }}
                    >
                      切换账号
                    </button>
                    <button
                      type="button"
                      className="right-sidebar__account-action right-sidebar__account-action--danger"
                      data-testid="auth-logout-btn"
                      onClick={() => {
                        void handleLogout();
                      }}
                    >
                      退出登录
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
