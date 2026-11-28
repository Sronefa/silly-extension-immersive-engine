import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import type { AttributeId, Wound } from '../../systems/body';
import {
  article,
  ATTRIBUTES,
  attrLabel,
  attributeWord,
  BUILDS,
  capabilities,
  compareRaces,
  currentAttributes,
  DISEASES,
  formatLength,
  formatMass,
  knownConditions,
  needViews,
  potentialHint,
  profile,
  RACES,
  SEXES,
  sizeWords,
  SKILLS,
  tierName,
  treatOptions,
  treatPatches,
  woundWords,
} from '../../systems/body';
import { encumbrance, restraints } from '../../systems/inventory';
import { capitalize } from '../../systems/tracker';
import { Sheet } from '../Drawer';

/** The races the comparison line names (all 24 would be a wall of text). */
const COMMON_RACES = ['human', 'elf', 'dwarf', 'orc', 'halfling', 'giant'];

/**
 * Self: your own body as you feel it. Words first; meters and numbers are behind toggles. Wounds open their
 * treatment menu on tap. Nothing here shows what the character could not know (an incubating illness, a hidden curse).
 */
export function SelfSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!world) return <Sheet title="Self">No world loaded.</Sheet>;
  const ctx = app.context(world);
  const shown = (id: string) => ctx.visibility(id) === 'shown';
  const s = app.settings.value.tracker;
  const body = world.body;
  const p = profile(body, world.clock.seconds);
  const toggle = (key: 'meters' | 'numbers') => app.updateSettings((x) => ({ ...x, tracker: { ...x.tracker, [key]: !x.tracker[key] } }));
  const act = (patches: Parameters<EngineApp['act']>[0]) => setMessage(app.act(patches));

  return (
    <Sheet
      title="Self"
      actions={
        <>
          <button type="button" class={`iee-btn${s.meters ? ' iee-btn--primary' : ''}`} onClick={() => toggle('meters')} data-testid="iee-self-meters" aria-pressed={s.meters}>
            Meters
          </button>
          <button type="button" class={`iee-btn${s.numbers ? ' iee-btn--primary' : ''}`} onClick={() => toggle('numbers')} aria-pressed={s.numbers}>
            Numbers
          </button>
        </>
      }
    >
      {message && (
        <p class="iee-error" role="alert" data-testid="iee-self-message">
          {message}
        </p>
      )}
      {body.status !== 'awake' && (
        <section class="iee-card iee-card--alert" data-testid="iee-self-status">
          <p class="iee-big">{body.status === 'dead' ? 'You are dead.' : body.status === 'asleep' ? 'You are asleep.' : 'You are unconscious.'}</p>
          {body.statusReason && <p class="iee-muted">{capitalize(body.statusReason)}.</p>}
        </section>
      )}

      <section class="iee-card">
        <h3>Body</h3>
        <p>
          {capitalize(p.race.name)}, {sizeWords(body, p)}, {body.build} build{body.ageYears ? `, ${Math.round(body.ageYears)} years old` : ''}.
        </p>
        {s.numbers && (
          <p class="iee-muted">
            {formatLength(p.heightCm)}, {formatMass(p.massKg)} · lifts {formatMass(capabilities(body).liftKg)}, carries {formatMass(capabilities(body).carryKg)} all day · walks{' '}
            {capabilities(body).walkKmh.toFixed(1)} km/h
          </p>
        )}
        <p class="iee-muted">You are {encumbrance(world).word}.</p>
        <button type="button" class="iee-btn" onClick={() => setEditing(!editing)} data-testid="iee-body-edit">
          {editing ? 'Close' : 'Edit body'}
        </button>
        {editing && <BodyEditor app={app} world={world} />}
      </section>

      {shown('body.needs') && (
        <section class="iee-card" data-testid="iee-self-needs">
          <h3>How you feel</h3>
          <ul class="iee-needs">
            {needViews(world).map((n) => (
              <li key={n.id} class={n.urgency >= 70 ? 'is-urgent' : n.urgency > 0 ? 'is-warn' : ''} data-testid={`iee-need-${n.id}`}>
                <span class="iee-needs__label">{n.label}</span>
                <span class="iee-needs__word">{n.word}</span>
                {s.meters && (
                  <span class="iee-meter" aria-label={`${Math.round(n.level)} of 100`}>
                    <span style={{ width: `${Math.max(2, Math.min(100, n.level))}%` }} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Restraints world={world} />

      {shown('body.wounds') && (
        <section class="iee-card" data-testid="iee-self-wounds">
          <h3>Wounds</h3>
          {body.wounds.length === 0 ? (
            <p class="iee-muted">No wounds.</p>
          ) : (
            body.wounds.map((w) => <WoundRow key={w.id} world={world} wound={w} open={open === w.id} onToggle={() => setOpen(open === w.id ? null : w.id)} act={act} />)
          )}
          {body.diseases
            .filter((d) => d.known && d.stage !== 'incubating')
            .map((d) => (
              <p key={d.id}>
                <strong>{capitalize(DISEASES[d.diseaseId]?.name ?? d.diseaseId)}</strong>
                {d.stage === 'recovering' ? ' · getting better' : ` · ${DISEASES[d.diseaseId]?.symptoms ?? ''}`}
              </p>
            ))}
          {body.marks.length > 0 && <p class="iee-muted">Marks: {body.marks.join(', ')}.</p>}
        </section>
      )}

      {shown('body.conditions') && knownConditions(body, world.clock.seconds).length > 0 && (
        <section class="iee-card">
          <h3>Conditions</h3>
          <ul class="iee-list">
            {knownConditions(body, world.clock.seconds).map((c) => (
              <li key={c.id}>
                <strong>{capitalize(c.name)}</strong>
                {c.about && <span class="iee-muted"> · {c.about}</span>}
                {c.permanent && <span class="iee-muted"> · lasting</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {shown('body.attributes') && <Attributes world={world} numbers={s.numbers} />}
    </Sheet>
  );
}

function Restraints({ world }: { world: World }) {
  const r = restraints(world);
  if (r.items.length === 0) return null;
  const effects: string[] = [];
  if (r.wrists === 'behind') effects.push('Your hands are bound behind your back: you cannot reach your things, dress, treat wounds or break a fall.');
  if (r.wrists === 'front') effects.push('Your wrists are bound together: no two-handed work, and you cannot dress your upper body.');
  if (r.ankles) effects.push('Your ankles are chained: no running, only short steps.');
  if (r.gagged) effects.push('You are gagged: only muffled sounds come out.');
  if (r.blind) effects.push('You are blindfolded: you know the world by sound, smell and touch.');
  if (r.collared) effects.push('You wear a collar.');
  return (
    <section class="iee-card iee-card--alert" data-testid="iee-self-restraints">
      <h3>Restrained</h3>
      {effects.map((e) => (
        <p key={e}>{e}</p>
      ))}
      <p class="iee-muted">{r.items.map((i) => `${i.name}${i.restraint?.locked ? ' (locked)' : ''}`).join(', ')}</p>
    </section>
  );
}

function WoundRow({ world, wound, open, onToggle, act }: { world: World; wound: Wound; open: boolean; onToggle: () => void; act: (p: Parameters<EngineApp['act']>[0]) => void }) {
  const options = open ? treatOptions(world, wound) : [];
  return (
    <div class="iee-wound" data-testid="iee-wound">
      <button type="button" class="iee-listbtn" onClick={onToggle} aria-expanded={open}>
        {capitalize(woundWords(wound))}
      </button>
      {open && (
        <div class="iee-sub" data-testid="iee-treat-menu">
          {options.length === 0 && <p class="iee-muted">Nothing more you can do for it but rest.</p>}
          {options.map((o) => (
            <div key={o.action} class="iee-treat">
              <button type="button" class="iee-btn" disabled={o.blocked !== null} onClick={() => act(treatPatches(world, wound, o))} data-testid={`iee-treat-${o.action}`}>
                {o.label}
              </button>
              <span class="iee-muted">
                {o.blocked ?? `${o.minutes} min${o.uses.length > 0 ? ` · uses ${o.uses.map((u) => u.name).join(', ')}` : ''}`}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Attributes({ world, numbers }: { world: World; numbers: boolean }) {
  const body = world.body;
  const p = profile(body, world.clock.seconds);
  const cur = currentAttributes(body, world.clock.seconds);
  const [which, setWhich] = useState<AttributeId | null>(null);
  const skills = Object.entries(body.skills).filter(([, s]) => s.xp > 0);
  return (
    <section class="iee-card" data-testid="iee-self-attributes">
      <h3>What you are like</h3>
      <ul class="iee-attrs">
        {ATTRIBUTES.map((a) => {
          const c = cur[a];
          const hint = potentialHint(a, body);
          return (
            <li key={a}>
              <button type="button" class="iee-listbtn" onClick={() => setWhich(which === a ? null : a)}>
                <strong>{attrLabel(a)}</strong>: {attributeWord(a, c.value, p.race)}
                {c.reasons.length > 0 && <span class="iee-muted"> (for now: {c.reasons.join(', ')})</span>}
                {numbers && (
                  <span class="iee-muted">
                    {' '}
                    · {c.value.toFixed(1)} of {c.trained.toFixed(1)}
                  </span>
                )}
              </button>
              {which === a && (
                <div class="iee-sub">
                  <p>{compareRaces(a, c.trained, COMMON_RACES.filter((id) => RACES[id] && id !== world.body.race)).map((x) => `${x.word} for ${article(x.race)} ${x.race}`).join('; ')}.</p>
                  {hint && <p class="iee-muted">{hint}</p>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <h3>Skills</h3>
      {skills.length === 0 ? (
        <p class="iee-muted">Nothing practised yet. You learn by doing.</p>
      ) : (
        <ul class="iee-list">
          {skills
            .sort((x, y) => y[1].xp - x[1].xp)
            .map(([id, sk]) => (
              <li key={id}>
                {SKILLS.skills[id]?.name ?? id}: <strong>{tierName(sk.xp)}</strong>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

/** Base body profile: race, sex, age, height, weight and build (conditions rewrite it on top). */
function BodyEditor({ app, world }: { app: EngineApp; world: World }) {
  const b = world.body;
  const [form, setForm] = useState({ race: b.race, sex: b.sex, ageYears: String(b.ageYears), heightCm: String(b.heightCm), massKg: String(b.massKg), build: b.build });
  const save = () => {
    const race = RACES[form.race] ? form.race : b.race;
    const heightCm = Number(form.heightCm) > 0 ? Number(form.heightCm) : b.heightCm;
    const massKg = Number(form.massKg) > 0 ? Number(form.massKg) : b.massKg;
    const ageYears = Number(form.ageYears) >= 0 ? Number(form.ageYears) : b.ageYears;
    const patches: Patch[] = [{ type: 'body.profile', payload: { race, sex: form.sex, ageYears, heightCm, massKg, build: form.build } }];
    // A new race brings its average attributes as the trained values, and room above them.
    if (race !== b.race)
      for (const a of ATTRIBUTES) patches.push({ type: 'body.attribute', payload: { attribute: a, trained: RACES[race]!.attributes[a], potential: RACES[race]!.attributes[a] * 1.4 } });
    if (race !== b.race && !world.player.race) patches.push({ type: 'player.set', payload: { race: RACES[race]!.name } });
    app.correct(patches, 'user');
  };
  const set = (k: keyof typeof form) => (e: Event) => setForm({ ...form, [k]: (e.currentTarget as HTMLInputElement).value });
  return (
    <div class="iee-sub" data-testid="iee-body-editor">
      <div class="iee-row">
        <label class="iee-field">
          <span>Race</span>
          <select class="iee-input" value={form.race} onChange={set('race')} data-testid="iee-body-race">
            {Object.entries(RACES).map(([id, r]) => (
              <option key={id} value={id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label class="iee-field">
          <span>Sex</span>
          <select class="iee-input" value={form.sex} onChange={set('sex')}>
            {SEXES.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label class="iee-field">
          <span>Build</span>
          <select class="iee-input" value={form.build} onChange={set('build')}>
            {BUILDS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="iee-row">
        <label class="iee-field">
          <span>Age (years)</span>
          <input class="iee-input" inputMode="numeric" value={form.ageYears} onInput={set('ageYears')} />
        </label>
        <label class="iee-field">
          <span>Height (cm)</span>
          <input class="iee-input" inputMode="decimal" value={form.heightCm} onInput={set('heightCm')} data-testid="iee-body-height" />
        </label>
        <label class="iee-field">
          <span>Weight (kg)</span>
          <input class="iee-input" inputMode="decimal" value={form.massKg} onInput={set('massKg')} />
        </label>
      </div>
      <button type="button" class="iee-btn iee-btn--primary" onClick={save} data-testid="iee-body-save">
        Save body
      </button>
    </div>
  );
}
