'use client';
// The bar above the board: filter by person, by calling, and hide cards on hold. A button such as
// Create release can sit at its right end.
// The pickers are ARIA 1.2 comboboxes: type to narrow the list, arrow keys to move, Enter to pick,
// Escape to close. The first option is always "All". On a phone the bar sits behind a "Filter"
// button, and the active filters show as chips that can be removed.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../ui/components';
import { isFiltered, narrowOptions, optionLabel, type BoardFilters, type FilterOption } from './filters';
import './filters.css';

const ALL = '__all__';

function Combobox({ label, allLabel, options, value, onChange }: { label: string; allLabel: string; options: FilterOption[]; value: string | null; onChange: (id: string | null) => void }) {
  const id = useId();
  const listId = `${id}-list`;
  const selected = optionLabel(options, value);
  const [text, setText] = useState(selected ?? '');
  const [open, setOpen] = useState(false);
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Show the picked name whenever the choice changes from outside (Clear filters, a chip, the address).
  useEffect(() => {
    if (!typing) setText(selected ?? '');
  }, [selected, typing]);

  const shown = useMemo(() => {
    const narrowed = typing ? narrowOptions(options, text) : options;
    const list: FilterOption[] = typing && text.trim() ? narrowed : [{ id: ALL, label: allLabel }, ...narrowed];
    return list;
  }, [options, text, typing, allLabel]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const close = () => {
    setOpen(false);
    setTyping(false);
    setText(selected ?? '');
  };
  const pick = (o: FilterOption | undefined) => {
    if (!o) return;
    const next = o.id === ALL ? null : o.id;
    setTyping(false);
    setOpen(false);
    setText(next ? o.label : '');
    if (next !== value) onChange(next);
  };
  const openList = () => {
    setOpen(true);
    const i = shown.findIndex((o) => (value ? o.id === value : o.id === ALL));
    setActive(Math.max(0, i));
  };

  return (
    <div className="fb-field">
      <label htmlFor={`${id}-input`} className="fb-label">
        {label}
      </label>
      <div className={`fb-combo ${open ? 'open' : ''}`}>
        <Icon name="search" />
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
          placeholder={allLabel}
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          onClick={() => (open ? null : openList())}
          onChange={(e) => {
            setText(e.target.value);
            setTyping(true);
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => {
            // Leaving the field without picking keeps the last choice.
            setTimeout(() => {
              if (!listRef.current?.contains(document.activeElement)) close();
            }, 0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) return openList();
              setActive((a) => Math.min(shown.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) return openList();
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
            } else if (e.key === 'Escape') {
              if (open) {
                e.preventDefault();
                close();
              } else if (value) {
                e.preventDefault();
                onChange(null);
              }
            } else if (e.key === 'Tab' && open && typing && text.trim() && shown.length === 1) {
              // One match left: Tab takes it, as people expect from a search box.
              pick(shown[0]);
            }
          }}
        />
        {value ? (
          <button type="button" className="fb-clear" aria-label={`Show all, clear ${label.toLowerCase()}`} onClick={() => { onChange(null); inputRef.current?.focus(); }}>
            <Icon name="close" />
          </button>
        ) : (
          <button type="button" className="fb-clear" tabIndex={-1} aria-hidden="true" onMouseDown={(e) => e.preventDefault()} onClick={() => (open ? close() : (inputRef.current?.focus(), openList()))}>
            <span className={`fb-caret ${open ? 'up' : ''}`}>
              <Icon name="chevron" />
            </span>
          </button>
        )}
      </div>
      <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="fb-list" hidden={!open}>
        {shown.length ? (
          shown.map((o, i) => {
            const isSelected = o.id === ALL ? !value : o.id === value;
            return (
              <li
                key={o.id}
                id={`${id}-opt-${i}`}
                data-index={i}
                role="option"
                aria-selected={isSelected}
                className={`fb-option ${i === active ? 'active' : ''} ${o.id === ALL ? 'all' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(i)}
                onClick={() => pick(o)}
              >
                <span className="fb-check">{isSelected ? <Icon name="check" /> : null}</span>
                <span className="fb-option-text">
                  <span>{o.label}</span>
                  {o.hint ? <span className="sub">{o.hint}</span> : null}
                </span>
              </li>
            );
          })
        ) : (
          <li className="fb-option none" role="option" aria-selected={false} aria-disabled="true">
            No {label.toLowerCase()} matches “{text.trim()}”
          </li>
        )}
      </ul>
    </div>
  );
}

export interface FilterBarProps {
  filters: BoardFilters;
  onChange: (next: BoardFilters) => void;
  people: FilterOption[];
  callings: FilterOption[];
  summary: string | null;
  phone: boolean;
  /** a button at the right end of the bar (Create release) */
  action?: ReactNode;
}

export function FilterBar({ filters, onChange, people, callings, summary, phone, action }: FilterBarProps) {
  const [openOnPhone, setOpenOnPhone] = useState(false);
  const panelId = useId();
  const filtered = isFiltered(filters);
  const count = (filters.person ? 1 : 0) + (filters.calling ? 1 : 0) + (filters.hideHeld ? 1 : 0);
  const personName = optionLabel(people, filters.person);
  const callingName = optionLabel(callings, filters.calling);
  const clear = () => onChange({ person: null, calling: null, hideHeld: false });

  const controls = (
    <>
      <Combobox label="Person" allLabel="All people" options={people} value={filters.person} onChange={(person) => onChange({ ...filters, person })} />
      <Combobox label="Calling" allLabel="All callings" options={callings} value={filters.calling} onChange={(calling) => onChange({ ...filters, calling })} />
      <label className="fb-toggle">
        <input type="checkbox" role="switch" checked={filters.hideHeld} onChange={(e) => onChange({ ...filters, hideHeld: e.target.checked })} />
        <span className="fb-switch" aria-hidden="true" />
        <span>Hide cards on hold</span>
      </label>
    </>
  );

  // The summary is a live region, so a screen reader hears what the filters now show.
  const status = (
    <div className="fb-status" role="status" aria-live="polite">
      {summary ? (
        <>
          <span className="fb-summary">{summary}</span>
          <button type="button" className="btn bare fb-reset" onClick={clear}>
            Clear filters
          </button>
        </>
      ) : null}
    </div>
  );

  if (phone) {
    return (
      <div className="fb fb-phone">
        <div className="fb-phone-row">
          <button type="button" className={`btn ${filtered ? 'primary' : ''}`} aria-expanded={openOnPhone} aria-controls={panelId} onClick={() => setOpenOnPhone(!openOnPhone)}>
            <Icon name="search" />
            Filter{count ? ` (${count})` : ''}
          </button>
          {filters.person ? (
            <button type="button" className="fb-chip" aria-label={`Remove filter: ${personName ?? 'person'}`} onClick={() => onChange({ ...filters, person: null })}>
              <span>{personName ?? 'Person'}</span>
              <Icon name="close" size={14} />
            </button>
          ) : null}
          {filters.calling ? (
            <button type="button" className="fb-chip" aria-label={`Remove filter: ${callingName ?? 'calling'}`} onClick={() => onChange({ ...filters, calling: null })}>
              <span>{callingName ?? 'Calling'}</span>
              <Icon name="close" size={14} />
            </button>
          ) : null}
          {filters.hideHeld ? (
            <button type="button" className="fb-chip" aria-label="Remove filter: hide cards on hold" onClick={() => onChange({ ...filters, hideHeld: false })}>
              <span>On hold hidden</span>
              <Icon name="close" size={14} />
            </button>
          ) : null}
          {action}
        </div>
        <div id={panelId} className="fb-panel" hidden={!openOnPhone}>
          {controls}
          <button type="button" className="btn soft block" onClick={() => setOpenOnPhone(false)}>
            Done
          </button>
        </div>
        {status}
      </div>
    );
  }

  return (
    <div className="fb" role="search" aria-label="Filter the board">
      <div className="fb-row">
        {controls}
        {status}
        {action}
      </div>
    </div>
  );
}
