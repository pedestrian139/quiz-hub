import { flushSync } from 'react-dom';

type Panel = 'navigation' | 'import' | 'practice';
let active: { transition: ViewTransition; apply: () => void; clear: () => void } | undefined;
const panelSelectors: Record<Panel, string> = {
  navigation: '.app-main',
  import: '.qi-modal__body',
  practice: '.page-wrap--session .question-card',
};

export function switchTabPanel(panel: Panel, direction: 1 | 0 | -1, update: () => void): void {
  // Commit a skipped capture before starting the next one, so rapid clicks preserve order.
  active?.transition.skipTransition();
  active?.apply();
  active?.clear();
  if (direction === 0 || !document.startViewTransition) {
    update();
    return;
  }
  const root = document.documentElement;
  let target: HTMLElement | undefined;
  const markPanel = () => {
    const next = [...document.querySelectorAll<HTMLElement>(panelSelectors[panel])].findLast(
      (element) => element.getClientRects().length > 0 && !element.closest('[inert], [data-fluid-exiting]'),
    );
    if (next === target) return;
    target?.removeAttribute('data-tab-panel');
    target = next;
    target?.setAttribute('data-tab-panel', '');
  };
  markPanel();
  if (!target) {
    update();
    return;
  }
  root.dataset.tabTransition = '';
  root.style.setProperty('--tab-panel-direction', String(direction));
  let applied = false;
  const apply = () => {
    if (applied) return;
    applied = true;
    flushSync(update);
    markPanel();
  };
  const clear = () => {
    target?.removeAttribute('data-tab-panel');
    delete root.dataset.tabTransition;
    root.style.removeProperty('--tab-panel-direction');
  };
  const transition = document.startViewTransition(apply);
  active = { transition, apply, clear };
  // Skipping an in-flight snapshot rejects ready, even when the DOM update succeeds.
  void transition.ready.catch(() => undefined);
  void transition.finished.catch(() => undefined).finally(() => {
    if (active?.transition !== transition) return;
    active = undefined;
    clear();
  });
}
