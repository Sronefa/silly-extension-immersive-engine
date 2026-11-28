import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import { bondWords, confidenceWord, subjectName } from '../../systems/people';

/** Backstage debug views: every mind (memories, beliefs, bonds), gossip, and the lorebook agent. */
export function BackstageMinds({ app }: { app: EngineApp }) {
  void app.loreVersion.value;
  const world = app.world.value;
  const [busy, setBusy] = useState<string | null>(null);
  if (!world) return null;
  const people = Object.values(world.npcs).sort((a, b) => b.lastSeen - a.lastSeen);
  const lore = app.lore.state;
  return (
    <>
      <details class="iee-card" data-testid="iee-minds">
        <summary>Minds ({people.length})</summary>
        {people.map((n) => {
          const mind = world.people.minds[n.id];
          const bonds = Object.values(world.people.bonds).filter((b) => b.from === n.id);
          return (
            <details key={n.id} class="iee-mind">
              <summary>
                {n.name} · {n.importance}
                {mind ? ` · ${mind.episodes.length} memories · quality ${mind.memoryQuality.toFixed(1)}` : ' · no memories'}
              </summary>
              {mind && (
                <>
                  {mind.traits.length > 0 && <p class="iee-muted">Traits: {mind.traits.join(', ')}</p>}
                  <ul class="iee-log">
                    {[...mind.episodes].reverse().map((e) => (
                      <li key={e.id}>
                        {e.id} · {e.source} · {confidenceWord(e.confidence)} · imp {e.importance}
                        {e.core ? ' · core' : ''}
                        {e.faded ? ' · faded' : ''}: {e.text}
                      </li>
                    ))}
                  </ul>
                  {mind.beliefs.length > 0 && (
                    <ul class="iee-log">
                      {mind.beliefs.map((b) => (
                        <li key={b.id}>
                          {b.until !== null ? <s>{b.text}</s> : b.text} <span class="iee-muted">({subjectName(world, b.about)}{b.opinion ? ', opinion' : ''})</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {mind.offscreen.length > 0 && <p class="iee-muted">Off-screen: {mind.offscreen.map((o) => o.text).join('; ')}</p>}
                </>
              )}
              {bonds.map((b) => (
                <p key={b.to} class="iee-muted">
                  → {subjectName(world, b.to)}: {bondWords(b, { attraction: true }) || 'neutral'}
                </p>
              ))}
            </details>
          );
        })}
      </details>
      <details class="iee-card">
        <summary>Gossip ({world.people.rumors.length})</summary>
        <ul class="iee-log">
          {world.people.rumors.map((r) => (
            <li key={r.id}>
              {r.text} <span class="iee-muted">· about {subjectName(world, r.about)} · reached {r.landed.length}/{Object.keys(r.reach).length}</span>
            </li>
          ))}
        </ul>
      </details>
      <details class="iee-card" data-testid="iee-lore">
        <summary>Lorebook agent ({app.lore.entries().length} entries)</summary>
        <p class="iee-muted">Books: {Object.values(lore.books).join(' · ') || 'none yet'}</p>
        <button
          type="button"
          class="iee-btn"
          disabled={busy !== null}
          onClick={async () => {
            setBusy('Running…');
            const r = await app.lorePass().catch((e: unknown) => String(e));
            setBusy(null);
            app.notes.value = [...app.notes.value, `Lorebook: ${r}`];
          }}
          data-testid="iee-lore-run"
        >
          {busy ?? 'Run a pass now'}
        </button>
        <ul class="iee-log">
          {[...lore.log].reverse().map((l, i) => (
            <li key={i}>{l.text}</li>
          ))}
        </ul>
        <pre class="iee-pre" data-testid="iee-lore-prompt">
          {app.lorePromptText()}
        </pre>
      </details>
    </>
  );
}
