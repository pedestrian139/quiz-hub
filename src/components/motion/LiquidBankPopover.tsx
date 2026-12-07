import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Icon } from '../ui/Icons';
import { registerLiquidFilter, type LiquidFilterHandle } from './liquidGlassFilter';
import './continuity.css';

export interface LiquidBankOption {
  value: string;
  label: string;
  meta?: string;
}

export interface LiquidBankPopoverProps {
  id?: string;
  testId?: string;
  label: string;
  value: string;
  options: readonly LiquidBankOption[];
  onChange: (value: string) => void;
}

/** Corner-anchored 20px/14px frosted liquid-glass bank switcher with 25ms staggered options. */
export function LiquidBankPopover({
  id,
  testId,
  label,
  value,
  options,
  onChange,
}: LiquidBankPopoverProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<LiquidFilterHandle | null>(null);
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const listId = `liquid-bank-list-${safeId}`;
  const filterId = `lg-bank-pop-${safeId}`;

  const selectedIndex = options.findIndex((option) => option.value === value);
  const resolvedValue = selectedIndex >= 0 ? value : options[0]?.value ?? '';
  const displayOption = options[selectedIndex >= 0 ? selectedIndex : 0];
  const activeIndex = options.length ? Math.max(0, Math.min(active, options.length - 1)) : -1;

  // Preserve programmatic `change` event contract on the combobox trigger button.
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const handleNativeChange = () => {
      const option = options.find((item) => item.value === trigger.value);
      if (option && option.value !== value) onChange(option.value);
    };
    trigger.addEventListener('change', handleNativeChange);
    return () => trigger.removeEventListener('change', handleNativeChange);
  }, [options, value, onChange]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const popEl = popRef.current;
    if (!popEl) return;
    const handle = registerLiquidFilter(filterId);
    filterRef.current = handle;

    const syncMap = () => {
      const w = popEl.offsetWidth;
      const h = popEl.offsetHeight;
      if (w > 1 && h > 1) handle.update(w, h, 20, 24);
    };
    syncMap();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(syncMap) : undefined;
    observer?.observe(popEl);
    return () => {
      observer?.disconnect();
      handle.dispose();
      filterRef.current = null;
    };
  }, [open, filterId, options.length]);

  useEffect(() => {
    if (open && activeIndex >= 0) {
      document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [open, activeIndex, listId]);

  function openMenu(index = Math.max(selectedIndex, 0)) {
    setActive(index);
    setOpen(true);
  }

  function choose(index: number, fromKeyboard: boolean) {
    const option = options[index];
    if (option && option.value !== value) {
      onChange(option.value);
    }
    setOpen(false);
    if (fromKeyboard) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (open && activeIndex >= 0) choose(activeIndex, true);
      else openMenu();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') return openMenu(0);
    if (event.key === 'End') return openMenu(Math.max(0, options.length - 1));
    if (!open) return openMenu();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    setActive(Math.max(0, Math.min(activeIndex + step, options.length - 1)));
  }

  return (
    <div className="liquid-bank-anchor" ref={wrapperRef} data-open={open}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="workbench-trigger liquid-bank-trigger soft-control-pill"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        data-testid={testId}
        value={resolvedValue}
        disabled={!options.length}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (!next || !wrapperRef.current?.contains(next)) {
            setOpen(false);
          }
        }}
      >
        <span className="workbench-trigger__text liquid-bank-trigger__text">
          <small>{label}</small>
          <span>{displayOption?.label ?? '暂无选项'}</span>
        </span>
        <Icon name="chevronDown" className="liquid-chevron" size={15} />
      </button>

      {open && (
        <div ref={popRef} className="liquid-pop is-open">
          <div className="liquid-pop__glass" aria-hidden="true" />
          <div
            className="liquid-pop__refract"
            aria-hidden="true"
            style={{
              WebkitBackdropFilter: `url(#${filterId})`,
              backdropFilter: `url(#${filterId})`,
            }}
          />
          <div
            className="liquid-pop__list"
            role="listbox"
            id={listId}
            aria-label={label}
          >
            {options.map((option, index) => {
              const isSelected = option.value === resolvedValue;
              return (
                <div
                  key={option.value}
                  id={`${listId}-${index}`}
                  className="liquid-pop__option"
                  data-testid={testId ? `${testId}-option-${option.value}` : undefined}
                  data-value={option.value}
                  data-active={index === activeIndex}
                  role="option"
                  aria-selected={isSelected}
                  style={{ '--stagger-i': index } as CSSProperties}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setActive(index)}
                  onClick={(event) => choose(index, event.detail === 0)}
                >
                  <span className="liquid-pop__label">
                    <span className="liquid-pop__name">{option.label}</span>
                    {option.meta && <small className="liquid-pop__meta">{option.meta}</small>}
                  </span>
                  {isSelected && <Icon name="check" className="liquid-pop__check" size={16} />}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
