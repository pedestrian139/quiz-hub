import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FluidModal, FluidModalSurface } from '../motion';
import { Icon } from '../ui/Icons';

export function ClearProgressModal({ bankName, onCancel, onConfirm }: {
  bankName?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const title = useId();
  const description = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const name = useRef(bankName);
  if (bankName) name.current = bankName;
  useEffect(() => {
    if (!bankName) return;
    cancel.current?.focus({ preventScroll: true });
    return () => { document.querySelector<HTMLElement>('[data-testid="right-sidebar-toggle"]')?.focus({ preventScroll: true }); };
  }, [bankName]);

  return createPortal(
    <FluidModal open={Boolean(bankName)} className="clear-progress-backdrop" onClick={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <FluidModalSurface className="clear-progress-modal" role="alertdialog" aria-modal="true" aria-labelledby={title} aria-describedby={description}
        data-testid="clear-progress-modal"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
          if (event.key === 'Tab' && (event.shiftKey ? event.target === cancel.current : event.target === confirm.current)) {
            event.preventDefault();
            (event.shiftKey ? confirm : cancel).current?.focus();
          }
        }}
      >
        <Icon name="alertTriangle" size={22} />
        <h2 id={title}>清空当前题库记录？</h2>
        <p id={description}>将清空「{name.current}」的答题记录、错题和收藏。此操作无法撤销。</p>
        <div className="clear-progress-modal__actions">
          <button ref={cancel} type="button" className="btn" onClick={onCancel}>取消</button>
          <button ref={confirm} type="button" className="btn" data-testid="confirm-clear-progress" onClick={onConfirm}>确认清空</button>
        </div>
      </FluidModalSurface>
    </FluidModal>,
    document.body,
  );
}
