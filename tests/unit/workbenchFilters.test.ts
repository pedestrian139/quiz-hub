import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { FluidSelect } from '../../src/components/workbench/FluidSelect';
import { chapterSelectionLabel, defaultWorkbenchFilters, hasWorkbenchFilters, invertChapters, matchingModes } from '../../src/components/workbench/workbenchFilters';

const chapters = [
  { id: 1, short: '基础', title: '第一章 基础' },
  { id: 2, short: '应用', title: '第二章 应用' },
  { id: 3, short: '进阶', title: '第三章 进阶' },
];

it('reports distinct all, single and multiple chapter selections', () => {
  expect(chapterSelectionLabel(chapters, [3, 1, 2])).toBe('全部章节 (3)');
  expect(chapterSelectionLabel(chapters, [2])).toBe('应用');
  expect(chapterSelectionLabel(chapters, [1, 3])).toBe('已选 2 / 3 章');
  expect(invertChapters([1, 2, 3], [1, 3])).toEqual([2]);
  expect(invertChapters([1, 2, 3], [1, 2, 3])).toEqual([1, 2, 3]);
});

it('counts only the intersection of chapter and source and restores defaults', () => {
  const questions = [
    { chapter: 1, type: 'choice', source: { origin: 'comprehensive_bank' } },
    { chapter: 2, type: 'tf', source: { origin: 'video_popup' } },
  ] as const;
  const filtered = { ...defaultWorkbenchFilters([1, 2]), chapters: [1], origin: 'video_popup' } as const;
  expect(Object.values(matchingModes(questions, filtered)).every((count) => count === 0)).toBe(true);
  expect(hasWorkbenchFilters(filtered, [1, 2])).toBe(true);
  const reset = defaultWorkbenchFilters([1, 2]);
  expect(hasWorkbenchFilters(reset, [1, 2])).toBe(false);
  expect(matchingModes(questions, reset)).toMatchObject({ all: 2, choice: 1, tf: 1 });
});

it('supports keyboard selection, aria-activedescendant and Escape', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const dom = document.createElement('div');
  document.body.append(dom);
  const root = createRoot(dom);
  const onChange = vi.fn();
  try {
    act(() => root.render(createElement(FluidSelect<'all' | 'standard'>, {
      label: '题目来源', value: 'all', options: [{ value: 'all', label: '全部来源' }, { value: 'standard', label: '标准题库' }],
      onChange,
    })));
    const trigger = dom.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    trigger.focus();
    const press = (key: string) => act(() => trigger.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    press('ArrowDown');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    press('ArrowDown');
    expect(document.getElementById(trigger.getAttribute('aria-activedescendant')!)?.textContent).toContain('标准题库');
    press('Enter');
    expect(onChange).toHaveBeenCalledWith('standard');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    press('ArrowUp');
    press('Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  } finally {
    act(() => root.unmount());
    dom.remove();
    vi.unstubAllGlobals();
  }
});
