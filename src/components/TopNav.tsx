import type { Route } from '../router/useHashRoute';
import { ROUTE_HASH } from '../router/useHashRoute';
import { useTheme } from '../hooks/useTheme';
import { useAuthUiState } from './Auth/authState';
import { ElasticTabCapsule } from './motion/ElasticTabCapsule';
import { switchTabPanel } from './motion/tabPanelTransition';
import { Icon } from './ui/Icons';
import './TopNav.css';

const NAV_ITEMS = [
  { route: 'hub', label: '复习中心' },
  { route: 'quiz', label: '刷题' },
  { route: 'notes', label: '知识点手册' },
] as const;

interface TopNavProps {
  route: Route;
  wrongCount?: number;
  favCount?: number;
  onNavClick: (route: Route) => void;
  onBack: () => void;
  showBack?: boolean;
  searchOpen: boolean;
  onOpenSearch: () => void;
  isMobile?: boolean;
  sidebarOpen?: boolean;
  onOpenSidebar?: () => void;
}

export function TopNav({
  route, onNavClick, onBack, showBack = route === 'wrong' || route === 'fav',
  searchOpen, onOpenSearch, isMobile = false, sidebarOpen = false, onOpenSidebar,
}: TopNavProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const { user } = useAuthUiState();
  const signedIn = user && !user.isGuest;
  const initial = signedIn && Array.from(user.nickname || user.email || '')[0]?.toUpperCase();
  const shortcut = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl+K';

  return (
    <header className="site-header topnav-shell">
      <div className="topnav-shell__inner">
        <div className="topnav-shell__leading">
          {showBack && (
            <button type="button" className="topnav-shell__back soft-control-pill" data-testid="topnav-back-btn" aria-label="返回上一页" onClick={onBack}>
              <Icon name="chevronLeft" size={18} /><span>返回</span>
            </button>
          )}
          {(!showBack || !isMobile) && <span className="topnav-shell__brand">QuizHub</span>}
        </div>
        {!isMobile && (
          <nav className="topnav-shell__nav elastic-tabs" aria-label="主导航">
            <ElasticTabCapsule selected={route} selector="[aria-current='page']" />
            {NAV_ITEMS.map((item, index) => (
              <a
                key={item.route}
                href={ROUTE_HASH[item.route]}
                data-testid={`nav-${item.route}`}
                className="topnav-shell__tab"
                aria-current={route === item.route ? 'page' : undefined}
                onClick={(event) => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  const from = NAV_ITEMS.findIndex((entry) => entry.route === route);
                  const direction = Math.sign(index - from) as -1 | 0 | 1;
                  switchTabPanel('navigation', direction, () => onNavClick(item.route));
                }}
              >
                {item.label}
              </a>
            ))}
          </nav>
        )}
        <div className="topnav-shell__tools">
          <button type="button" className="topnav-shell__search soft-control-pill" data-testid="global-search-trigger"
            aria-label="搜索题目" aria-keyshortcuts="Meta+K Control+K" aria-haspopup="dialog"
            aria-expanded={searchOpen} aria-controls={searchOpen ? 'spotlight-search' : undefined} onClick={onOpenSearch}
          >
            <Icon name="search" size={17} />
            {!isMobile && <><span>搜索题目…</span><kbd aria-hidden="true">{shortcut}</kbd></>}
          </button>
          {!isMobile && (
            <button type="button" className="topnav-shell__icon soft-control-pill" data-testid="quick-theme-toggle" aria-label="切换深浅模式"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            >
              <Icon name={resolvedTheme === 'dark' ? 'sun' : 'moon'} size={17} />
            </button>
          )}
          <button type="button" className="topnav-shell__icon topnav-shell__avatar soft-control-pill" data-testid="right-sidebar-toggle"
            data-auth-dialog-trigger aria-label="打开个人与工具菜单" aria-haspopup="dialog" aria-expanded={sidebarOpen}
            aria-controls={sidebarOpen ? 'mobile-right-sidebar' : undefined} onClick={onOpenSidebar}
          >
            {initial || <Icon name="user" size={18} />}
          </button>
        </div>
      </div>
    </header>
  );
}
