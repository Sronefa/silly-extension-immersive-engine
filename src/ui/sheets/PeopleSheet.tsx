import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { skillTier } from '../../systems/body';
import { personView } from '../../systems/people';
import { Sheet } from '../Drawer';
import { closeCard, openCard, openPerson } from '../state';

/** The player's Insight tier (0 untrained .. 6 master): how well they read people. */
export function insightOf(world: Readonly<World>): number {
  return skillTier(world.body, 'insight');
}

/** Everyone you have met, as you know them: who is here, when you last saw the others, and how they seem. */
export function PeopleSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  if (!world) return <Sheet title="People">No world loaded.</Sheet>;
  const insight = insightOf(world);
  const people = Object.values(world.npcs)
    .map((n) => personView(world, n.id, insight)!)
    .sort((a, b) => Number(b.seen === 'with you') - Number(a.seen === 'with you') || world.npcs[b.id]!.lastSeen - world.npcs[a.id]!.lastSeen);
  return (
    <Sheet title="People">
      {people.length === 0 && <p class="iee-muted">You have not met anyone yet.</p>}
      <ul class="iee-people" data-testid="iee-people">
        {people.map((p) => (
          <li key={p.id}>
            <button type="button" class="iee-person" onClick={() => openPerson(p.id)} data-testid={`iee-person-${p.id}`}>
              <strong>{p.label}</strong>
              {p.dead && <span class="iee-muted"> · dead</span>}
              <span class="iee-muted"> · {p.seen}</span>
              {p.attitude && <div>How they seem: {towardYou(p.attitude)}</div>}
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** "trusts, fond of" -> "trusts you, fond of you" */
function towardYou(attitude: string): string {
  return attitude
    .split(', ')
    .map((w) => `${w} you`)
    .join(', ');
}

const AXIS_LABEL: Record<string, string> = { trust: 'Trust', affection: 'Affection', respect: 'Respect', fear: 'Fear', familiarity: 'Familiarity', obligation: 'Obligation' };

/** The People card: what you know about someone, the bond between you (in words), and Insight hints. */
export function PeopleCard({ app }: { app: EngineApp }) {
  const id = openCard.value;
  const world = app.world.value;
  if (!id || !world) return null;
  const p = personView(world, id, insightOf(world));
  if (!p) return null;
  return (
    <div class="iee-card-scrim" onClick={closeCard}>
      <div class="iee-pcard" role="dialog" aria-label={p.label} onClick={(e) => e.stopPropagation()} data-testid="iee-pcard">
        <header class="iee-pcard__head">
          <h3>{p.label}</h3>
          <button type="button" class="iee-btn iee-btn--icon" aria-label="Close" onClick={closeCard}>
            ✕
          </button>
        </header>
        <p class="iee-muted">
          {p.seen}
          {p.dead ? ' · dead' : ''}
        </p>
        {p.looks && <p>{p.looks}</p>}
        <p data-testid="iee-pcard-attitude">{p.attitude ? `How they seem: ${towardYou(p.attitude)}.` : 'You cannot tell what they think of you.'}</p>
        {p.hints.length > 0 && (
          <ul class="iee-list" data-testid="iee-pcard-hints">
            {p.hints.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        )}
        {p.meters && (
          <div class="iee-meters">
            {p.meters.map((m) => (
              <div key={m.axis} class="iee-meter">
                <span>{AXIS_LABEL[m.axis] ?? m.axis}</span>
                <span class="iee-meter__bar">
                  <span style={{ width: `${Math.round(m.axis === 'familiarity' ? m.value : (m.value + 100) / 2)}%` }} />
                </span>
              </div>
            ))}
          </div>
        )}
        {p.pledges.length > 0 && (
          <ul class="iee-list">
            {p.pledges.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
