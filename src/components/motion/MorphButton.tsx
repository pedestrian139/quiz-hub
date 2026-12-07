import type { ButtonHTMLAttributes } from 'react';
import './phase7b.css';

export type MorphButtonState = 'idle' | 'loading' | 'success';

interface MorphButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  state: MorphButtonState;
  idleLabel: string;
  loadingLabel?: string;
  successLabel?: string;
}

export function MorphButton({
  state,
  idleLabel,
  loadingLabel = '处理中…',
  successLabel = '已完成',
  className = '',
  disabled,
  type = 'button',
  ...rest
}: MorphButtonProps) {
  const locked = state === 'loading';
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || locked}
      aria-busy={locked || undefined}
      data-morph-state={state}
      className={className ? `morph-btn ${className}` : 'morph-btn'}
    >
      <span className="morph-btn__sizer" aria-hidden="true">
        {state === 'success' ? successLabel : idleLabel}
      </span>

      <span className="morph-btn__layer morph-btn__layer--idle">
        {idleLabel}
      </span>

      <span className="morph-btn__layer morph-btn__layer--loading">
        <svg className="morph-btn__spinner" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="rgba(255,255,255,0.28)" strokeWidth="2.6" />
          <path d="M12 3a9 9 0 0 1 9 9" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
        <span className="morph-btn__sr">{loadingLabel}</span>
      </span>

      <span className="morph-btn__layer morph-btn__layer--success" aria-hidden={state !== 'success'}>
        <svg className="morph-btn__check" viewBox="0 0 18 18" fill="none" aria-hidden="true">
          <path
            d="M3.8 9.2L7.3 12.6L14.5 5.4"
            stroke="#FFFFFF"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span>{successLabel}</span>
      </span>
    </button>
  );
}
