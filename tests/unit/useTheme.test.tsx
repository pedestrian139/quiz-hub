import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TopNav } from '../../src/components/TopNav';
import { RightSidebar } from '../../src/components/Sidebar';
import type { ApiConfig } from '../../src/services';
import {
  THEME_STORAGE_KEY,
  ThemeProvider,
  useTheme,
  type ThemeContextValue,
} from '../../src/hooks/useTheme';

interface MatchMediaMock {
  matches: boolean;
  dispatch: (matches: boolean) => void;
  listenerCount: () => number;
}

function installMatchMediaMock(initialDark = false): MatchMediaMock {
  let currentMatches = initialDark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return currentMatches;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
      if (event === 'change') {
        listeners.add(cb);
      }
    }),
    removeEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
      if (event === 'change') {
        listeners.delete(cb);
      }
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mql),
  );

  return {
    get matches() {
      return currentMatches;
    },
    dispatch(nextDark: boolean) {
      currentMatches = nextDark;
      const evt = { matches: nextDark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
      for (const cb of listeners) {
        cb(evt);
      }
    },
    listenerCount: () => listeners.size,
  };
}

describe('useTheme & ThemeProvider', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-theme-mode');
    document.documentElement.style.colorScheme = '';
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mountProbe(onValue: (val: ThemeContextValue) => void) {
    function Probe() {
      const value = useTheme();
      onValue(value);
      return (
        <div
          data-testid="probe"
          data-pref={value.theme}
          data-resolved={value.resolvedTheme}
        />
      );
    }

    root = createRoot(container);
    act(() => {
      root!.render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
    });
  }

  it('defaults to system mode and resolves to light when prefers-color-scheme is light', () => {
    installMatchMediaMock(false);
    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });

    expect(latest.theme).toBe('system');
    expect(latest.resolvedTheme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('system');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  it('resolves system mode to dark when prefers-color-scheme is dark', () => {
    installMatchMediaMock(true);
    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });

    expect(latest.theme).toBe('system');
    expect(latest.resolvedTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('system');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('persists light/dark/system changes to localStorage and syncs html attributes', () => {
    installMatchMediaMock(false);
    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });

    act(() => {
      latest.setTheme('dark');
    });
    expect(latest.theme).toBe('dark');
    expect(latest.resolvedTheme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    act(() => {
      latest.setTheme('light');
    });
    expect(latest.theme).toBe('light');
    expect(latest.resolvedTheme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');

    act(() => {
      latest.setTheme('system');
    });
    expect(latest.theme).toBe('system');
    expect(latest.resolvedTheme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('system');
  });

  it('responds to live matchMedia changes only when in system mode', () => {
    const mm = installMatchMediaMock(false);
    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });

    expect(mm.listenerCount()).toBe(1);
    expect(latest.resolvedTheme).toBe('light');

    act(() => {
      mm.dispatch(true);
    });
    expect(latest.resolvedTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Manual override ignores OS media changes until returning to system
    act(() => {
      latest.setTheme('light');
    });
    expect(latest.resolvedTheme).toBe('light');

    act(() => {
      mm.dispatch(false);
    });
    expect(latest.resolvedTheme).toBe('light');

    act(() => {
      mm.dispatch(true);
    });
    expect(latest.resolvedTheme).toBe('light');

    // Switching back to system picks up the latest OS preference immediately
    act(() => {
      latest.setTheme('system');
    });
    expect(latest.resolvedTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('falls back gracefully on invalid localStorage values or throwing Storage APIs', () => {
    installMatchMediaMock(false);
    localStorage.setItem(THEME_STORAGE_KEY, 'sepia');

    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });
    expect(latest.theme).toBe('system');
    expect(latest.resolvedTheme).toBe('light');

    act(() => {
      root?.unmount();
    });
    root = null;

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    mountProbe((val) => {
      latest = val;
    });
    expect(latest.theme).toBe('system');
    act(() => {
      latest.setTheme('dark');
    });
    expect(latest.theme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('renders three desktop destinations and toggles the resolved theme without mounting a second theme group', () => {
    installMatchMediaMock(false);
    root = createRoot(container);
    act(() => root!.render(
      <ThemeProvider>
        <TopNav route="hub" onNavClick={() => {}} onBack={() => {}} searchOpen={false} onOpenSearch={() => {}} />
      </ThemeProvider>,
    ));
    expect([...container.querySelectorAll("header nav a")].map((link) => link.textContent)).toEqual(["复习中心", "刷题", "知识点手册"]);
    expect(container.querySelector('[data-testid="theme-toggle"]')).toBeNull();
    const toggle = container.querySelector<HTMLButtonElement>('[data-testid="quick-theme-toggle"]')!;
    act(() => toggle.click());
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    act(() => toggle.click());
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('hides Back on all three roots and shows it on secondary views', () => {
    installMatchMediaMock(false);
    const onBack = vi.fn();
    root = createRoot(container);
    const renderNav = (route: 'hub' | 'quiz' | 'notes' | 'wrong') => {
      act(() => root!.render(
        <ThemeProvider>
          <TopNav route={route} wrongCount={0} favCount={0} onNavClick={() => {}} onBack={onBack} searchOpen={false} onOpenSearch={() => {}} />
        </ThemeProvider>,
      ));
    };
    for (const route of ['hub', 'quiz', 'notes'] as const) {
      renderNav(route);
      expect(container.querySelector('[data-testid="topnav-back-btn"]')).toBeNull();
    }
    renderNav('wrong');
    const back = container.querySelector<HTMLButtonElement>('[data-testid="topnav-back-btn"]');
    expect(back?.getAttribute('aria-label')).toBe('返回上一页');
    act(() => back!.click());
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('resolves same-tick batched toggleTheme() calls deterministically without stale closures', () => {
    installMatchMediaMock(true);
    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });

    expect(latest.theme).toBe('system');
    expect(latest.resolvedTheme).toBe('dark');

    // Two toggles from dark -> light -> dark in the same act() tick
    act(() => {
      latest.toggleTheme();
      latest.toggleTheme();
    });
    expect(latest.theme).toBe('dark');
    expect(latest.resolvedTheme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Mixed setTheme + batched toggleTheme() in one tick
    act(() => {
      latest.setTheme('light');
      latest.setTheme('dark');
      latest.setTheme('light');
      latest.toggleTheme();
      latest.toggleTheme();
    });
    expect(latest.theme).toBe('light');
    expect(latest.resolvedTheme).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    // Single toggle from light -> dark
    act(() => {
      latest.toggleTheme();
    });
    expect(latest.theme).toBe('dark');
    expect(latest.resolvedTheme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('stays resilient when both localStorage and window.matchMedia throw', () => {
    vi.stubGlobal('matchMedia', () => {
      throw new Error('matchMedia blocked');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });

    let latest!: ThemeContextValue;
    mountProbe((val) => {
      latest = val;
    });

    expect(latest.theme).toBe('system');
    expect(latest.resolvedTheme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    act(() => {
      latest.toggleTheme();
    });
    expect(latest.theme).toBe('dark');
    expect(latest.resolvedTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('index.html inline anti-FOUC script always sets data-theme even if localStorage or matchMedia throws', () => {
    const htmlPath = path.resolve(process.cwd(), 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf-8');
    const match = html.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/i);
    expect(match).not.toBeNull();
    const inlineScript = match![1]!;

    const runHeadScript = (opts: {
      getItem: () => string | null;
      matchMedia?: (q: string) => { matches: boolean };
    }) => {
      const attrs = new Map<string, string>();
      const style: { colorScheme?: string } = {};
      const sandbox = {
        localStorage: { getItem: opts.getItem },
        document: {
          documentElement: {
            setAttribute(k: string, v: string) {
              attrs.set(k, v);
            },
            style,
          },
        },
        window: {} as { matchMedia?: (q: string) => { matches: boolean } },
      };
      if (opts.matchMedia) {
        sandbox.window.matchMedia = opts.matchMedia;
      }
      vm.runInNewContext(inlineScript, sandbox);
      return {
        dataTheme: attrs.get('data-theme'),
        dataThemeMode: attrs.get('data-theme-mode'),
        colorScheme: style.colorScheme,
      };
    };

    // Case 1: localStorage.getItem throws, OS prefers dark
    expect(
      runHeadScript({
        getItem: () => {
          throw new Error('SecurityError');
        },
        matchMedia: () => ({ matches: true }),
      }),
    ).toEqual({
      dataTheme: 'dark',
      dataThemeMode: 'system',
      colorScheme: 'dark',
    });

    // Case 2: localStorage returns 'dark' while matchMedia throws (should short-circuit and succeed)
    const throwingMatchMedia = vi.fn(() => {
      throw new Error('matchMedia error');
    });
    expect(
      runHeadScript({
        getItem: () => 'dark',
        matchMedia: throwingMatchMedia,
      }),
    ).toEqual({
      dataTheme: 'dark',
      dataThemeMode: 'dark',
      colorScheme: 'dark',
    });
    expect(throwingMatchMedia).not.toHaveBeenCalled();

    // Case 3: Both localStorage and matchMedia throw -> falls back safely to light
    expect(
      runHeadScript({
        getItem: () => {
          throw new Error('SecurityError');
        },
        matchMedia: () => {
          throw new Error('matchMedia error');
        },
      }),
    ).toEqual({
      dataTheme: 'light',
      dataThemeMode: 'system',
      colorScheme: 'light',
    });
  });

  it('uses crisp Apple blue in light mode and BMW Official Blue accents in dark mode', () => {
    const tokensPath = path.resolve(process.cwd(), 'src/styles/theme-tokens.css');
    const tokensCss = fs.readFileSync(tokensPath, 'utf-8');
    const light = tokensCss.match(/color-scheme: light;([^}]*)}/)?.[1]?.toLowerCase();
    const dark = tokensCss.match(/color-scheme: dark;([^}]*)}/)?.[1]?.toLowerCase();

    expect(light).toContain('--apple-bg-canvas: #f5f5f7;');
    expect(light).toContain('--apple-bg-surface: #ffffff;');
    expect(light).toContain('--apple-text-primary: #111114;');
    expect(light).toContain('--apple-text-secondary: #48484a;');
    expect(light).toContain('--apple-text-tertiary: #636366;');
    expect(light).toContain('--apple-accent: #0071e3;');
    expect(light).toContain('--apple-accent-solid: #0071e3;');
    expect(light).toContain('--on-solid: #ffffff;');

    expect(dark).toContain('--apple-bg-canvas: #000000;');
    expect(dark).toContain('--apple-bg-surface: #1a1a1a;');
    expect(dark).toContain('--apple-text-primary: #ffffff;');
    expect(dark).toContain('--apple-text-secondary: #c7c7cc;');
    expect(dark).toContain('--apple-text-tertiary: #8e8e93;');
    expect(dark).toContain('--apple-accent: #1c69d4;');
    expect(dark).toContain('--apple-accent-solid: #1c69d4;');
    expect(dark).toContain('--apple-accent-text: #60a5fa;');
    expect(dark).toContain('--on-solid: #ffffff;');
  });

  it('mounts only mobile TopNav controls when isMobile=true and keeps theme-toggle unique inside RightSidebar', () => {
    installMatchMediaMock(false);
    const onOpenSidebar = vi.fn();
    const onClose = vi.fn();
    const onNavClick = vi.fn();
    const emptyApiConfig: ApiConfig = {
      provider: 'deepseek',
      baseUrl: '',
      apiKey: '',
      model: 'deepseek-chat',
      temperature: 0.3,
      maxTokens: 1200,
      timeoutMs: 30000,
      storageScope: 'local',
    };
    root = createRoot(container);

    const renderShell = (sidebarOpen: boolean, route: 'hub' | 'wrong' = 'hub') => {
      act(() => {
        root!.render(
          <ThemeProvider>
            <div>
              <TopNav
                route={route}
                wrongCount={2}
                favCount={1}
                onNavClick={onNavClick}
                onBack={() => {}}
                searchOpen={false}
                onOpenSearch={() => {}}
                isMobile
                sidebarOpen={sidebarOpen}
                onOpenSidebar={onOpenSidebar}
              />
              <RightSidebar
                isMobile
                open={sidebarOpen}
                onClose={onClose}
                route={route}
                wrongCount={2}
                favCount={1}
                onNavClick={onNavClick}
                onOpenImport={() => {}}
                apiConfig={emptyApiConfig}
                onOpenApiSettings={() => {}}
              />
            </div>
          </ThemeProvider>,
        );
      });
    };

    renderShell(false, 'wrong');
    // Mobile secondary route keeps back button visible and hides desktop nav & theme toggle
    expect(container.querySelector('[data-testid="topnav-back-btn"]')).not.toBeNull();
    expect(container.querySelector('.topnav-shell__brand')).toBeNull();
    expect(container.querySelector('[data-testid="global-search-trigger"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="right-sidebar-toggle"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="theme-toggle"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid="nav-quiz"]')).toHaveLength(0);

    // Open mobile sidebar -> exactly one theme-toggle and nav-quiz mounted
    renderShell(true, 'wrong');
    expect(document.querySelectorAll('[data-testid="theme-toggle"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid="nav-quiz"]')).toHaveLength(1);

    // Switching theme inside RightSidebar does not close the sidebar
    const darkOption = document.querySelector<HTMLButtonElement>('[data-testid="theme-option-dark"]');
    expect(darkOption).not.toBeNull();
    act(() => {
      darkOption!.click();
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(onClose).not.toHaveBeenCalled();

    // Clicking nav item calls onNavClick and closes the sidebar
    const quizLink = document.querySelector<HTMLAnchorElement>('[data-testid="nav-quiz"]');
    act(() => {
      quizLink!.click();
    });
    expect(onNavClick).toHaveBeenCalledWith('quiz');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
