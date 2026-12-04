import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { Icon } from '../ui/Icons';
import { useWorkbenchMenu } from './useWorkbenchMenu';
import './Workbench.css';

export interface FluidOption<Value extends string | number> {
  value: Value;
  label: string;
  count?: number;
}

export function FluidSelect<Value extends string | number>({ id, testId, label, value, options, onChange, bankPicker = false }: {
  id?: string;
  testId?: string;
  label: string;
  value: Value;
  options: readonly FluidOption<Value>[];
  onChange: (value: Value) => void;
  bankPicker?: boolean;
}) {
  const menu = useWorkbenchMenu();
  const listId = useId();
  const [active, setActive] = useState(0);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const activeIndex = Math.min(active, options.length - 1);

  useEffect(() => {
    if (menu.open && activeIndex >= 0) {
      document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [menu.open, activeIndex, listId]);

  // Keep the control's value/change contract for callers that select a value programmatically.
  useEffect(() => {
    const trigger = menu.trigger.current;
    if (!trigger) return;
    const change = () => {
      const option = options.find((item) => String(item.value) === trigger.value);
      if (option && option.value !== value) onChange(option.value);
    };
    trigger.addEventListener('change', change);
    return () => trigger.removeEventListener('change', change);
  }, [menu.trigger, options, value, onChange]);

  function choose(index: number) {
    const option = options[index];
    if (option) onChange(option.value);
    menu.dismiss(true);
  }

  function open(index = Math.max(selectedIndex, 0)) {
    setActive(index);
    menu.setOpen(true);
  }

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' && menu.open) {
      event.preventDefault();
      event.stopPropagation();
      menu.dismiss(true);
      return;
    }
    if (event.key === 'Tab') return menu.dismiss();
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (menu.open) choose(activeIndex);
      else open();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') return open(0);
    if (event.key === 'End') return open(options.length - 1);
    if (!menu.open) return open();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    setActive(Math.max(0, Math.min(activeIndex + step, options.length - 1)));
  }

  return (
    <div className={`workbench-menu${bankPicker ? ' workbench-menu--bank' : ''}`} ref={menu.wrapper} data-open={menu.open}>
      <button
        ref={menu.trigger}
        id={id}
        type="button"
        className={`workbench-trigger${bankPicker ? ' liquid-glass-pill' : ''}`}
        role="combobox"
        aria-label={label}
        aria-expanded={menu.open}
        aria-haspopup="listbox"
        aria-controls={menu.open ? listId : undefined}
        aria-activedescendant={menu.open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        data-testid={testId}
        value={String(value)}
        disabled={!options.length}
        onClick={() => menu.open ? menu.dismiss() : open()}
        onKeyDown={keyDown}
        onBlur={() => menu.dismiss()}
      >
        <span className="workbench-trigger__text"><small>{label}</small><span>{options[selectedIndex]?.label ?? '暂无选项'}</span></span>
        <Icon name="chevronDown" className={bankPicker ? 'liquid-chevron' : undefined} size={15} />
      </button>
      {menu.open && <>
        <div className="workbench-menu__scrim" aria-hidden="true" onMouseDown={(event) => event.preventDefault()} onClick={() => menu.dismiss(true)} />
        <div className="workbench-popover workbench-options" role="listbox" id={listId} aria-label={label}>
          {options.map((option, index) => (
            <div
              key={option.value}
              id={`${listId}-${index}`}
              data-testid={testId ? `${testId}-option-${option.value}` : undefined}
              data-value={option.value}
              data-active={index === activeIndex}
              role="option"
              aria-selected={option.value === value}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(index)}
            >
              <span>{option.label}</span>
              {option.count !== undefined && <small>{option.count} 题</small>}
              {option.value === value && <Icon name="check" size={16} />}
            </div>
          ))}
        </div>
      </>}
    </div>
  );
}
