import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { AFFINITY_WORDS, componentWords, favorWord, GODS, godOf, incoherence, MAGIC, manaShareWord, manaWord, sanityStage, spellCost, zonesHere } from '../../systems/magic/index';
import type { Components, EssenceId } from '../../systems/magic/index';
import { EFFECTS, ESSENCE_IDS, FORMS } from '../../systems/magic/schema';
import { Select, TextField } from '../creator/widgets';
import { Sheet } from '../Drawer';

type Tab = 'spells' | 'research' | 'faith' | 'mind';
const TABS: { id: Tab; label: string }[] = [
  { id: 'spells', label: 'Spells' },
  { id: 'research', label: 'Research' },
  { id: 'faith', label: 'Faith' },
  { id: 'mind', label: 'Mind' },
];

type Run = (r: string | null, note?: string | null) => void;
interface TabProps {
  app: EngineApp;
  world: Readonly<World>;
  run: Run;
}

const ZONE_WORDS: Record<string, string> = { jam: 'Magic is smothered here', wild: 'Wild magic runs here', ley: 'A ley line runs here', holy: 'Holy ground', dark: 'A dark place' };

function Spells({ app, world, run }: TabProps) {
  const m = world.magic;
  const spells = Object.values(m.grimoire).sort((a, b) => a.name.localeCompare(b.name));
  const [target, setTarget] = useState('');
  const affinities = (Object.entries(m.affinity) as [EssenceId, number][]).filter(([, v]) => v > 0);
  const zones = zonesHere(world).filter((z) => z.known);
  return (
    <>
      <div class="iee-card" data-testid="iee-magic-mana">
        <h3>Mana: {manaWord(m.mana, m.maxMana)}</h3>
        <p class="iee-muted">{affinities.length ? `Feel for ${affinities.map(([e, v]) => `${MAGIC.essences[e]?.name ?? e}: ${AFFINITY_WORDS[v]}`).join(' · ')}` : 'No feel for any essence yet.'}</p>
        {zones.map((z) => (
          <p key={z.id} class="iee-hud__warning">
            {ZONE_WORDS[z.kind]}
          </p>
        ))}
      </div>
      <div class="iee-card" data-testid="iee-magic-spells">
        <h3>Grimoire</h3>
        {spells.length === 0 ? (
          <p class="iee-muted">You know no spells. Research one, or find a teacher.</p>
        ) : (
          <>
            <TextField label="Target (optional)" value={target} onChange={setTarget} max={80} testid="iee-magic-target" />
            {spells.map((s) => {
              const c = spellCost(world, s);
              return (
                <div key={s.id} class="iee-magic__spell" data-testid="iee-magic-spell">
                  <p>
                    <strong>{s.name}</strong>
                    <span class="iee-muted"> · {componentWords(s)}</span>
                  </p>
                  <p class="iee-muted">
                    Costs {manaShareWord(c.mana, m.maxMana)} of your mana
                    {c.sanity > 0 ? ' · costs sanity' : ''}
                    {c.favor > 0 ? ' · asks Favor' : ''}
                  </p>
                  <div class="iee-talk__chips">
                    <button
                      type="button"
                      class="iee-chip"
                      onClick={() => {
                        const r = app.cast(s.id, target.trim());
                        run(r.error, r.text);
                      }}
                      data-testid={`iee-magic-cast-${s.id}`}
                    >
                      Cast
                    </button>
                    <button
                      type="button"
                      class="iee-chip"
                      onClick={() => {
                        const r = app.scribe(s.id);
                        run(r.error, r.text);
                      }}
                      data-testid={`iee-magic-scribe-${s.id}`}
                    >
                      Scribe a scroll
                    </button>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
      {m.enchantments.length > 0 && (
        <div class="iee-card" data-testid="iee-magic-enchantments">
          <h3>Enchantments</h3>
          {m.enchantments.map((e) => (
            <p key={e.id}>
              {world.items[e.itemId]?.name ?? 'something'}: {e.spellName}
              <span class="iee-muted"> · {e.paused ? 'paused' : e.charge > 0.66 ? 'strong' : e.charge > 0.33 ? 'fading' : 'nearly gone'}</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

function Research({ app, world, run }: TabProps) {
  const r = world.magic.research;
  const spells = Object.values(world.magic.grimoire);
  const [name, setName] = useState('');
  const [base, setBase] = useState('');
  const [merge, setMerge] = useState('');
  const start = base ? world.magic.grimoire[base] : undefined;
  const [draft, setDraft] = useState<Components>({ essence: 'fire', form: 'bolt', effect: 'harm', power: 2, rangeM: 10, areaM: 0, durationS: 0, extras: [] });
  const pick = (id: string) => {
    setBase(id);
    const s = world.magic.grimoire[id];
    if (s) setDraft({ essence: s.essence, form: s.form, effect: s.effect, power: s.power, rangeM: s.rangeM, areaM: s.areaM, durationS: s.durationS, extras: [...s.extras] });
  };
  const set = (c: Partial<Components>) => setDraft({ ...draft, ...c });
  const why = incoherence(draft);
  const cost = spellCost(world, draft);
  return (
    <>
      {r && (
        <div class="iee-card" data-testid="iee-magic-project">
          <h3>{r.name}</h3>
          <p class="iee-muted">
            {componentWords(r.draft)} · {r.progress >= 0.75 ? 'nearly there' : r.progress >= 0.4 ? 'taking shape' : r.progress > 0 ? 'early days' : 'not begun'} · {Math.round(r.hours)} hours so far
          </p>
          {r.notes.length > 0 && (
            <ul class="iee-market__memory">
              {r.notes.slice(-4).map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <div class="iee-talk__chips">
            <button
              type="button"
              class="iee-chip"
              onClick={() => {
                const x = app.research(2);
                run(x.error, x.note);
              }}
              data-testid="iee-magic-research-2"
            >
              Work 2 hours
            </button>
            <button
              type="button"
              class="iee-chip"
              onClick={() => {
                const x = app.research(6);
                run(x.error, x.note);
              }}
              data-testid="iee-magic-research-6"
            >
              Work 6 hours
            </button>
            <button type="button" class="iee-chip" onClick={() => run(app.dropResearch())} data-testid="iee-magic-research-drop">
              Give it up
            </button>
          </div>
        </div>
      )}
      <div class="iee-card" data-testid="iee-magic-new">
        <h3>{r ? 'Start something else' : 'A new spell'}</h3>
        <TextField label="Name" value={name} onChange={setName} max={80} testid="iee-magic-research-name" />
        {spells.length > 0 && (
          <>
            <Select label="Start from" value={base} options={[{ id: '', name: 'Nothing (a new spell)' }, ...spells.map((s) => ({ id: s.id, name: s.name }))]} onChange={pick} testid="iee-magic-research-base" />
            {start && <Select label="Merge with" value={merge} options={[{ id: '', name: 'Nothing' }, ...spells.filter((s) => s.id !== base).map((s) => ({ id: s.id, name: s.name }))]} onChange={setMerge} testid="iee-magic-research-merge" />}
          </>
        )}
        <Select label="Essence" value={draft.essence} options={ESSENCE_IDS.map((e) => ({ id: e, name: MAGIC.essences[e]?.name ?? e }))} onChange={(v) => set({ essence: v as Components['essence'] })} testid="iee-magic-essence" />
        <Select label="Form" value={draft.form} options={FORMS} onChange={(v) => set({ form: v as Components['form'] })} testid="iee-magic-form" />
        <Select label="Effect" value={draft.effect} options={EFFECTS} onChange={(v) => set({ effect: v as Components['effect'] })} testid="iee-magic-effect" />
        <Select label="Power" value={String(draft.power)} options={Array.from({ length: 10 }, (_, i) => ({ id: String(i + 1), name: ['a candle', 'a spark', 'a torch', 'a bonfire', 'a house fire', 'a storm', 'a flood', 'a quake', 'a cataclysm', 'a siege'][i]! }))} onChange={(v) => set({ power: Number(v) })} testid="iee-magic-power" />
        <p class="iee-muted">{why ? `That makes no sense: ${why}.` : `It would cost ${manaShareWord(cost.mana, world.magic.maxMana)}.`}</p>
        <button
          type="button"
          class="iee-btn"
          disabled={!!why}
          onClick={() => {
            run(app.startResearch(name || `${MAGIC.essences[draft.essence]?.name ?? draft.essence} ${draft.effect}`, draft, base || null, merge || null));
            setName('');
          }}
          data-testid="iee-magic-research-start"
        >
          Begin the research
        </button>
      </div>
    </>
  );
}

function Faith({ app, world, run }: TabProps) {
  const f = world.faith;
  const god = godOf(world);
  const [choice, setChoice] = useState(Object.keys(GODS)[0] ?? '');
  if (!f.god) {
    const g = GODS[choice];
    return (
      <div class="iee-card" data-testid="iee-magic-worship">
        <h3>Choose a god</h3>
        <p class="iee-muted">This is for life. You can never change your god.</p>
        <Select label="God" value={choice} options={Object.entries(GODS).map(([id, x]) => ({ id, name: `${x.name}, ${x.title}` }))} onChange={setChoice} testid="iee-magic-god" />
        {g && (
          <>
            <p>{g.domains.join(', ')}</p>
            <p class="iee-muted">Asks: {g.keep.join('; ')}</p>
            <p class="iee-muted">Forbids: {g.forbid.join('; ')}</p>
          </>
        )}
        <button type="button" class="iee-btn" disabled={!g} onClick={() => g && run(app.worship(choice, g.name))} data-testid="iee-magic-swear">
          Swear yourself to {g?.name ?? 'them'}
        </button>
      </div>
    );
  }
  return (
    <>
      <div class="iee-card" data-testid="iee-magic-faith">
        <h3>{god?.name ?? f.godName}</h3>
        <p>{favorWord(f.favor, f.cutOff)}</p>
        {god && (
          <>
            <p class="iee-muted">Asks: {god.keep.join('; ')}</p>
            <p class="iee-muted">Forbids: {god.forbid.join('; ')}</p>
          </>
        )}
        {!f.cutOff && (
          <div class="iee-talk__chips">
            <button
              type="button"
              class="iee-chip"
              onClick={() => {
                const r = app.pray(15, false);
                run(r.error);
              }}
              data-testid="iee-magic-pray"
            >
              Pray (15 minutes)
            </button>
            <button
              type="button"
              class="iee-chip"
              onClick={() => {
                const r = app.pray(60, true);
                run(r.error);
              }}
              data-testid="iee-magic-ritual"
            >
              Hold a ritual (an hour)
            </button>
          </div>
        )}
      </div>
      {f.broken.length > 0 && (
        <div class="iee-card" data-testid="iee-magic-broken">
          <h3>Tenets broken</h3>
          <ul class="iee-market__memory">
            {f.broken.slice(-5).map((b, i) => (
              <li key={i}>{b.text}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Mind({ app, world, run }: TabProps) {
  const p = world.psyche;
  const st = sanityStage(p.sanity);
  const revealed = p.markUnreal ? p.unreal.filter((u) => u.revealed) : [];
  return (
    <>
      <div class="iee-card" data-testid="iee-magic-sanity">
        <h3>Your mind</h3>
        <p>{st.words}</p>
        <div class="iee-talk__chips">
          <button
            type="button"
            class="iee-chip"
            onClick={() => {
              const r = app.meditate(30);
              run(r.error);
            }}
            data-testid="iee-magic-meditate"
          >
            Meditate (30 minutes)
          </button>
          <button
            type="button"
            class="iee-chip"
            onClick={() => {
              const r = app.testReality();
              run(r.error, r.text);
            }}
            data-testid="iee-magic-real"
          >
            Is it real?
          </button>
        </div>
        <label class="iee-check">
          <input type="checkbox" checked={p.markUnreal} onChange={(e) => run(app.setMarkUnreal((e.target as HTMLInputElement).checked))} data-testid="iee-magic-mark-unreal" />
          <span>Tell me afterwards when something was not real</span>
        </label>
      </div>
      {p.trauma.length > 0 && (
        <div class="iee-card" data-testid="iee-magic-trauma">
          <h3>What stays with you</h3>
          <ul class="iee-market__memory">
            {p.trauma.map((t) => (
              <li key={t.id}>
                {t.text}
                {t.trigger ? <span class="iee-muted"> · set off by {t.trigger}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {revealed.length > 0 && (
        <div class="iee-card" data-testid="iee-magic-unreal">
          <h3>That was not real</h3>
          <ul class="iee-market__memory">
            {revealed.map((u) => (
              <li key={u.id}>
                {u.text}
                {u.truth ? <span class="iee-muted"> · {u.truth}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function MagicSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [tab, setTab] = useState<Tab>('spells');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (!world) {
    return (
      <Sheet title="Magic">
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
    <Sheet title="Magic and faith">
      <div class="iee-talk__chips" role="tablist">
        {TABS.map((t) => (
          <button type="button" key={t.id} role="tab" aria-selected={tab === t.id} class={`iee-chip${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)} data-testid={`iee-magic-tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <p class="iee-hud__warning">{error}</p>}
      {note && (
        <p class="iee-card" data-testid="iee-magic-note">
          {note}
        </p>
      )}
      {tab === 'spells' && <Spells {...props} />}
      {tab === 'research' && <Research {...props} />}
      {tab === 'faith' && <Faith {...props} />}
      {tab === 'mind' && <Mind {...props} />}
    </Sheet>
  );
}
