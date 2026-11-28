import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

/** Small building blocks of the creator: chips, cards, sliders that show words, and a free-text field. */

function cost(n: number): string {
  if (!n) return '';
  return n > 0 ? `${n} pt${n === 1 ? '' : 's'}` : `+${-n} back`;
}

export function CostTag({ value }: { value: number }) {
  if (!value) return null;
  return <span class={`iee-cost${value < 0 ? ' iee-cost--refund' : ''}`}>{cost(value)}</span>;
}

export function Chips<T extends string>({
  options,
  value,
  onPick,
  label,
  testid,
}: {
  options: readonly ({ id: T; name: string } | T)[];
  value: T | readonly T[];
  onPick: (id: T) => void;
  label?: string;
  testid?: string;
}) {
  const on = (id: T) => (Array.isArray(value) ? value.includes(id) : value === id);
  return (
    <div class="iee-cfield">
      {label && <span class="iee-cfield__label">{label}</span>}
      <div class="iee-chips" role="group" aria-label={label} data-testid={testid}>
        {options.map((o) => {
          const id = (typeof o === 'string' ? o : o.id) as T;
          const name = typeof o === 'string' ? o : o.name;
          return (
            <button key={id} type="button" class={`iee-chip${on(id) ? ' is-on' : ''}`} aria-pressed={on(id)} onClick={() => onPick(id)} data-id={id}>
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface CardOption {
  id: string;
  name: string;
  blurb?: string;
  cost?: number;
  badge?: ComponentChildren;
}

export function Cards({ options, value, onPick, testid }: { options: readonly CardOption[]; value: string | readonly string[]; onPick: (id: string) => void; testid?: string }) {
  const on = (id: string) => (Array.isArray(value) ? value.includes(id) : value === id);
  return (
    <div class="iee-ccards" data-testid={testid}>
      {options.map((o) => (
        <button key={o.id} type="button" class={`iee-ccard${on(o.id) ? ' is-on' : ''}`} aria-pressed={on(o.id)} onClick={() => onPick(o.id)} data-id={o.id}>
          <span class="iee-ccard__head">
            <strong>{o.name}</strong>
            {o.badge}
            <CostTag value={o.cost ?? 0} />
          </span>
          {o.blurb && <span class="iee-ccard__blurb">{o.blurb}</span>}
        </button>
      ))}
    </div>
  );
}

/** A slider that shows its meaning in words; the number stays out of sight unless asked for. */
export function WordSlider({
  label,
  value,
  min = 0,
  max = 100,
  stepBy = 1,
  word,
  onChange,
  testid,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  stepBy?: number;
  word: string;
  onChange: (v: number) => void;
  testid?: string;
}) {
  return (
    <label class="iee-cfield iee-slider">
      <span class="iee-cfield__label">
        {label}: <strong>{word}</strong>
      </span>
      <input type="range" min={min} max={max} step={stepBy} value={value} onInput={(e) => onChange(Number((e.target as HTMLInputElement).value))} data-testid={testid} />
    </label>
  );
}

export function TextField({ label, value, onChange, placeholder, multiline, max = 300, testid }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean; max?: number; testid?: string }) {
  return (
    <label class="iee-field">
      <span>{label}</span>
      {multiline ? (
        <textarea rows={3} maxLength={max} value={value} placeholder={placeholder} onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)} data-testid={testid} />
      ) : (
        <input type="text" maxLength={max} value={value} placeholder={placeholder} onInput={(e) => onChange((e.target as HTMLInputElement).value)} data-testid={testid} />
      )}
    </label>
  );
}

export function Select({ label, value, options, onChange, testid }: { label: string; value: string; options: readonly ({ id: string; name: string } | string)[]; onChange: (v: string) => void; testid?: string }) {
  return (
    <label class="iee-field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)} data-testid={testid}>
        {options.map((o) => {
          const id = typeof o === 'string' ? o : o.id;
          return (
            <option key={id} value={id}>
              {typeof o === 'string' ? o : o.name}
            </option>
          );
        })}
      </select>
    </label>
  );
}

/** A list of short phrases: tap one to remove it, type and add a new one. Suggestions are chips. */
export function PhraseList({ label, values, suggestions = [], onChange, max = 12, testid }: { label: string; values: readonly string[]; suggestions?: readonly string[]; onChange: (v: string[]) => void; max?: number; testid?: string }) {
  const [text, setText] = useState('');
  const add = (v: string) => {
    const t = v.trim();
    if (!t || values.includes(t) || values.length >= max) return;
    onChange([...values, t]);
  };
  const toggle = (v: string) => (values.includes(v) ? onChange(values.filter((x) => x !== v)) : add(v));
  const extra = values.filter((v) => !suggestions.includes(v));
  return (
    <div class="iee-cfield" data-testid={testid}>
      <span class="iee-cfield__label">{label}</span>
      <div class="iee-chips">
        {[...suggestions, ...extra].map((s) => (
          <button key={s} type="button" class={`iee-chip${values.includes(s) ? ' is-on' : ''}`} aria-pressed={values.includes(s)} onClick={() => toggle(s)}>
            {s}
          </button>
        ))}
      </div>
      <div class="iee-row">
        <input
          type="text"
          class="iee-input"
          value={text}
          maxLength={120}
          placeholder="Add your own"
          onInput={(e) => setText((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              add(text);
              setText('');
            }
          }}
        />
        <button
          type="button"
          class="iee-btn"
          onClick={() => {
            add(text);
            setText('');
          }}
        >
          Add
        </button>
      </div>
    </div>
  );
}

export function Skulls({ n }: { n: number }) {
  if (n <= 0) return null;
  return (
    <span class="iee-skulls" aria-label={`danger ${n} of 3`}>
      {'☠'.repeat(n)}
    </span>
  );
}
