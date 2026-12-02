// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUniqueBankName } from '../../src/components/QuizImport/ImportDuplicateDialog';
import { ImportWorkbench, type ImportCommitPayload } from '../../src/components/QuizImport/ImportWorkbench';
import { closeQuizHubDb, resetFallbackMemoryDb } from '../../src/utils/bankDb';
import type { CreateCustomBankInput } from '../../src/utils/bankDb';
import type { BankRecord } from '../../src/utils/quizImportTypes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

function makeBank(
  id: string,
  name: string,
  questions: BankRecord['data']['questions'],
  builtin = false,
): BankRecord {
  return {
    id,
    name,
    builtin,
    sourceFormat: 'txt',
    createdAt: 1000,
    updatedAt: 1000,
    data: {
      meta: {
        title: name,
        version: '2.0.0',
        generatedAt: '2026-12-01T00:00:00Z',
        counts: {
          total: questions.length,
          byType: { choice: questions.length, multi: 0, tf: 0, short: 0, analysis: 0 },
          byOrigin: {
            comprehensive_bank: questions.length,
            video_popup: 0,
            review_notes_synthesized: 0,
          },
        },
      },
      chapters: [{ id: 1, short: '第1章', title: '第 1 章' }],
      questions,
    },
  };
}

const SAMPLE_PASTE_A = [
  '1. 进程与线程最核心的区别是？',
  'A. 进程是资源分配的基本单位，线程是调度的基本单位',
  'B. 线程不能共享地址空间',
  '答案：A',
  '解析：教材标准定义。',
].join('\n');

const SAMPLE_PASTE_B = [
  '1. TCP 三次握手中第二次报文包含哪些标志位？',
  'A. SYN 和 ACK',
  'B. FIN 和 RST',
  '答案：A',
  '解析：服务端回复 SYN+ACK。',
].join('\n');

const EXISTING_OS_BANK = makeBank('bank-os-1', '操作系统原理', [
  {
    id: 'os-q1',
    type: 'choice',
    chapter: 1,
    stem: '进程与线程最核心的区别是？',
    options: ['进程是资源分配的基本单位，线程是调度的基本单位', '线程不能共享地址空间'],
    answer: 0,
    explain: '原始解析',
    source: { origin: 'comprehensive_bank', file: 'os.txt', ref: '#1' },
  },
]);

describe('ImportWorkbench duplicate detection prompt', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    closeQuizHubDb();
    resetFallbackMemoryDb();
    vi.stubGlobal('indexedDB', new IDBFactory());
    localStorage.clear();
    sessionStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    closeQuizHubDb();
    resetFallbackMemoryDb();
    vi.unstubAllGlobals();
  });

  async function pasteParseAndName(pasteText: string, bankName: string) {
    await act(async () => {
      (container.querySelector('[data-testid="import-tab-paste"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      setNativeValue(
        container.querySelector('[data-testid="import-paste-textarea"]') as HTMLTextAreaElement,
        pasteText,
      );
    });
    await act(async () => {
      (container.querySelector('[data-testid="btn-parse-paste"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="workbench-sidebar-toggle"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      setNativeValue(
        container.querySelector('[data-testid="wash-target-bank-name"]') as HTMLInputElement,
        bankName,
      );
    });
  }

  it('IDP-01: buildUniqueBankName increments cleanly and normalizes whitespace/case', () => {
    const banks = [
      EXISTING_OS_BANK,
      makeBank('bank-os-2', '操作系统原理 (2)', EXISTING_OS_BANK.data.questions),
    ];
    expect(buildUniqueBankName('全新数据库题库', banks)).toBe('全新数据库题库');
    expect(buildUniqueBankName('  操作系统原理  ', banks)).toBe('操作系统原理 (3)');
    expect(buildUniqueBankName('操作系统原理 (2)', banks)).toBe('操作系统原理 (3)');
  });

  it('IDP-02: distinct bank imports immediately without showing duplicate prompt', async () => {
    const commits: ImportCommitPayload[] = [];
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(ImportWorkbench, {
          existingBanks: [EXISTING_OS_BANK],
          notify: vi.fn(),
          onCommit: async (payload) => {
            commits.push(payload);
          },
        }),
      );
    });

    await pasteParseAndName(SAMPLE_PASTE_B, '计算机网络专题');
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector('[data-testid="import-duplicate-dialog"]')).toBeNull();
    });
    expect(commits).toHaveLength(1);
    expect(commits[0]!.mode).toBe('new');
    if (commits[0]!.mode === 'new') {
      expect(commits[0]!.input.name).toBe('计算机网络专题');
    }
  });

  it('IDP-03: explicit existing target mode bypasses duplicate dialog cleanly', async () => {
    const commits: ImportCommitPayload[] = [];
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(ImportWorkbench, {
          existingBanks: [EXISTING_OS_BANK],
          notify: vi.fn(),
          onCommit: async (payload) => {
            commits.push(payload);
          },
        }),
      );
    });

    await pasteParseAndName(SAMPLE_PASTE_A, '操作系统原理');
    await act(async () => {
      setNativeValue(
        container.querySelector('[data-testid="wash-target-bank-mode"]') as HTMLSelectElement,
        'existing',
      );
    });
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector('[data-testid="import-duplicate-dialog"]')).toBeNull();
    });
    expect(commits).toHaveLength(1);
    expect(commits[0]!.mode).toBe('existing');
  });

  it('IDP-04: exact_content supports Escape/Cancel, use-existing, replace-existing, and hides replace on builtin banks', async () => {
    const commits: ImportCommitPayload[] = [];
    const usedIds: string[] = [];
    const replaced: Array<{ id: string; input: CreateCustomBankInput }> = [];

    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(ImportWorkbench, {
          existingBanks: [EXISTING_OS_BANK],
          notify: vi.fn(),
          onCommit: async (payload) => {
            commits.push(payload);
          },
          onUseExistingBank: async (id) => {
            usedIds.push(id);
          },
          onReplaceExistingBank: async (id, input) => {
            replaced.push({ id, input });
          },
        }),
      );
    });

    await pasteParseAndName(SAMPLE_PASTE_A, '另一个名称的同内容副本');
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });

    const dialog = container.querySelector('[data-testid="import-duplicate-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('data-match-type')).toBe('exact_content');
    expect(commits).toHaveLength(0);

    // Esc closes dialog and preserves review drafts
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector('[data-testid="import-duplicate-dialog"]')).toBeNull();
    });
    expect(container.querySelector('[data-testid="import-preview"]')).not.toBeNull();

    // Re-trigger and click "直接使用已有题库"
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="import-dedup-use-existing"]') as HTMLButtonElement).click();
    });
    expect(usedIds).toEqual(['bank-os-1']);
    expect(commits).toHaveLength(0);

    // Re-paste and click "更新已有题库内容（保留进度）"
    await pasteParseAndName(SAMPLE_PASTE_A, '更新副本');
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="import-dedup-replace"]') as HTMLButtonElement).click();
    });
    expect(replaced).toHaveLength(1);
    expect(replaced[0]!.id).toBe('bank-os-1');
    expect(commits).toHaveLength(0);

    // Builtin match must NOT show replace button
    const builtinMatchBank = makeBank('builtin-ai-intro', '内置题库', EXISTING_OS_BANK.data.questions, true);
    await act(async () => {
      root!.render(
        React.createElement(ImportWorkbench, {
          existingBanks: [builtinMatchBank],
          notify: vi.fn(),
          onCommit: async (payload) => {
            commits.push(payload);
          },
          onUseExistingBank: async (id) => {
            usedIds.push(id);
          },
          onReplaceExistingBank: async (id, input) => {
            replaced.push({ id, input });
          },
        }),
      );
    });
    await pasteParseAndName(SAMPLE_PASTE_A, '误触内置同内容');
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="import-dedup-replace"]')).toBeNull();
    expect(container.querySelector('[data-testid="import-dedup-use-existing"]')).not.toBeNull();
  });

  it('IDP-05: same_name_diff_content offers auto-rename and append-to-existing options', async () => {
    const commits: ImportCommitPayload[] = [];
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(ImportWorkbench, {
          existingBanks: [EXISTING_OS_BANK],
          notify: vi.fn(),
          onCommit: async (payload) => {
            commits.push(payload);
          },
          onUseExistingBank: async () => undefined,
        }),
      );
    });

    await pasteParseAndName(SAMPLE_PASTE_B, '操作系统原理');
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });

    const dialog = container.querySelector('[data-testid="import-duplicate-dialog"]');
    expect(dialog?.getAttribute('data-match-type')).toBe('same_name_diff_content');
    expect(dialog?.textContent).toContain('操作系统原理 (2)');

    // Click "自动重命名并新建题库"
    await act(async () => {
      (container.querySelector('[data-testid="import-dedup-rename-create"]') as HTMLButtonElement).click();
    });
    expect(commits).toHaveLength(1);
    expect(commits[0]!.mode).toBe('new');
    if (commits[0]!.mode === 'new') {
      expect(commits[0]!.input.name).toBe('操作系统原理 (2)');
    }

    // Re-trigger same name diff content -> click "追加到同名已有题库"
    await pasteParseAndName(SAMPLE_PASTE_B, '操作系统原理');
    await act(async () => {
      (container.querySelector('[data-testid="btn-confirm-import-sticky"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container.querySelector('[data-testid="import-dedup-append"]') as HTMLButtonElement).click();
    });
    expect(commits).toHaveLength(2);
    expect(commits[1]!.mode).toBe('existing');
    if (commits[1]!.mode === 'existing') {
      expect(commits[1]!.targetBankId).toBe('bank-os-1');
    }
  });
});
