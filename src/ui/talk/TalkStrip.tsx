import type { EngineApp } from '../../app';
import { reads } from '../../systems/social/engine';
import type { Approach } from '../../systems/social/schema';

const CHIPS: { id: Approach; label: string }[] = [
  { id: 'reason', label: 'Reason' },
  { id: 'emotion', label: 'Feelings' },
  { id: 'flattery', label: 'Flatter' },
  { id: 'empathy', label: 'Empathy' },
  { id: 'offer', label: 'Offer' },
  { id: 'threat', label: 'Threaten' },
  { id: 'pleading', label: 'Plead' },
];

/**
 * The talk strip: a slim line under the HUD while a talk is going on. Words only (how they seem), meters and a
 * price hint only with a sharp Insight. Approach chips are a hint for the next line; you still type it yourself.
 */
export function TalkStrip({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const enc = world?.mechanics.social.encounter;
  if (!world || !enc || !app.settings.value.enabled || !app.settings.value.mechanics.decider) return null;
  const r = reads(world, enc);
  const hint = app.approachHint.value;
  return (
    <details class="iee-talk" data-testid="iee-talk">
      <summary>
        <span class="iee-talk__who">
          {gameWord(enc.game)} {r.npc}
        </span>
        <span class="iee-talk__words" data-testid="iee-talk-words">
          {r.words.join(' · ')}
        </span>
        {r.counter && (
          <span class="iee-talk__price" data-testid="iee-talk-price">
            {r.counter}
          </span>
        )}
      </summary>
      <div class="iee-talk__body">
        {r.meters && (
          <ul class="iee-talk__meters" data-testid="iee-talk-meters">
            {r.meters.map((m) => (
              <li key={m.label}>
                <span>{m.label}</span>
                <meter min={0} max={100} value={m.value} />
              </li>
            ))}
          </ul>
        )}
        {r.hint && <p class="iee-muted">{r.hint}</p>}
        {r.learned.length > 0 && (
          <ul class="iee-talk__learned" data-testid="iee-talk-learned">
            {r.learned.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
        <div class="iee-talk__chips" role="group" aria-label="How you go about it">
          {CHIPS.map((c) => (
            <button
              type="button"
              key={c.id}
              class={`iee-chip${hint === c.id ? ' is-on' : ''}`}
              aria-pressed={hint === c.id}
              onClick={() => (app.approachHint.value = hint === c.id ? null : c.id)}
              data-testid={`iee-chip-${c.id}`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <button type="button" class="iee-btn" onClick={() => app.act([{ type: 'social.clear', payload: {} }])} data-testid="iee-talk-leave">
          Walk away
        </button>
      </div>
    </details>
  );
}

function gameWord(game: string): string {
  return { haggle: 'Haggling with', persuade: 'Persuading', deceive: 'Fooling', intimidate: 'Leaning on', seduce: 'Charming', beg: 'Begging', interrogate: 'Questioning', talk: 'Talking with' }[game] ?? 'Talking with';
}
