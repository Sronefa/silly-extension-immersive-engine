import { useState } from 'preact/hooks';
import type { AppHost } from '../host';
import type { PromptTemplates } from '../prompt';

type Field = Exclude<keyof PromptTemplates, 'off'>;

const FIELDS: { id: Field; label: string; hint: string }[] = [
  { id: 'main', label: 'Main instruction', hint: 'The first line the storyteller reads.' },
  { id: 'description', label: 'Narrator', hint: 'Who tells the story and how.' },
  { id: 'personality', label: 'Narrator personality', hint: '' },
  { id: 'scenario', label: 'Scenario', hint: '' },
  { id: 'example', label: 'Style examples', hint: 'A short sample of the wanted prose.' },
  { id: 'postHistory', label: 'Closing instruction', hint: 'Read last, right before the reply.' },
];

const SWITCHABLE: { id: string; label: string }[] = [
  { id: 'lore:card', label: 'World basics (keywords)' },
  { id: 'personality', label: 'Narrator personality' },
  { id: 'scenario', label: 'Scenario' },
  { id: 'persona', label: 'The player' },
  { id: 'example', label: 'Style examples' },
];

function builtIn(host: AppHost, id: Field): string {
  const c = host.card;
  return { main: c.systemPrompt, description: c.description, personality: c.personality, scenario: c.scenario, example: c.example, postHistory: c.postHistory }[id] ?? '';
}

/** Backstage → Prompt: what the storyteller was sent, piece by piece, and the expert editor. */
export function PromptPage({ host }: { host: AppHost }) {
  const last = host.lastPrompt.value;
  const [preview, setPreview] = useState(false);
  const shown = preview || !last ? { ...host.previewPrompt(), kind: 'next reply' as const, at: Date.now() } : last;
  const tpl = host.templates.value;
  const [open, setOpen] = useState<Field | null>(null);
  const off = new Set(tpl.off ?? []);
  const setField = (id: Field, value: string) => host.setTemplates({ ...tpl, [id]: value });

  return (
    <div data-testid="app-prompt-page">
      <div class="iee-app-card">
        <div class="iee-app-page__head">
          <h3>{preview || !last ? 'The next reply’s prompt' : `Last prompt sent (${shown.kind})`}</h3>
          {last && (
            <button type="button" class="iee-app-quiet" onClick={() => setPreview(!preview)} data-testid="app-prompt-toggle">
              {preview ? 'Show last sent' : 'Preview next'}
            </button>
          )}
        </div>
        <p class="iee-app-muted" data-testid="app-prompt-summary">
          About {shown.tokens.toLocaleString()} of {shown.budget.toLocaleString()} tokens · {shown.kept} story messages
          {shown.dropped ? `, ${shown.dropped} older ones left out (the engine’s memory keeps them)` : ''}
        </p>
        {shown.sections.map((s) => (
          <details key={s.id} class="iee-app-section" data-testid="app-prompt-section">
            <summary>
              <span>{s.label}</span>
              <small>
                {s.where === 'chat' ? `in the story, depth ${s.depth}` : s.where === 'tail' ? 'at the end' : 'on top'} · {s.tokens} tokens
              </small>
            </summary>
            <pre>{s.text}</pre>
          </details>
        ))}
        <details class="iee-app-section">
          <summary>
            <span>Everything, as sent</span>
            <small>{shown.turns.length} turns</small>
          </summary>
          {shown.turns.map((t, i) => (
            <pre key={i} class={`iee-app-turn iee-app-turn--${t.role}`}>
              <b>{t.role}</b>
              {'\n'}
              {t.content}
            </pre>
          ))}
        </details>
      </div>

      <div class="iee-app-card" data-testid="app-prompt-editor">
        <h3>Expert editor</h3>
        <p class="iee-app-muted">Replace any of the narrator’s texts. {'{{user}}'} and {'{{char}}'} work. Leave a box empty to use the built-in text.</p>
        {FIELDS.map((f) => (
          <div key={f.id} class="iee-app-field">
            <div class="iee-app-row">
              <button type="button" class="iee-app-quiet iee-app-grow" onClick={() => setOpen(open === f.id ? null : f.id)} data-testid={`app-tpl-${f.id}`}>
                {f.label} {tpl[f.id]?.trim() ? <em class="iee-app-ok">changed</em> : null}
              </button>
              {tpl[f.id]?.trim() && (
                <button type="button" class="iee-app-quiet" onClick={() => setField(f.id, '')}>
                  Reset
                </button>
              )}
            </div>
            {open === f.id && (
              <>
                {f.hint && <small>{f.hint}</small>}
                <textarea rows={8} value={tpl[f.id] ?? ''} placeholder={builtIn(host, f.id)} onInput={(e) => setField(f.id, (e.target as HTMLTextAreaElement).value)} data-testid={`app-tpl-${f.id}-text`} />
              </>
            )}
          </div>
        ))}
        <h3>Sections</h3>
        {SWITCHABLE.map((s) => (
          <label key={s.id} class="iee-app-check">
            <input
              type="checkbox"
              checked={!off.has(s.id)}
              onChange={(e) => {
                const next = new Set(off);
                if ((e.target as HTMLInputElement).checked) next.delete(s.id);
                else next.add(s.id);
                host.setTemplates({ ...tpl, off: [...next] });
              }}
            />
            {s.label}
          </label>
        ))}
      </div>
    </div>
  );
}
