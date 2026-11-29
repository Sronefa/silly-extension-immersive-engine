import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { CRAFTING, knowsRecipe, planCraft, QUALITY_WORDS, RECIPES } from '../../systems/crafting/engine';
import { isCarried } from '../../systems/inventory/rules';
import { Sheet } from '../Drawer';

type Tab = 'make' | 'try' | 'potions';
const TABS: { id: Tab; label: string }[] = [
  { id: 'make', label: 'Make' },
  { id: 'try', label: 'Experiment' },
  { id: 'potions', label: 'Potions' },
];

type Run = (r: string | null, note?: string | null) => void;
interface TabProps {
  app: EngineApp;
  world: Readonly<World>;
  run: Run;
}

function Make({ app, world, run }: TabProps) {
  const known = Object.keys(RECIPES)
    .filter((id) => knowsRecipe(world, id))
    .sort((a, b) => RECIPES[a]!.name.localeCompare(RECIPES[b]!.name));
  return (
    <div class="iee-card" data-testid="iee-crafts-make">
      <h3>What you know how to make</h3>
      {known.length === 0 && <p class="iee-muted">No recipes yet. Learn from someone, or experiment.</p>}
      {known.map((id) => {
        const r = RECIPES[id]!;
        const plan = planCraft(world, id);
        const k = world.crafting.known[id];
        return (
          <div key={id} class="iee-magic__spell" data-testid="iee-crafts-recipe">
            <p>
              <strong>{r.name}</strong>
              <span class="iee-muted">
                {' '}
                · {CRAFTING.stations[r.station]?.name ?? r.station} · about {r.minutes >= 60 ? `${Math.round(r.minutes / 60)} hours` : `${r.minutes} minutes`}
                {k && k.made > 0 ? ` · made ${k.made}, best ${QUALITY_WORDS[k.best ?? 0]}` : ''}
              </span>
            </p>
            <p class="iee-muted">Needs {r.inputs.map((i) => `${i.qty} ${i.of.replace(/#/g, '').replace(/\|/g, ' or ')}`).join(', ')}</p>
            {plan.why && <p class="iee-hud__warning">{plan.why}</p>}
            <button
              type="button"
              class="iee-chip"
              disabled={!!plan.why}
              onClick={() => {
                const x = app.craft(id);
                run(x.error, x.text);
              }}
              data-testid={`iee-crafts-make-${id}`}
            >
              Make it
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Experiment({ app, world, run }: TabProps) {
  const items = Object.values(world.items)
    .filter((i) => isCarried(world, i) && i.loc.at !== 'worn')
    .sort((a, b) => a.name.localeCompare(b.name));
  const [picked, setPicked] = useState<string[]>([]);
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id].slice(-4));
  return (
    <div class="iee-card" data-testid="iee-crafts-try">
      <h3>Try things together</h3>
      <p class="iee-muted">Pick two to four things you carry. It takes time and may spoil them.</p>
      {items.length === 0 && <p class="iee-muted">You carry nothing to try.</p>}
      <div class="iee-talk__chips">
        {items.map((i) => (
          <button type="button" key={i.id} class={`iee-chip${picked.includes(i.id) ? ' is-on' : ''}`} onClick={() => toggle(i.id)} data-testid="iee-crafts-try-item">
            {i.name}
          </button>
        ))}
      </div>
      <button
        type="button"
        class="iee-btn"
        disabled={picked.length < 2}
        onClick={() => {
          const x = app.experiment(picked);
          run(x.error, x.text);
          setPicked([]);
        }}
        data-testid="iee-crafts-try-go"
      >
        Experiment
      </button>
    </div>
  );
}

function Potions({ app, world, run }: TabProps) {
  const potions = Object.values(world.items).filter((i) => isCarried(world, i) && i.tags.includes('potion'));
  return (
    <div class="iee-card" data-testid="iee-crafts-potions">
      <h3>Potions and draughts</h3>
      {potions.length === 0 && <p class="iee-muted">You carry none.</p>}
      {potions.map((p) => (
        <p key={p.id}>
          {p.name}
          {p.qty > 1 ? ` ×${p.qty}` : ''}{' '}
          <button type="button" class="iee-chip" onClick={() => run(app.drinkPotion(p.id), `You drink the ${p.name}.`)} data-testid="iee-crafts-drink">
            Drink
          </button>
        </p>
      ))}
    </div>
  );
}

export function CraftsSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [tab, setTab] = useState<Tab>('make');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!world) {
    return (
      <Sheet title="Crafts">
        <p class="iee-muted">No world loaded.</p>
      </Sheet>
    );
  }
  const run: Run = (r, n = null) => {
    setError(r);
    setNote(r ? null : n);
  };
  const props = { app, world, run };
  return (
    <Sheet title="Crafts">
      <div class="iee-talk__chips" role="tablist">
        {TABS.map((t) => (
          <button type="button" key={t.id} role="tab" aria-selected={tab === t.id} class={`iee-chip${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)} data-testid={`iee-crafts-tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <p class="iee-hud__warning">{error}</p>}
      {note && (
        <p class="iee-card" data-testid="iee-crafts-note">
          {note}
        </p>
      )}
      {tab === 'make' && <Make {...props} />}
      {tab === 'try' && <Experiment {...props} />}
      {tab === 'potions' && <Potions {...props} />}
    </Sheet>
  );
}
