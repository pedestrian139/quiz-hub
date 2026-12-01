import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageForRoute, useViewHistory, type PageView } from '../../src/hooks/useViewHistory';

const session: PageView = {
  route: 'quiz',
  quiz: { type: 'session', spec: {
    id: 1,
    config: { kind: 'review', title: '专项刷题', opts: { mode: 'all', chapters: [1], count: 0, order: 'seq' } },
    queue: [],
  } },
};

describe('application view history', () => {
  let container: HTMLDivElement;
  let root: Root;
  let history: ReturnType<typeof useViewHistory>;

  function Probe() {
    history = useViewHistory();
    return null;
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.history.replaceState(null, '', '#/');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('pushes distinct pages and pops them without re-adding the page it left', () => {
    act(() => root.render(<Probe />));
    act(() => {
      history.openView(pageForRoute('wrong'));
      history.openView(pageForRoute('wrong'));
      history.openView(session);
    });
    expect(history.view).toEqual(session);
    act(() => { history.goBack(); });
    expect(history.view.route).toBe('wrong');
    act(() => { history.goBack(); });
    expect(history.view.route).toBe('hub');
  });

  it('tracks a new screen even when the hash route is unchanged', () => {
    act(() => root.render(<Probe />));
    act(() => {
      history.openView(pageForRoute('quiz'));
      history.openView(session);
    });
    act(() => { history.goBack(); });
    expect(history.view).toEqual(pageForRoute('quiz'));
    expect(window.location.hash).toBe('#/quiz');
    act(() => { history.goBack(); });
    expect(history.view.route).toBe('hub');
  });

  it('clears the stack on entry to the hub and handles externally changed hashes', () => {
    act(() => root.render(<Probe />));
    act(() => {
      history.openView(pageForRoute('wrong'));
      history.openView(pageForRoute('notes'));
      window.history.replaceState(null, '', '#/');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      history.openView(pageForRoute('fav'));
    });
    act(() => { history.goBack(); });
    expect(history.view.route).toBe('hub');
  });

  it('falls back to the hub on a deep link with an empty stack without browser back', () => {
    window.history.replaceState(null, '', '#/notes');
    const nativeBack = vi.spyOn(window.history, 'back');
    act(() => root.render(<Probe />));
    expect(history.view.route).toBe('notes');
    act(() => { history.goBack(); });
    expect(history.view.route).toBe('hub');
    expect(window.location.hash).toBe('#/');
    expect(nativeBack).not.toHaveBeenCalled();
  });
});
