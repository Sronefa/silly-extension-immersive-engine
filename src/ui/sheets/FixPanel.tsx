import { useState } from 'preact/hooks';
import type { EngineApp, FixProposal } from '../../app';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { calendarFor, formatClockTime, formatDate } from '../../systems/time';
import { Sheet } from '../Drawer';
import { show } from '../state';

/** One line in plain words per patch, for the confirm step and the Backstage log. */
export function describePatch(world: World, patch: Patch): string {
  const p = patch.payload as Record<string, unknown>;
  const name = (id: unknown) => world.npcs[String(id)]?.name ?? String(id);
  const place = (id: unknown) => (id ? (world.places[String(id)]?.name ?? String(id)) : 'nowhere');
  switch (patch.type) {
    case 'clock.advance':
      return `Time moves on ${Math.round(Number(p.seconds) / 60)} min`;
    case 'clock.set': {
      const s = Number(p.seconds);
      return `Clock set to ${formatClockTime(s)}, ${formatDate(s, calendarFor(world))}`;
    }
    case 'player.set':
      return `You: ${Object.entries(p)
        .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
        .join(', ')}`;
    case 'player.move':
      return `You are now in ${place(p.placeId)}`;
    case 'place.upsert':
      return `New place: ${String(p.name)}`;
    case 'place.update':
      return `Place ${place(p.id)} changed`;
    case 'npc.upsert':
      return `New person: ${String(p.name)}`;
    case 'npc.update':
      return `${name(p.id)} changed: ${Object.keys((p.changes as object) ?? {}).join(', ')}`;
    case 'npc.remove':
      return `${name(p.id)} removed`;
    case 'scene.present': {
      const ids = (p.ids as string[]) ?? [];
      return ids.length > 0 ? `Present: ${ids.map(name).join(', ')}` : 'Nobody else is present';
    }
    case 'scene.set':
      return `Scene: ${Object.entries(p)
        .map(([k, v]) => `${k} ${String(v)}`)
        .join(', ')}`;
    case 'body.elapse':
      return `Time acts on your body (to ${formatClockTime(Number(p.until))})`;
    case 'body.intake':
      return `You eat or drink (${Math.round(Number(p.kcal))} kcal, ${Number(p.waterL)} L)`;
    case 'body.wound.add':
      return `New wound: ${String(p.type)} on the ${String(p.part)}`;
    case 'body.wound.treat':
      return `Wound ${String(p.treatment)}`;
    case 'body.condition.add':
      return `New condition: ${String(p.name)}`;
    case 'body.activity':
      return `Activity: ${String(p.activity)}`;
    case 'item.add':
      return `New item: ${String(p.name)}`;
    case 'item.move': {
      const loc = p.loc as { at: string };
      return `${world.items[String(p.id)]?.name ?? String(p.id)} moved (${loc.at})`;
    }
    case 'item.remove':
      return `${world.items[String(p.id)]?.name ?? String(p.id)} is gone`;
    case 'player.action':
      return `You: ${String(p.text)}`;
    default:
      return patch.type;
  }
}

/** "Ask the AI to fix it": say what is wrong, review the proposed change, apply it. */
export function FixPanel({ app }: { app: EngineApp }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<FixProposal | null>(null);
  const world = app.world.value;
  if (!world) return <Sheet title="Fix the state">No world loaded.</Sheet>;

  const ask = async () => {
    setBusy(true);
    setError(null);
    setProposal(null);
    try {
      setProposal(await app.proposeFix(text));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = () => {
    if (!proposal) return;
    try {
      app.correct(proposal.patches, 'ai-fix');
      setProposal(null);
      setText('');
      show('state');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet title="Fix the state">
      <p class="iee-muted">Say what is wrong, in your own words. The AI proposes a correction from the story; nothing changes until you apply it.</p>
      <textarea
        rows={3}
        class="iee-input"
        placeholder="For example: it should be night by now, and Mara left the room."
        value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        data-testid="iee-fix-text"
      />
      <div class="iee-row">
        <button type="button" class="iee-btn iee-btn--primary" disabled={busy || text.trim().length < 3} onClick={() => void ask()} data-testid="iee-fix-ask">
          {busy ? 'Asking…' : 'Ask the AI to fix it'}
        </button>
        <button type="button" class="iee-btn" onClick={() => show('edit')}>
          Edit by hand
        </button>
      </div>
      {error && <p class="iee-error">{error}</p>}
      {proposal && (
        <section class="iee-card" data-testid="iee-fix-proposal">
          <h3>Proposed fix</h3>
          <p>{proposal.explanation}</p>
          {proposal.patches.length === 0 ? (
            <p class="iee-muted">No change proposed.</p>
          ) : (
            <ul class="iee-list">
              {proposal.patches.map((p, i) => (
                <li key={i}>{describePatch(world, p)}</li>
              ))}
            </ul>
          )}
          {proposal.notes.map((n) => (
            <p key={n} class="iee-muted">
              {n}
            </p>
          ))}
          <div class="iee-row">
            <button type="button" class="iee-btn iee-btn--primary" disabled={proposal.patches.length === 0} onClick={apply} data-testid="iee-fix-apply">
              Apply
            </button>
            <button type="button" class="iee-btn" onClick={() => setProposal(null)}>
              Discard
            </button>
          </div>
        </section>
      )}
    </Sheet>
  );
}
