import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { formatDuration } from '../../systems/time';
import { capitalize, describe, hudView, npcLabel, placeChain, placeLabel } from '../../systems/tracker';
import { Sheet } from '../Drawer';
import { show } from '../state';

function ago(world: World, seconds: number): string {
  const d = world.clock.seconds - seconds;
  return d < 60 ? 'just now' : `${formatDuration(d)} ago`;
}

/** What your character knows about the current state, in words. The truth lives in the edit panel. */
export function StateSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  if (!world) return <Sheet title="State">No world loaded.</Sheet>;
  const ctx = app.context(world);
  const view = hudView(world, app.tracker, ctx);
  const chain = placeChain(world, world.player.placeId);
  const shown = (id: string) => ctx.visibility(id) === 'shown';
  const met = Object.values(world.npcs).sort((a, b) => b.lastSeen - a.lastSeen);
  const p = world.player;

  return (
    <Sheet
      title="State"
      actions={
        <>
          <button type="button" class="iee-btn" onClick={() => show('edit')} data-testid="iee-edit">
            Edit
          </button>
          <button type="button" class="iee-btn" onClick={() => show('fix')}>
            Fix
          </button>
        </>
      }
    >
      <section class="iee-card">
        <h3>Time</h3>
        <p class="iee-big">{view.time}</p>
        {view.date && <p>{view.date}</p>}
        {(view.season || view.moon) && <p class="iee-muted">{[capitalize(view.season), view.moon].filter(Boolean).join(' · ')}</p>}
        {view.festival && <p>Today is {view.festival}.</p>}
      </section>

      {shown('player.identity') && (p.name || p.race || p.appearance) && (
        <section class="iee-card">
          <h3>You</h3>
          <p>{[p.name, p.race].filter(Boolean).join(', ')}</p>
          {p.appearance && <p class="iee-muted">{p.appearance}</p>}
          {view.activity && <p>Now: {view.activity}</p>}
        </section>
      )}

      {shown('place.current') && (
        <section class="iee-card">
          <h3>Where</h3>
          {chain.length === 0 ? (
            <p class="iee-muted">Not known yet.</p>
          ) : (
            <>
              <p class="iee-big" data-testid="iee-state-place">
                {capitalize(placeLabel(chain[0]!))}
              </p>
              {chain.length > 1 && <p class="iee-muted">in {chain.slice(1).map(placeLabel).join(', in ')}</p>}
              {chain[0]!.description && <p>{chain[0]!.description}</p>}
            </>
          )}
        </section>
      )}

      {shown('scene.present') && (
        <section class="iee-card">
          <h3>With you</h3>
          {world.scene.present.length === 0 ? (
            <p class="iee-muted">Nobody.</p>
          ) : (
            <ul class="iee-list" data-testid="iee-state-present">
              {world.scene.present.map((id) => {
                const n = world.npcs[id];
                if (!n) return null;
                return (
                  <li key={id}>
                    <strong>{capitalize(npcLabel(n))}</strong>
                    {n.description && shown('npc.description') && <span class="iee-muted"> · {n.description}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {(shown('scene.mood') || shown('scene.tension')) && (
            <p class="iee-muted">
              {[shown('scene.mood') && world.scene.mood, shown('scene.tension') && capitalize(describe(ctx.scale('tension'), world.scene.tension))]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </section>
      )}

      {met.length > 0 && (
        <section class="iee-card">
          <h3>People you have met</h3>
          <ul class="iee-list">
            {met.map((n) => {
              const where = n.placeId ? world.places[n.placeId] : undefined;
              return (
                <li key={n.id}>
                  <strong>{capitalize(npcLabel(n))}</strong>
                  <span class="iee-muted">
                    {' '}
                    · {world.scene.present.includes(n.id) ? 'here' : `last seen ${ago(world, n.lastSeen)}${where ? `, ${placeLabel(where)}` : ''}`}
                    {n.status === 'dead' ? ' · dead' : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </Sheet>
  );
}
