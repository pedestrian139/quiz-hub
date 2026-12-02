import { useIsPresent } from 'motion/react';
import { FluidModalSurface } from '../motion';
import { useEffect, useId, useRef } from 'react';
import { normalizeBankName, type DuplicateBankMatch } from '../../core/bankDedup';
import type { BankRecord } from '../../utils/quizImportTypes';
import { Icon } from '../ui/Icons';

/**
 * Generate a non-colliding bank title like `原名称 (2)`, incrementing until unique.
 */
export function buildUniqueBankName(
  baseName: string,
  existingBanks: readonly BankRecord[],
): string {
  const trimmed = baseName.trim() || '自定义导入题库';
  const existingNames = new Set(
    existingBanks
      .map((bank) => normalizeBankName(bank.name))
      .filter((name) => name.length > 0),
  );

  if (!existingNames.has(normalizeBankName(trimmed))) {
    return trimmed;
  }

  const stem = trimmed.replace(/\s+\(\d+\)$/, '').trim() || trimmed;
  let index = 2;
  while (existingNames.has(normalizeBankName(`${stem} (${index})`))) {
    index += 1;
  }
  return `${stem} (${index})`;
}

export interface ImportDuplicateDialogProps {
  match: DuplicateBankMatch;
  candidateName: string;
  candidateCount: number;
  suggestedUniqueName: string;
  busy: boolean;
  canUseExisting: boolean;
  canReplaceExisting: boolean;
  canAppendExisting: boolean;
  onCancel: () => void;
  onUseExisting: () => void;
  onReplaceExisting: () => void;
  onAppendExisting: () => void;
  onRenameAndCreate: () => void;
}

export function ImportDuplicateDialog({
  match,
  candidateName,
  candidateCount,
  suggestedUniqueName,
  busy,
  canUseExisting,
  canReplaceExisting,
  canAppendExisting,
  onCancel,
  onUseExisting,
  onReplaceExisting,
  onAppendExisting,
  onRenameAndCreate,
}: ImportDuplicateDialogProps) {
  const titleId = useId();
  const descId = useId();
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);

  const isExactContent = match.matchType === 'exact_content' || match.matchType === 'same_id';
  const present = useIsPresent();
  const matchedName = match.existingBank.name;
  const matchedCount = match.existingBank.data.questions.length;

  useEffect(() => {
    primaryBtnRef.current?.focus();
  }, [match]);

  useEffect(() => {
    if (!present) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onCancel, present]);

  return (
    <div
      className="qi-dedup-backdrop"
      inert={!present}
      data-fluid-exiting={!present || undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel();
        }
      }}
    >
      <FluidModalSurface
        data-testid="import-duplicate-dialog"
        data-match-type={match.matchType}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="qi-dedup-dialog"
      >
        <div className="qi-dedup-dialog__header">
          <div className="qi-dedup-dialog__title-row">
            <span
              className={`qi-dedup-dialog__icon${isExactContent ? ' is-accent' : ' is-warn'}`}
              aria-hidden="true"
            >
              <Icon name="alertTriangle" size={20} />
            </span>
            <div>
              <h3 id={titleId} className="qi-dedup-dialog__title">
                {isExactContent ? '检测到内容完全相同的题库' : '题库名称已存在'}
              </h3>
              <p className="qi-dedup-dialog__subtitle">
                {isExactContent ? '内容查重拦截 · 避免重复建库' : '同名保护提示 · 不会覆盖原题库'}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="qi-dedup-dialog__close"
            aria-label="关闭重复题库提示"
            disabled={busy}
            onClick={onCancel}
          >
            <Icon name="x" size={16} />
          </button>
        </div>

        <p id={descId} className="qi-dedup-dialog__desc">
          {isExactContent
            ? `已存在题目内容完全相同的题库：《${matchedName}》（共 ${matchedCount} 题）。无需重复导入，云端同步也会自动合并完全一致的副本。`
            : `题库《${matchedName}》（共 ${matchedCount} 题）已存在，但本次准备导入的《${candidateName}》（共 ${candidateCount} 题）题目内容与原题库不同，原题库不会被覆盖。`}
        </p>

        <div className="qi-dedup-summary">
          <div className="qi-dedup-summary__row">
            <span className="qi-dedup-summary__label">已有题库</span>
            <span className="qi-dedup-summary__value">
              《{matchedName}》 · {matchedCount} 题
              {match.existingBank.builtin ? '（系统内置）' : ''}
            </span>
          </div>
          <div className="qi-dedup-summary__row">
            <span className="qi-dedup-summary__label">本次导入</span>
            <span className="qi-dedup-summary__value">
              《{candidateName}》 · {candidateCount} 题
            </span>
          </div>
          <div className="qi-dedup-summary__row">
            <span className="qi-dedup-summary__label">
              {isExactContent ? '内容比对' : '重命名预览'}
            </span>
            <span
              className={`qi-dedup-badge${isExactContent ? ' is-accent' : ' is-warn'}`}
            >
              {isExactContent
                ? '题目内容 100% 一致'
                : `建议新名称：《${suggestedUniqueName}》`}
            </span>
          </div>
        </div>

        <div className="qi-dedup-dialog__actions">
          <button
            type="button"
            data-testid="import-dedup-cancel"
            className="qi-btn"
            disabled={busy}
            onClick={onCancel}
          >
            取消返回
          </button>

          {isExactContent ? (
            <>
              {canReplaceExisting && (
                <button
                  type="button"
                  data-testid="import-dedup-replace"
                  className="qi-btn"
                  disabled={busy}
                  title="覆盖更新已有题库的题干与解析，并保留现有做题进度"
                  onClick={onReplaceExisting}
                >
                  更新已有题库内容（保留进度）
                </button>
              )}
              {canUseExisting && (
                <button
                  ref={primaryBtnRef}
                  type="button"
                  data-testid="import-dedup-use-existing"
                  className="qi-btn qi-btn--primary"
                  disabled={busy}
                  onClick={onUseExisting}
                >
                  直接使用已有题库
                </button>
              )}
            </>
          ) : (
            <>
              {canAppendExisting && (
                <button
                  type="button"
                  data-testid="import-dedup-append"
                  className="qi-btn"
                  disabled={busy}
                  onClick={onAppendExisting}
                >
                  追加到同名已有题库
                </button>
              )}
              <button
                ref={primaryBtnRef}
                type="button"
                data-testid="import-dedup-rename-create"
                className="qi-btn qi-btn--primary"
                disabled={busy}
                onClick={onRenameAndCreate}
              >
                自动重命名并新建题库
              </button>
            </>
          )}
        </div>
      </FluidModalSurface>
    </div>
  );
}
