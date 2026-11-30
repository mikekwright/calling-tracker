'use client';
// A pick-one combobox: type to narrow the list, arrow keys to move, Enter to pick, Escape to close.
// Picking calls onPick and clears the field, ready for the next one. The same ARIA 1.2 pattern and
// look as the filter bar's pickers (FilterBar.tsx, filters.css), without their "All" choice.
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { Icon } from '../../ui/components';
import { narrowOptions, type FilterOption } from './filters';
import './filters.css';

export interface PickerOption extends FilterOption {
  /** shown with a warning mark */
  warn?: boolean;
}

export function Picker({
  label,
  placeholder,
  options,
  onPick,
  disabled,
  empty = 'Nobody to add',
  inputRef: givenRef,
  labelHidden,
}: {
  label: string;
  placeholder: string;
  options: PickerOption[];
  onPick: (o: PickerOption) => void;
  disabled?: boolean;
  empty?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  labelHidden?: boolean;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const ownRef = useRef<HTMLInputElement>(null);
  const inputRef = givenRef ?? ownRef;
  const listRef = useRef<HTMLUListElement>(null);
  // narrowOptions returns the same option objects, in a narrowed order.
  const shown = useMemo(() => narrowOptions(options, text) as PickerOption[], [options, text]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const close = () => {
    setOpen(false);
    setText('');
  };
  const pick = (o: PickerOption | undefined) => {
    if (!o) return;
    close();
    onPick(o);
  };

  return (
    <div className="fb-field st-picker">
      <label htmlFor={`${id}-input`} className={labelHidden ? 'visually-hidden' : 'fb-label'}>
        {label}
      </label>
      <div className={`fb-combo ${open ? 'open' : ''}`}>
        <Icon name="plus" />
        <input
          ref={inputRef}
          id={`${id}-input`}
          className="fb-input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          disabled={disabled}
          value={text}
          onClick={() => (open ? null : (setOpen(true), setActive(0)))}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => {
            setTimeout(() => {
              if (!listRef.current?.contains(document.activeElement)) close();
            }, 0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) return (setOpen(true), setActive(0));
              setActive((a) => Math.min(shown.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) return (setOpen(true), setActive(0));
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Home' && open) {
              e.preventDefault();
              setActive(0);
            } else if (e.key === 'End' && open) {
              e.preventDefault();
              setActive(shown.length - 1);
            } else if (e.key === 'Enter') {
              if (open) {
                e.preventDefault();
                pick(shown[active]);
              }
            } else if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        <button
          type="button"
          className="fb-clear"
          tabIndex={-1}
          aria-hidden="true"
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (open ? close() : (inputRef.current?.focus(), setOpen(true), setActive(0)))}
        >
          <span className={`fb-caret ${open ? 'up' : ''}`}>
            <Icon name="chevron" />
          </span>
        </button>
      </div>
      <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="fb-list" hidden={!open}>
        {shown.length ? (
          shown.map((o, i) => (
            <li
              key={o.id}
              id={`${id}-opt-${i}`}
              data-index={i}
              role="option"
              aria-selected={i === active}
              className={`fb-option st-option ${i === active ? 'active' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(o)}
            >
              <span className="fb-check">{o.warn ? <Icon name="alert" label="Warning" /> : null}</span>
              <span className="fb-option-text">
                <span>{o.label}</span>
                {o.hint ? <span className={`sub ${o.warn ? 'st-warn-text' : ''}`}>{o.hint}</span> : null}
              </span>
            </li>
          ))
        ) : (
          <li className="fb-option none" role="option" aria-selected={false} aria-disabled="true">
            {text.trim() ? `No match for “${text.trim()}”` : empty}
          </li>
        )}
      </ul>
    </div>
  );
}
