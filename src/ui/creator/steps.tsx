import { useState } from 'preact/hooks';
import type { AttributeId } from '../../systems/body';
import { ATTRIBUTES, attrLabel, attributeWord, formatLength, formatMass, raceById, SKILLS } from '../../systems/body';
import type { Draft, StepId } from '../../systems/creator';
import {
  adultAge,
  applyPreset,
  apparentAgeWord,
  bodySummary,
  bustWord,
  courageWord,
  esotericAllowed,
  fatWord,
  grantedSkills,
  hairLengthWord,
  heightWord,
  hipsWord,
  knobChoices,
  knobsOf,
  LOOKS,
  lookPrompt,
  lookWords,
  maxAge,
  muscleWord,
  OPTIONS,
  potentialAttributes,
  raceCost,
  raceOf,
  shouldersWord,
  skillTierCost,
  startHeight,
  startOf,
  startRequirements,
  STARTS,
  toneWord,
  trainedAttributes,
} from '../../systems/creator';
import { deleteTemplate, edit, replaceDraft, step, templates } from './store';
import { Cards, Chips, CostTag, PhraseList, Select, Skulls, TextField, WordSlider } from './widgets';

/** The thirteen creator steps. Each reads the draft signal and edits it through `edit`. */

type P = { d: Draft };

const toggle = <T,>(list: readonly T[], v: T, max = 99): T[] => (list.includes(v) ? list.filter((x) => x !== v) : list.length >= max ? [...list] : [...list, v]);

// ---------------------------------------------------------------------------------------------------------

export function ModeStep({ d }: P) {
  return (
    <>
      <Cards
        testid="iee-cr-mode"
        value={d.mode}
        options={[
          { id: 'balanced', name: 'Balanced', blurb: `A budget of ${OPTIONS.budget.balanced} points. Hard starts and flaws give points back.` },
          { id: 'sandbox', name: 'Sandbox', blurb: 'No budget: build anyone. The world still treats them realistically.' },
        ]}
        onPick={(id) => edit((x) => void (x.mode = id as Draft['mode']))}
      />
      <TextField label="Your idea, in a line or two (the AI suggests read it)" value={d.concept} max={600} multiline placeholder="A wood elf archer sold into slavery who hides a noble birth" onChange={(v) => edit((x) => void (x.concept = v))} testid="iee-cr-concept" />
      {templates.value.length > 0 && (
        <section class="iee-card">
          <h3>Saved characters</h3>
          <ul class="iee-list">
            {templates.value.map((t) => (
              <li key={t.name} class="iee-row">
                <span class="iee-grow">
                  <strong>{t.name}</strong> <span class="iee-muted">{LOOKS.presets[t.draft.preset]?.name ?? t.draft.race}</span>
                </span>
                <button
                  type="button"
                  class="iee-btn"
                  onClick={() => {
                    replaceDraft(structuredClone(t.draft));
                    step.value = 'review';
                  }}
                >
                  Use
                </button>
                <button type="button" class="iee-btn iee-btn--icon" aria-label={`Delete ${t.name}`} onClick={() => void deleteTemplate(t.name)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function OriginStep({ d }: P) {
  const current = LOOKS.presets[d.preset];
  const [group, setGroup] = useState(current?.group ?? 'common');
  const presets = Object.entries(LOOKS.presets).filter(([, p]) => p.group === group);
  return (
    <>
      <Chips label="Sex" options={[{ id: 'female', name: 'Woman' }, { id: 'male', name: 'Man' }, { id: 'other', name: 'Other' }] as const} value={d.sex} onPick={(sex) => edit((x) => applyPreset({ ...x, sex }, x.preset))} testid="iee-cr-sex" />
      <Chips label="Kind" options={LOOKS.groups.map((g) => ({ id: g.id, name: g.label }))} value={group} onPick={setGroup} />
      <Cards
        testid="iee-cr-presets"
        value={d.preset}
        options={presets.map(([id, p]) => ({ id, name: p.name, blurb: p.blurb, cost: raceCost(raceById(p.race)) }))}
        onPick={(id) => edit((x) => applyPreset(x, id))}
      />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function BodyStep({ d }: P) {
  const race = raceOf(d);
  const sum = bodySummary(d);
  const sandbox = d.mode === 'sandbox';
  const lo = Math.max(5, Math.round(sum.avgHeightCm * (sandbox ? 0.05 : 0.8)));
  const hi = Math.round(sum.avgHeightCm * (sandbox ? 4 : 1.2));
  const x = OPTIONS.extras;
  return (
    <>
      <p class="iee-big" data-testid="iee-cr-body-sum">
        {formatLength(sum.heightCm)}, {formatMass(sum.massKg)}
        <span class="iee-muted"> (average {race.name}: {formatLength(sum.avgHeightCm)})</span>
      </p>
      <WordSlider label="Height" min={lo} max={hi} value={d.heightCm} word={`${heightWord(d.heightCm / sum.avgHeightCm)} for ${race.plural}`} onChange={(v) => edit((y) => void (y.heightCm = v))} testid="iee-cr-height" />
      <WordSlider label="Age" min={adultAge(race)} max={maxAge(race)} value={Math.max(adultAge(race), d.ageYears)} word={`${d.ageYears} years`} onChange={(v) => edit((y) => void (y.ageYears = v))} testid="iee-cr-age" />
      <WordSlider label="Looks" min={18} max={100} value={d.look.apparentAge} word={apparentAgeWord(d.look.apparentAge)} onChange={(v) => edit((y) => void (y.look.apparentAge = v))} />
      <WordSlider label="Muscle" value={d.muscle} word={muscleWord(d.muscle)} onChange={(v) => edit((y) => void (y.muscle = v))} testid="iee-cr-muscle" />
      <WordSlider label="Body fat" value={d.fat} word={fatWord(d.fat, d.sex)} onChange={(v) => edit((y) => void (y.fat = v))} />
      <WordSlider label="Shoulders" value={d.look.shape.shoulders} word={shouldersWord(d.look.shape.shoulders)} onChange={(v) => edit((y) => void (y.look.shape.shoulders = v))} />
      {d.sex !== 'male' && <WordSlider label="Bust" value={d.look.shape.bust} word={bustWord(d.look.shape.bust)} onChange={(v) => edit((y) => void (y.look.shape.bust = v))} />}
      <WordSlider label="Hips" value={d.look.shape.hips} word={hipsWord(d.look.shape.hips)} onChange={(v) => edit((y) => void (y.look.shape.hips = v))} />
      <details class="iee-card">
        <summary>More about the body</summary>
        <div class="iee-fieldrow">
          <Select label="Hand" value={d.extras.handedness} options={x.handedness} onChange={(v) => edit((y) => void (y.extras.handedness = v))} />
          <Select label="Eyesight" value={d.extras.eyesight} options={x.eyesight} onChange={(v) => edit((y) => void (y.extras.eyesight = v))} />
          <Select label="Hearing" value={d.extras.hearing} options={x.hearing} onChange={(v) => edit((y) => void (y.extras.hearing = v))} />
          <Select label="Climate" value={d.extras.climate} options={x.climate} onChange={(v) => edit((y) => void (y.extras.climate = v))} />
          <Select label="Constitution" value={d.extras.constitution} options={x.constitution} onChange={(v) => edit((y) => void (y.extras.constitution = v))} />
          <Select label="Diet" value={d.extras.diet} options={x.diet} onChange={(v) => edit((y) => void (y.extras.diet = v))} />
          <Select label="Aging" value={d.extras.aging} options={x.aging} onChange={(v) => edit((y) => void (y.extras.aging = v))} />
        </div>
      </details>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function LookPreview({ d }: P) {
  const words = lookWords(d);
  const p = lookPrompt(d, 'portrait');
  return (
    <section class="iee-card iee-lookprev" data-testid="iee-cr-lookwords">
      <p>{words.map((w) => w.word).join(', ')}</p>
      <details>
        <summary>Image prompt</summary>
        <p class="iee-mono" data-testid="iee-cr-prompt">
          {p.prompt}
        </p>
      </details>
    </section>
  );
}

export function LookStep({ d, onDetails, busy }: P & { onDetails: () => void; busy: boolean }) {
  const o = LOOKS.options;
  const l = d.look;
  const [tab, setTab] = useState<'look' | 'parts' | 'changes' | 'style'>('look');
  const set = (f: (look: Draft['look']) => void) => edit((y) => void f(y.look));
  return (
    <>
      <LookPreview d={d} />
      <Chips options={[{ id: 'look', name: 'Face and hair' }, { id: 'parts', name: 'Body parts' }, { id: 'changes', name: 'Changes and marks' }, { id: 'style', name: 'Image style' }] as const} value={tab} onPick={setTab} testid="iee-cr-looktabs" />
      {tab === 'look' && (
        <>
          <Chips label="Skin" options={o.covers} value={l.skin.cover} onPick={(v) => set((x) => void (x.skin.cover = v))} />
          {l.skin.color ? (
            <TextField label="Color" value={l.skin.color} onChange={(v) => set((x) => void (x.skin.color = v))} />
          ) : (
            <WordSlider label="Tone" value={l.skin.tone} word={toneWord(l.skin.tone)} onChange={(v) => set((x) => void (x.skin.tone = v))} />
          )}
          <Chips label="Hair color" options={o.hairColors} value={l.hair.color} onPick={(v) => set((x) => void (x.hair.color = v))} testid="iee-cr-haircolor" />
          <WordSlider label="Hair length" value={l.hair.length} word={hairLengthWord(l.hair.length)} onChange={(v) => set((x) => void (x.hair.length = v))} />
          <Chips label="Hair style" options={o.hairStyles} value={l.hair.style} onPick={(v) => set((x) => void (x.hair.style = v))} />
          <Chips label="Hair texture" options={o.textures} value={l.hair.texture} onPick={(v) => set((x) => void (x.hair.texture = v))} />
          <Chips label="Eye color" options={o.eyeColors} value={l.eyes.color} onPick={(v) => set((x) => void (x.eyes.color = v))} />
          <Chips label="Eye shape" options={o.eyeShapes} value={l.eyes.shape} onPick={(v) => set((x) => void (x.eyes.shape = v))} />
          <Chips label="Face" options={o.faceShapes} value={l.face.shape} onPick={(v) => set((x) => void (x.face.shape = v))} />
          <PhraseList label="Features" values={l.face.features} suggestions={o.features} onChange={(v) => set((x) => void (x.face.features = v))} />
          <PhraseList label="Details" values={l.details} onChange={(v) => set((x) => void (x.details = v))} />
          <button type="button" class="iee-btn" disabled={busy} onClick={onDetails} data-testid="iee-cr-details">
            {busy ? 'Thinking…' : 'AI adds a few details'}
          </button>
        </>
      )}
      {tab === 'parts' && (
        <>
          <Chips label="Ears" options={o.ears} value={l.ears} onPick={(v) => set((x) => void (x.ears = v))} />
          <Chips label="Horns" options={['', ...o.horns].map((v) => ({ id: v, name: v || 'none' }))} value={l.horns} onPick={(v) => set((x) => void (x.horns = v))} />
          <Chips label="Tail" options={['', ...o.tails].map((v) => ({ id: v, name: v || 'none' }))} value={l.tail} onPick={(v) => set((x) => void (x.tail = v))} />
          <Chips label="Wings" options={['', ...o.wings].map((v) => ({ id: v, name: v || 'none' }))} value={l.wings} onPick={(v) => set((x) => void (x.wings = v))} />
          <Chips label="Lower body" options={o.lower} value={l.lower as (typeof o.lower)[number]} onPick={(v) => set((x) => void (x.lower = v))} />
          <Chips label="Voice" options={o.voices} value={l.voice} onPick={(v) => set((x) => void (x.voice = x.voice === v ? '' : v))} />
          <Chips label="Scent" options={o.scents} value={l.scent} onPick={(v) => set((x) => void (x.scent = x.scent === v ? '' : v))} />
          <Chips label="Usual clothes" options={o.clothing} value={l.clothing} onPick={(v) => set((x) => void (x.clothing = v))} />
        </>
      )}
      {tab === 'changes' && <ChangesTab d={d} />}
      {tab === 'style' && (
        <>
          <Chips label="Image style" options={o.styles} value={l.styles} onPick={(v) => set((x) => void (x.styles = toggle(x.styles, v, 6)))} testid="iee-cr-styles" />
          <Chips label="Prompt format" options={[{ id: 'tags', name: 'Tags (anime models)' }, { id: 'natural', name: 'A sentence (natural models)' }] as const} value={l.format} onPick={(v) => set((x) => void (x.format = v))} />
          <p class="iee-muted">The style is used for every picture in this world, so the album looks like one set.</p>
        </>
      )}
    </>
  );
}

function ChangesTab({ d }: P) {
  const o = LOOKS.options;
  const [part, setPart] = useState(o.changeParts[0] ?? 'left hand');
  const [kind, setKind] = useState<'missing' | 'prosthetic'>('missing');
  const [material, setMaterial] = useState(o.prosthetics[0] ?? 'wood');
  return (
    <>
      <section class="iee-card">
        <h3>Missing or replaced parts</h3>
        {d.look.changes.length === 0 && <p class="iee-muted">None.</p>}
        <ul class="iee-list">
          {d.look.changes.map((c, i) => (
            <li key={`${c.part}-${i}`} class="iee-row">
              <span class="iee-grow">{c.kind === 'missing' ? `no ${c.part}` : `${c.material} ${c.part}`}</span>
              <button type="button" class="iee-btn iee-btn--icon" aria-label="Remove" onClick={() => edit((y) => void y.look.changes.splice(i, 1))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <div class="iee-fieldrow">
          <Select label="Part" value={part} options={o.changeParts} onChange={setPart} />
          <Select label="Kind" value={kind} options={[{ id: 'missing', name: 'Missing' }, { id: 'prosthetic', name: 'Prosthetic' }]} onChange={(v) => setKind(v as 'missing' | 'prosthetic')} />
          {kind === 'prosthetic' && <Select label="Made of" value={material} options={o.prosthetics} onChange={setMaterial} />}
        </div>
        <button type="button" class="iee-btn" onClick={() => edit((y) => void y.look.changes.push({ part, kind, material: kind === 'prosthetic' ? material : '' }))}>
          Add
        </button>
        <p class="iee-muted">A lost part is a real handicap in the game, not only a look.</p>
      </section>
      <PhraseList label="Scars, tattoos, brands, piercings" values={d.look.marks} onChange={(v) => edit((y) => void (y.look.marks = v))} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function BackgroundStep({ d }: P) {
  const bg = d.background;
  const set = (f: (b: Draft['background']) => void) => edit((y) => void f(y.background));
  const [role, setRole] = useState(OPTIONS.roles[0]?.id ?? 'friend');
  const [rname, setRname] = useState('');
  return (
    <>
      <h3>Upbringing</h3>
      <Cards options={OPTIONS.upbringings} value={bg.upbringing} onPick={(v) => set((b) => void (b.upbringing = v))} testid="iee-cr-upbringing" />
      <h3>Standing</h3>
      <Cards options={OPTIONS.classes} value={bg.class} onPick={(v) => set((b) => void (b.class = v))} testid="iee-cr-class" />
      <div class="iee-fieldrow">
        <TextField label="Homeland" value={bg.region} placeholder="the river towns of the south" onChange={(v) => set((b) => void (b.region = v))} />
        <Select label="Legal status" value={OPTIONS.legal.includes(bg.legal) ? bg.legal : OPTIONS.legal[0]!} options={OPTIONS.legal} onChange={(v) => set((b) => void (b.legal = v))} />
        <TextField label="Titles" value={bg.titles} onChange={(v) => set((b) => void (b.titles = v))} />
      </div>
      <Chips label="Reputation" options={OPTIONS.reputations} value={bg.reputation} onPick={(v) => set((b) => void (b.reputation = v))} />
      <Chips label="Reading" options={OPTIONS.literacy} value={bg.literacy} onPick={(v) => set((b) => void (b.literacy = v))} />
      <Chips label="Languages (the first is free)" options={OPTIONS.languages} value={bg.languages} onPick={(v) => set((b) => void (b.languages = b.languages.length === 1 && b.languages[0] === v ? b.languages : toggle(b.languages, v, 8)))} />
      <TextField label="Your story so far" value={bg.story} max={1500} multiline onChange={(v) => set((b) => void (b.story = v))} />
      <section class="iee-card">
        <h3>People in your life</h3>
        <ul class="iee-list">
          {bg.relations.map((r, i) => (
            <li key={`${r.role}-${i}`} class="iee-row">
              <span class="iee-grow">
                {OPTIONS.roles.find((x) => x.id === r.role)?.name ?? r.role}: {r.name || <span class="iee-muted">named at the start</span>}
              </span>
              <button type="button" class="iee-btn iee-btn--icon" aria-label="Remove" onClick={() => set((b) => void b.relations.splice(i, 1))}>
                ✕
              </button>
            </li>
          ))}
        </ul>
        <div class="iee-fieldrow">
          <Select label="Who" value={role} options={OPTIONS.roles} onChange={setRole} />
          <TextField label="Name (empty: the AI names them)" value={rname} onChange={setRname} />
        </div>
        <button
          type="button"
          class="iee-btn"
          disabled={bg.relations.length >= 8}
          onClick={() => {
            set((b) => void b.relations.push({ role, name: rname.trim(), about: '' }));
            setRname('');
          }}
        >
          Add
        </button>
      </section>
      <h3>Trade-offs</h3>
      <p class="iee-muted">Each one is a real part of the game: an enemy hunts you, a wound aches in the cold.</p>
      <Cards options={OPTIONS.tradeoffs} value={bg.tradeoffs} onPick={(v) => set((b) => void (b.tradeoffs = toggle(b.tradeoffs, v, 10)))} testid="iee-cr-tradeoffs" />
      {bg.tradeoffs.includes('talent') && (
        <Chips label="Natural talent for" options={ATTRIBUTES.map((a) => ({ id: a, name: attrLabel(a) }))} value={d.talent ?? ''} onPick={(a) => edit((y) => void (y.talent = a as AttributeId))} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function StartStep({ d }: P) {
  const start = startOf(d);
  const [cat, setCat] = useState(start.cat as string);
  const list = STARTS.starts.filter((s) => s.cat === cat);
  const reqs = startRequirements(d);
  const pick = (id: string) => edit((y) => void (y.start = { id, knobs: {}, shrink: false }));
  return (
    <>
      <Chips options={STARTS.categories.map((c) => ({ id: c.id, name: c.label }))} value={cat} onPick={setCat} testid="iee-cr-startcats" />
      <p class="iee-muted">{STARTS.categories.find((c) => c.id === cat)?.about}</p>
      <Cards testid="iee-cr-starts" value={start.id} options={list.map((s) => ({ id: s.id, name: s.name, blurb: s.blurb, cost: -s.refund, badge: <Skulls n={s.danger} /> }))} onPick={pick} />
      {start.cat === cat && (
        <section class="iee-card" data-testid="iee-cr-startdetail">
          <h3>
            {start.name} <Skulls n={start.danger} />
          </h3>
          <p>{start.blurb}</p>
          <p class="iee-muted">You begin in {start.place.name}{start.spot ? `, ${start.spot.name}` : ''}.{start.gear === 'kit' ? ' You choose your gear.' : start.gear === 'none' ? ' You have nothing.' : start.gear === 'rags' ? ' You have rags.' : ' You have only your clothes.'}</p>
          {reqs.map((r) => (
            <p key={r.text} class={r.ok ? 'iee-muted' : 'iee-error'}>
              {r.text}{' '}
              {r.fix === 'shrink' && !r.ok && (
                <button type="button" class="iee-btn" onClick={() => edit((y) => void (y.start.shrink = true))} data-testid="iee-cr-shrink">
                  Shrink me to fit
                </button>
              )}
            </p>
          ))}
          {d.start.shrink && <p class="iee-muted">You start shrunk to {formatLength(startHeight(d))}. It is a curse: it may be lifted.</p>}
          {knobsOf(start).length > 0 && <h3>Tune it</h3>}
          {knobChoices(d, start).map(({ knob, option }) => (
            <div key={knob.id} class="iee-cfield">
              <span class="iee-cfield__label">{knob.label}</span>
              <div class="iee-chips" data-testid={`iee-cr-knob-${knob.id}`}>
                {knob.options.map((o) => (
                  <button key={o.id} type="button" class={`iee-chip${o.id === option.id ? ' is-on' : ''}`} aria-pressed={o.id === option.id} onClick={() => edit((y) => void (y.start.knobs[knob.id] = o.id))} data-id={o.id}>
                    {o.label} <CostTag value={-o.refund} />
                  </button>
                ))}
              </div>
              {option.text && <span class="iee-muted iee-small">{option.text}</span>}
            </div>
          ))}
          {start.waysOut.length > 0 && (
            <details>
              <summary>Ways out</summary>
              <ul>
                {start.waysOut.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

function potentialWords(trained: number, potential: number): string {
  const r = trained / Math.max(0.1, potential);
  if (r < 0.7) return 'much more in you';
  if (r < 0.9) return 'room to grow';
  if (r < 0.98) return '';
  return 'near your limit';
}

export function AttributesStep({ d }: P) {
  const race = raceOf(d);
  const trained = trainedAttributes(d);
  const potential = potentialAttributes(d);
  const c = OPTIONS.attributeCost;
  return (
    <>
      <p class="iee-muted">Your body sets the strong and quick ones; spend points to train any of them, or give some back.</p>
      <ul class="iee-list" data-testid="iee-cr-attrs">
        {ATTRIBUTES.map((a) => {
          const delta = d.attributes[a] ?? 0;
          const hint = potentialWords(trained[a], potential[a]);
          return (
            <li key={a} class="iee-row">
              <span class="iee-grow">
                <strong>{attrLabel(a)}</strong>: {attributeWord(a, trained[a], race)}
                {hint && <span class="iee-muted"> · {hint}</span>}
              </span>
              <button type="button" class="iee-btn iee-btn--icon" aria-label={`Lower ${a}`} disabled={delta <= -c.maxDown} onClick={() => edit((y) => void (y.attributes[a] = delta - 1))}>
                −
              </button>
              <button type="button" class="iee-btn iee-btn--icon" aria-label={`Raise ${a}`} disabled={delta >= c.maxUp && d.mode !== 'sandbox'} onClick={() => edit((y) => void (y.attributes[a] = delta + 1))} data-testid={`iee-cr-attr-up-${a}`}>
                +
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function SkillsStep({ d }: P) {
  const granted = grantedSkills(d);
  const max = d.mode === 'sandbox' ? 6 : OPTIONS.budget.skillTierMax;
  const [all, setAll] = useState(false);
  const ids = Object.keys(SKILLS.skills).filter((k) => all || (granted[k] ?? 0) > 0 || (d.skills[k] ?? 0) > 0);
  return (
    <>
      <p class="iee-muted">Your upbringing, school and start already teach some. Higher tiers cost more.</p>
      <ul class="iee-list" data-testid="iee-cr-skills">
        {ids.map((k) => {
          const g = granted[k] ?? 0;
          const t = Math.max(g, d.skills[k] ?? 0);
          return (
            <li key={k} class="iee-cfield">
              <span class="iee-cfield__label">
                {SKILLS.skills[k]!.name}: <strong>{SKILLS.tiers[t]?.name}</strong>
                {g > 0 && <span class="iee-muted"> (from your past)</span>}
              </span>
              <div class="iee-chips">
                {SKILLS.tiers.slice(0, max + 1).map((tier, i) => (
                  <button key={tier.name} type="button" class={`iee-chip${i === t ? ' is-on' : ''}`} disabled={i < g} onClick={() => edit((y) => void (y.skills[k] = i))} data-id={String(i)}>
                    {tier.name} <CostTag value={i > g ? skillTierCost(i) - skillTierCost(g) : 0} />
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
      <button type="button" class="iee-btn" onClick={() => setAll(!all)} data-testid="iee-cr-allskills">
        {all ? 'Show only yours' : 'Show every skill'}
      </button>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------

export function MagicStep({ d }: P) {
  const m = d.magic;
  const raceAff = OPTIONS.magic.raceAffinity[d.race] ?? {};
  return (
    <>
      <Cards options={OPTIONS.magic.paths.map((p) => ({ ...p, blurb: p.about }))} value={m.path} onPick={(v) => edit((y) => void (y.magic.path = v))} testid="iee-cr-magic" />
      {m.path !== 'none' && m.path !== 'divine' && (
        <section class="iee-card">
          <h3>Affinities</h3>
          {OPTIONS.magic.essences.map((e) => {
            const free = raceAff[e] ?? 0;
            const lvl = Math.max(free, m.essences[e] ?? 0);
            return (
              <div key={e} class="iee-cfield">
                <span class="iee-cfield__label">{e}</span>
                <div class="iee-chips">
                  {OPTIONS.magic.affinities.map((a) => (
                    <button key={a.id} type="button" class={`iee-chip${a.id === lvl ? ' is-on' : ''}`} disabled={a.id < free} onClick={() => edit((y) => void (y.magic.essences[e] = a.id))}>
                      {a.name} <CostTag value={a.id > free ? a.cost - (OPTIONS.magic.affinities[free]?.cost ?? 0) : 0} />
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      )}
      {m.path === 'divine' && <TextField label="Your god" value={m.god} onChange={(v) => edit((y) => void (y.magic.god = v))} />}
    </>
  );
}

export function MindStep({ d }: P) {
  const m = d.mind;
  const set = (f: (x: Draft['mind']) => void) => edit((y) => void f(y.mind));
  return (
    <>
      <Chips label="Temperament (up to two)" options={OPTIONS.temperaments} value={m.temperament} onPick={(v) => set((x) => void (x.temperament = toggle(x.temperament, v, 2)))} testid="iee-cr-temper" />
      <WordSlider label="Courage" value={m.courage} word={courageWord(m.courage, OPTIONS.courage)} onChange={(v) => set((x) => void (x.courage = v))} />
      <h3>Fighting</h3>
      <Cards options={OPTIONS.schools} value={m.school} onPick={(v) => set((x) => void (x.school = v))} />
      <PhraseList label="Beliefs" values={m.beliefs} suggestions={OPTIONS.beliefs} max={6} onChange={(v) => set((x) => void (x.beliefs = v))} />
      <PhraseList label="Quirks" values={m.quirks} suggestions={OPTIONS.quirks} max={6} onChange={(v) => set((x) => void (x.quirks = v))} />
      <PhraseList label="Fears" values={m.fears} suggestions={OPTIONS.fears} max={4} onChange={(v) => set((x) => void (x.fears = v))} />
      <TextField label="Anything else the narrator should know" value={m.notes} max={600} multiline onChange={(v) => set((x) => void (x.notes = v))} />
    </>
  );
}

export function EsotericStep({ d }: P) {
  return (
    <>
      <p class="iee-muted">Rare things. Most characters have none; one or two make a story.</p>
      {OPTIONS.esoteric
        .filter((e) => esotericAllowed(d, e.id))
        .map((e) => {
          const v = d.esoteric[e.id] ?? '';
          const set = (val: string) => edit((y) => void (y.esoteric[e.id] = val));
          return (
            <section key={e.id} class="iee-card" data-testid={`iee-cr-eso-${e.id}`}>
              <h3>
                {e.name} <CostTag value={e.cost} />
              </h3>
              <p class="iee-muted">{e.about}</p>
              {e.kind === 'flag' && (
                <label class="iee-check">
                  <input type="checkbox" checked={v === 'yes'} onChange={(ev) => set((ev.target as HTMLInputElement).checked ? 'yes' : '')} /> Yes
                </label>
              )}
              {e.kind === 'pick' && <Chips options={['', ...(e.options ?? [])].map((o) => ({ id: o, name: o || 'none' }))} value={v} onPick={set} />}
              {e.kind === 'text' && <TextField label="What is it" value={v} onChange={set} />}
            </section>
          );
        })}
    </>
  );
}

export function GearStep({ d }: P) {
  const start = startOf(d);
  if (start.gear !== 'kit') {
    const what = start.gear === 'none' ? 'nothing at all' : start.gear === 'rags' ? 'rags' : 'the clothes you wear';
    return (
      <p data-testid="iee-cr-nogear">
        {start.name}: you start with {what}
        {start.items.length > 0 ? ` and ${start.items.length} thing${start.items.length > 1 ? 's' : ''} the start gives you` : ''}. Whatever you get, you get in the story.
      </p>
    );
  }
  return (
    <>
      <Cards options={OPTIONS.gear.kits.map((k) => ({ ...k, blurb: k.items.join(', ') }))} value={d.gear.kit} onPick={(v) => edit((y) => void (y.gear.kit = v))} testid="iee-cr-kits" />
      <Chips label="Extra things" options={Object.keys(OPTIONS.gear.items)} value={d.gear.items} onPick={(v) => edit((y) => void (y.gear.items = toggle(y.gear.items, v, 20)))} />
    </>
  );
}

export const STEP_HELP: Partial<Record<StepId, string>> = {
  mode: 'How strict the build is, and your idea for the character.',
  origin: 'What you are.',
  body: 'Your body comes first: it sets your strength and speed.',
  look: 'How you look, in words. The picture is made from these words and stays the same.',
  background: 'Where you come from and who you know.',
  start: 'Where the story begins. Harder starts give points back.',
  attributes: 'Train what matters to you.',
  skills: 'What you know how to do.',
  magic: 'Whether you touch magic, and how.',
  mind: 'How you think, feel and fight.',
  esoteric: 'Secrets, bloodlines and strange gifts.',
  gear: 'What you carry.',
  review: 'Check everything, make your portrait and begin.',
};
