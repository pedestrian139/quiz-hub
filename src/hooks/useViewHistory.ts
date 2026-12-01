import { useCallback, useRef, useState } from 'react';
import type { QuizView } from '../pages/quizTypes';
import { parseHash, ROUTE_HASH, useHashRoute, type Route } from '../router/useHashRoute';

export type PageView =
  | { route: Exclude<Route, 'quiz'> }
  | { route: 'quiz'; quiz: QuizView };

const HUB_VIEW: PageView = { route: 'hub' };
const QUIZ_HOME_VIEW: PageView = { route: 'quiz', quiz: { type: 'home' } };

export function pageForRoute(route: Route): PageView {
  return route === 'hub' ? HUB_VIEW : route === 'quiz' ? QUIZ_HOME_VIEW : { route };
}

function viewKey(view: PageView): string {
  if (view.route !== 'quiz') return view.route;
  return view.quiz.type === 'home' ? 'quiz' : `quiz:${view.quiz.type}:${view.quiz.spec.id}`;
}

function syncHash(view: PageView, replaceEntry: boolean) {
  const hash = view.route === 'quiz' && view.quiz.type === 'result' ? '#/quiz/result' : ROUTE_HASH[view.route];
  if (window.location.hash === hash) return;
  if (replaceEntry || parseHash(window.location.hash) === view.route) {
    try {
      window.history.replaceState(window.history.state, '', hash);
      return;
    } catch {
      // Updating the hash still stays in the current document.
    }
  }
  window.location.hash = hash;
}

export function useViewHistory() {
  const [view, setView] = useState(() => pageForRoute(parseHash(window.location.hash) ?? 'hub'));
  const current = useRef(view);
  const previousViews = useRef<PageView[]>([]);

  const record = useCallback((next: PageView, replaceCurrent = false) => {
    const stack = previousViews.current;
    const key = viewKey(next);
    if (next.route === 'hub') stack.length = 0;
    if (key === viewKey(current.current)) return;
    if (next.route !== 'hub') {
      if (!replaceCurrent) {
        stack.push(current.current);
      } else if (stack.length && viewKey(stack[stack.length - 1]!) === key) {
        stack.pop();
      }
    }
    current.current = next;
    setView(next);
  }, []);

  const handleHashChange = useCallback((route: Route) => {
    const active = current.current;
    if (active.route !== route ||
      (active.route === 'quiz' && active.quiz.type === 'result' && window.location.hash === ROUTE_HASH.quiz)) {
      record(pageForRoute(route));
    }
  }, [record]);

  useHashRoute(handleHashChange);

  const openView = useCallback((next: PageView, options?: { replace?: boolean }) => {
    const replace = options?.replace ?? false;
    record(next, replace);
    syncHash(next, replace);
  }, [record]);

  const goBack = useCallback((): PageView => {
    const next = previousViews.current.pop() ?? HUB_VIEW;
    current.current = next;
    setView(next);
    syncHash(next, true);
    return next;
  }, []);

  return { view, openView, goBack };
}
