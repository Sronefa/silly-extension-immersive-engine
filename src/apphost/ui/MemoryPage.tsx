import { useEffect, useState } from 'preact/hooks';
import { splitProfile } from '../ai';
import type { AppHost } from '../host';
import type { StoryNode } from '../../memory/types';

/** Settings → Memory: how the story remembers, and the Journal (the story tree, facts) to read and correct. */
export function MemoryPage({ host }: { host: AppHost }) {
  // Redraw whenever the memory changes (it changes outside the UI: after replies, swipes, deletes).
  // (Signals skip a child whose props did not change, so the version goes down as a prop.)
  const [version, redraw] = useState(0);
  useEffect(() => host.memory.onChange(() => redraw((n) => n + 1)), [host]);
  const mc = host.memoryConfig.value;
  const set = (p: Partial<typeof mc>) => host.setMemoryConfig({ ...mc, ...p });
  const prog = host.deviceProgress.value;
  const pm = splitProfile(mc.providerModel);
  const providers = host.aiConfig.value.providers.filter((p) => p.kind !== 'anthropic' && p.kind !== 'decisions');
  const [busy, setBusy] = useState(false);

  return (
    <div data-testid="app-memory-page">
      <div class="iee-app-card">
        <h3>Memory</h3>
        <label class="iee-app-check">
          <input type="checkbox" checked={mc.enabled} onChange={(e) => set({ enabled: (e.target as HTMLInputElement).checked })} data-testid="app-memory-enabled" /> Remember the story beyond what fits in the prompt
        </label>
        <label class="iee-app-field">
          <span>Meaning search (finds memories by sense, not only by words)</span>
          <select value={mc.embeddings} onChange={(e) => set({ embeddings: (e.target as HTMLSelectElement).value as typeof mc.embeddings })} data-testid="app-memory-embeddings">
            <option value="off">Off (words and links only)</option>
            <option value="device">On this device (a small model, downloaded once, about 120 MB)</option>
            <option value="provider">A provider’s embeddings API</option>
          </select>
        </label>
        {mc.embeddings === 'device' && (
          <label class="iee-app-field">
            <span>Model</span>
            <input value={mc.deviceModel} onChange={(e) => set({ deviceModel: (e.target as HTMLInputElement).value.trim() || 'Xenova/multilingual-e5-small' })} />
            <input value={mc.deviceHost} placeholder="Download from: huggingface.co (or a mirror URL)" onChange={(e) => set({ deviceHost: (e.target as HTMLInputElement).value.trim() })} />
            {prog && (
              <small class="iee-app-muted" data-testid="app-memory-progress">
                Downloading {prog.file.split('/').pop()}… {prog.total ? `${Math.round((prog.loaded / prog.total) * 100)}%` : ''}
              </small>
            )}
          </label>
        )}
        {mc.embeddings === 'provider' && (
          <div class="iee-app-row">
            <label class="iee-app-field">
              <span>Provider</span>
              <select value={pm?.providerId ?? ''} onChange={(e) => set({ providerModel: `${(e.target as HTMLSelectElement).value}::${pm?.model ?? ''}` })}>
                <option value="">Pick one</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label class="iee-app-field">
              <span>Embeddings model</span>
              <input value={pm?.model ?? ''} placeholder="text-embedding-3-small" onChange={(e) => set({ providerModel: `${pm?.providerId ?? ''}::${(e.target as HTMLInputElement).value.trim()}` })} />
            </label>
          </div>
        )}
        <div class="iee-app-row">
          <label class="iee-app-field">
            <span>Room for recalled memories (% of the context)</span>
            <input type="number" min={0} max={40} value={Math.round(mc.recallShare * 100)} onChange={(e) => set({ recallShare: Math.min(40, Math.max(0, Number((e.target as HTMLInputElement).value) || 0)) / 100 })} />
          </label>
          <label class="iee-app-field">
            <span>Room for the story so far (%)</span>
            <input type="number" min={0} max={40} value={Math.round(mc.storyShare * 100)} onChange={(e) => set({ storyShare: Math.min(40, Math.max(0, Number((e.target as HTMLInputElement).value) || 0)) / 100 })} />
          </label>
        </div>
      </div>
      {host.chat.value ? <Journal host={host} busy={busy} setBusy={setBusy} version={version} /> : <p class="iee-app-muted">Open a story to see its journal.</p>}
    </div>
  );
}

function Journal({ host, busy, setBusy }: { host: AppHost; busy: boolean; setBusy: (b: boolean) => void; version: number }) {
  const db = host.memory.db;
  const d = db.doc;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const byId = new Map<string, StoryNode>(d.story.map((s) => [s.id, s]));
  const inParent = new Set(d.story.flatMap((s) => s.children));
  const tops = d.story.filter((s) => !inParent.has(s.id)).sort((a, b) => a.fromTurn - b.fromTurn);
  const loose = d.events.filter((e) => e.kind === 'beat' && !inParent.has(e.id));
  const current = d.facts.filter((f) => f.until === null);
  const old = d.facts.filter((f) => f.until !== null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const editor = (id: string, text: string) =>
    editing === id ? (
      <div class="iee-app-edit">
        <textarea value={draft} rows={3} onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} data-testid="app-journal-draft" />
        <button type="button" onClick={() => void run(() => host.memory.editNode(id, draft)).then(() => setEditing(null))} data-testid="app-journal-save">
          Save
        </button>
        <button type="button" class="iee-app-quiet" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    ) : (
      <span class="iee-app-journal__text">{text}</span>
    );
  const tools = (id: string, text: string, again: boolean) => (
    <span class="iee-app-journal__tools">
      <button
        type="button"
        class="iee-app-icon"
        aria-label="Edit"
        onClick={() => {
          setEditing(id);
          setDraft(text);
        }}
        data-testid="app-journal-edit"
      >
        ✎
      </button>
      {again && (
        <button type="button" class="iee-app-icon" aria-label="Write again" disabled={busy} onClick={() => void run(() => host.memory.resummarize(id))} data-testid="app-journal-again">
          ↻
        </button>
      )}
    </span>
  );
  const node = (n: StoryNode, depth: number) => (
    <details key={n.id} class={`iee-app-journal__node is-${n.level}`} open={depth === 0 && n.level === 'scene'} data-testid={`app-journal-${n.level}`}>
      <summary>
        <b>{n.level === 'arc' ? 'Arc' : n.level === 'chapter' ? 'Chapter' : 'Scene'}</b> {n.title || ''} <small>messages {n.fromTurn}–{n.toTurn}</small>
      </summary>
      <div class="iee-app-journal__row">
        {editor(n.id, n.text)}
        {tools(n.id, n.text, true)}
      </div>
      {n.children.map((c) => {
        const child = byId.get(c);
        if (child) return node(child, depth + 1);
        const e = d.events.find((x) => x.id === c);
        return e ? (
          <div key={e.id} class="iee-app-journal__row is-beat" data-testid="app-journal-beat">
            {editor(e.id, e.text)}
            {tools(e.id, e.text, false)}
          </div>
        ) : null;
      })}
    </details>
  );

  return (
    <>
      <div class="iee-app-card" data-testid="app-journal">
        <div class="iee-app-page__head">
          <h3>Journal</h3>
          <button type="button" class="iee-app-quiet" disabled={busy} onClick={() => void run(() => host.memory.rest())} data-testid="app-journal-close-scene">
            Close the scene
          </button>
          <button type="button" class="iee-app-quiet" disabled={busy} onClick={() => void run(() => host.rebuildMemory())} data-testid="app-journal-rebuild">
            Rebuild
          </button>
        </div>
        <p class="iee-app-muted">
          {d.events.length} moments · {current.length} facts · {Object.keys(d.entities).length} people and places
        </p>
        {tops.map((n) => node(n, 0))}
        {loose.length > 0 && (
          <div class="iee-app-journal__open" data-testid="app-journal-open">
            <b>Now</b>
            {loose.map((e) => (
              <div key={e.id} class="iee-app-journal__row is-beat" data-testid="app-journal-beat">
                {editor(e.id, e.text)}
                {tools(e.id, e.text, false)}
              </div>
            ))}
          </div>
        )}
      </div>
      <div class="iee-app-card" data-testid="app-facts">
        <h3>Facts</h3>
        {current.length === 0 && <p class="iee-app-muted">Nothing learned yet.</p>}
        {current.map((f) => (
          <div key={f.id} class="iee-app-journal__row" data-testid="app-fact">
            <span class="iee-app-journal__text">
              {f.text}
              {f.holder !== 'story' && <small> ({db.name(f.holder)} knows)</small>}
            </span>
            <button type="button" class="iee-app-icon" aria-label="Forget" onClick={() => void host.memory.forgetFact(f.id)} data-testid="app-fact-forget">
              ✕
            </button>
          </div>
        ))}
        {old.length > 0 && (
          <details>
            <summary>No longer true ({old.length})</summary>
            {old.map((f) => (
              <div key={f.id} class="iee-app-journal__row is-old">
                <span class="iee-app-journal__text">
                  {f.text} <small>(until message {f.until})</small>
                </span>
              </div>
            ))}
          </details>
        )}
      </div>
    </>
  );
}
