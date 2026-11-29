import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import type { World } from '../../core/world';
import { activeConditions, currentAttributes, pain, profile } from '../body/profile';
import type { AttributeId } from '../body/schema';
import { skillTier } from '../body/skills';
import { meditationRoll, prayerRoll } from '../magic/engine';
import { sanityStage } from '../magic/sanity';
import type { Grade } from '../mechanics/grades';
import { gradeFromMargin, normalCdf, normalRoll } from '../mechanics/grades';
import type { MiniGame, MiniGameResult, Stakes } from '../minigames/framework';
import { moodOf } from '../life/mood';
import { PLAYER } from '../people/schema';

/**
 * Endurance holds (agreed): pressure against a reserve (Strength, Endurance or Willpower by game), weakened by
 * fatigue, hunger, injury, pain, drink and low spirits. You can give in at any moment. A failed compulsion means the
 * engine takes over and plays the obeyed action; breaking can leave lasting trauma or conditioning. The phone screen
 * (press and hold, brace on the peaks) comes with the game screens; in chat the hold auto-resolves here.
 * Mind and soul: "is it real?", prayer, meditation and dream walking.
 */

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : d);

export interface Reserve {
  /** In attribute points (10 = an average rested adult). */
  value: number;
  why: string[];
}

/** The reserve a hold draws on, after everything that wears it down. */
export function reserveOf(world: Readonly<World>, attrs: AttributeId[]): Reserve {
  const cur = currentAttributes(world.body, world.clock.seconds);
  const why: string[] = [];
  let v = attrs.reduce((s, a) => s + cur[a].value, 0) / attrs.length;
  const n = world.body.needs;
  if (n.fatigue > 40) {
    v -= (n.fatigue - 40) / 15;
    why.push('tired');
  }
  if (n.reserveKcal < -3000) {
    v -= 1;
    why.push('hungry');
  }
  const p = pain(world.body);
  if (p > 20) {
    v -= p / 25;
    why.push('in pain');
  }
  if (activeConditions(world.body, world.clock.seconds).some((c) => /drunk|tipsy/i.test(c.name))) {
    v -= attrs.includes('willpower') ? 1.5 : 0.5;
    why.push('drink');
  }
  const mood = moodOf(world, PLAYER);
  if (mood < -10) {
    v -= 1;
    why.push('low spirits');
  }
  return { value: Math.max(0.5, Math.round(v * 10) / 10), why };
}

interface HoldParams {
  opponent: string;
  /** Their reserve or the pressure, in the same points. */
  pressure: number;
  giveIn: boolean;
  detail: string;
  /** How far there is to fall, m (holding on). */
  heightM: number;
}

function holdMargin(mine: number, theirs: number): number {
  return (mine - theirs) / 3;
}

function holdGame(o: {
  id: string;
  name: string;
  skill: string;
  attrs: AttributeId[];
  triggers: string[];
  pressure: (w: Readonly<World>, d: Record<string, unknown>) => number;
  risk: string[];
  gain: (p: HoldParams) => string;
  seconds: [number, number];
  resolve: (w: Readonly<World>, p: HoldParams, grade: Grade) => { facts: string[]; patches: Patch[] };
}): MiniGame<HoldParams> {
  return {
    id: o.id,
    name: o.name,
    core: 'endurance',
    skill: o.skill,
    playedBy: 'both',
    mode: 'touch',
    triggers: o.triggers,
    params: (w, input) => {
      const d = input.details ?? {};
      return { opponent: str(d.opponent, input.target || 'them'), pressure: o.pressure(w, d), giveIn: d.giveIn === true || /give in|surrender|yield|confess|obey/i.test(str(d.choice)), detail: str(d.topic, str(d.compulsion, input.target)), heightM: Math.max(0.2, num(d.heightM, 2)) };
    },
    requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
    stakes: (w, p): Stakes => ({ risk: o.risk, gain: [o.gain(p)], seconds: o.seconds, chance: p.giveIn ? 0 : Math.max(0.02, Math.min(0.98, normalCdf(holdMargin(reserveOf(w, o.attrs).value + skillTier(w.body, o.skill) * 0.4, p.pressure) + 0.35))) }),
    autoResolve: (w, p, rng: RandomSource): MiniGameResult => {
      if (p.giveIn) {
        const r = o.resolve(w, p, 'failure');
        return { grade: 'failure', seconds: o.seconds[0], facts: ['They give in.', ...r.facts], patches: r.patches };
      }
      const res = reserveOf(w, o.attrs);
      const grade = gradeFromMargin(normalRoll(() => rng.next()) + holdMargin(res.value + skillTier(w.body, o.skill) * 0.4, p.pressure));
      const r = o.resolve(w, p, grade);
      if (res.why.length) r.facts.push(`(Worn down by: ${res.why.join(', ')}.)`);
      return { grade, seconds: Math.round(o.seconds[0] + (o.seconds[1] - o.seconds[0]) * rng.next()), facts: r.facts, patches: r.patches };
    },
  };
}

const tired = (w: Readonly<World>, by: number): Patch => ({ type: 'body.needs', payload: { fatigue: Math.min(100, w.body.needs.fatigue + by) } });

export const armWrestling = holdGame({
  id: 'arm-wrestling',
  name: 'Arm wrestling',
  skill: 'athletics',
  attrs: ['strength'],
  triggers: ['arm wrestle', 'arm-wrestle', 'arm wrestling', 'wrestle his arm', 'wrestle her arm'],
  pressure: (_w, d) => num(d.strength, num(d.pressure, 11)),
  risk: ['losing face (and the bet)', 'a wrenched arm'],
  gain: (p) => `beating ${p.opponent}`,
  seconds: [20, 120],
  resolve: (w, p, g) => {
    const patches: Patch[] = [tired(w, 10)];
    if (g === 'disaster') patches.push({ type: 'body.wound.add', payload: { type: 'bruise', part: 'right arm', severity: 2, cause: 'a wrenched arm at arm wrestling' } });
    const facts = { disaster: [`${p.opponent} slams their arm down so hard something tears.`], failure: [`${p.opponent} forces their arm down.`], partial: ['A long straining stalemate; it ends in a draw or a lucky slip.'], success: [`They push ${p.opponent}'s arm down.`], triumph: [`They slam ${p.opponent}'s arm down almost at once; the crowd roars.`] }[g];
    return { facts, patches };
  },
});

/** Drink tolerance: big, heavy bodies and some races hold more. */
export function tolerance(world: Readonly<World>): number {
  const p = profile(world.body, world.clock.seconds);
  const raceT = /dwarf|orc|ogre|giant|minotaur/.test(p.raceId) ? 1.3 : /pixie|halfling|gnome|elf/.test(p.raceId) ? 0.8 : 1;
  return Math.max(0.2, (p.massKg / 70) ** 0.7 * raceT);
}

export const drinkingContest = holdGame({
  id: 'drinking-contest',
  name: 'Drinking contest',
  skill: 'athletics',
  attrs: ['endurance', 'willpower'],
  triggers: ['drinking contest', 'drinking game', 'out-drink', 'outdrink', 'drink him under the table', 'drink her under the table'],
  pressure: (_w, d) => num(d.pressure, 10),
  risk: ['falling down drunk', 'a sore head tomorrow'],
  gain: (p) => `out-drinking ${p.opponent}`,
  seconds: [1200, 3600],
  resolve: (w, p, g) => {
    const drinks = { disaster: 9, failure: 7, partial: 6, success: 6, triumph: 7 }[g] / tolerance(w);
    const level = drinks > 8 ? 'blind drunk' : drinks > 5 ? 'drunk' : 'tipsy';
    const patches: Patch[] = [
      { type: 'body.intake', payload: { kcal: Math.round(drinks * 150), waterL: drinks * 0.4 } },
      { type: 'body.condition.add', payload: { id: 'c-drunk', name: level === 'tipsy' ? 'Tipsy' : 'Drunk', kind: 'drug', about: `${level} after a drinking contest`, durationS: Math.round(Math.min(12, drinks) * 3600 * 0.8), permanent: false, known: true, effects: { attributes: { dexterity: level === 'blind drunk' ? 0.5 : 0.75, wits: level === 'blind drunk' ? 0.5 : 0.75, agility: 0.8 } } } },
    ];
    if (g === 'disaster') patches.push({ type: 'body.status', payload: { status: 'unconscious', reason: 'drank themself senseless' } });
    const facts = { disaster: [`They slide under the table, senseless; ${p.opponent} wins.`], failure: [`${p.opponent} out-drinks them; they are ${level}.`], partial: [`Neither will stop; they call it even, both ${level}.`], success: [`${p.opponent} gives up first; they are ${level} but standing.`], triumph: [`They drink ${p.opponent} under the table and still walk straight-ish.`] }[g];
    return { facts, patches };
  },
});

export const resistInterrogation = holdGame({
  id: 'resist-interrogation',
  name: 'Resisting interrogation',
  skill: 'deception',
  attrs: ['willpower'],
  triggers: ['resist the interrogation', 'refuse to talk', 'keep silent under', 'not tell them anything', 'hold out against the questions', 'withstand torture', 'resist interrogation'],
  pressure: (w, d) => num(d.pressure, 10) + pain(w.body) / 20,
  risk: ['breaking and telling the truth', 'a scar on the mind'],
  gain: () => 'keeping the secret',
  seconds: [1800, 7200],
  resolve: (w, p, g) => {
    const topic = p.detail || 'what they want to know';
    const patches: Patch[] = [{ type: 'body.needs', payload: { stress: Math.min(100, w.body.needs.stress + 25) } }];
    if (g === 'disaster') patches.push({ type: 'psyche.trauma', payload: { kind: 'trauma', text: `broke under questioning by ${p.opponent}`, trigger: `${p.opponent}, or a room like that one`, strength: 0.8 } });
    const facts = {
      disaster: [`ENGINE: they break completely and tell ${p.opponent} the truth about ${topic}, more than was asked.`],
      failure: [`ENGINE: they break and tell ${p.opponent} the real truth about ${topic}.`],
      partial: [`They give a half truth about ${topic}: something real but not the heart of it.`],
      success: [`They hold out; ${p.opponent} gets nothing true about ${topic}.`],
      triumph: [`They hold out and feed ${p.opponent} a lie that will be believed.`],
    }[g];
    return { facts, patches };
  },
});

export const stayingAwake = holdGame({
  id: 'staying-awake',
  name: 'Staying awake',
  skill: 'survival',
  attrs: ['willpower', 'endurance'],
  triggers: ['stay awake', 'keep watch all night', 'fight sleep', 'not fall asleep', 'keep my eyes open'],
  pressure: (w) => 6 + w.body.needs.sleepNeedH * 0.8 + Math.max(0, w.body.needs.awake / 3600 - 16) * 0.4,
  risk: ['microsleeps', 'falling asleep on watch'],
  gain: () => 'staying awake',
  seconds: [3600, 4 * 3600],
  resolve: (_w, _p, g) => {
    const patches: Patch[] = [];
    if (g === 'disaster') patches.push({ type: 'body.status', payload: { status: 'asleep', reason: 'fell asleep despite trying not to' } });
    const facts = { disaster: ['They fall asleep without meaning to.'], failure: ['Their head keeps dropping; several minutes are simply gone (microsleeps).'], partial: ['They stay awake, but drift for a moment now and then.'], success: ['They stay awake.'], triumph: ['They stay sharp and awake.'] }[g];
    return { facts, patches };
  },
});

export const resistCompulsion = holdGame({
  id: 'resist-compulsion',
  name: 'Resisting a compulsion',
  skill: 'devotion',
  attrs: ['willpower'],
  triggers: ['resist the compulsion', 'resist the urge', 'fight the charm', 'resist the command', 'resist the spell', 'fight it off', 'resist the voice'],
  pressure: (w, d) => num(d.power, 5) * 1.6 + (sanityStage(w.psyche.sanity).stage === 'compulsions' ? 3 : 0),
  risk: ['the engine taking over and doing it for you', 'being conditioned'],
  gain: () => 'staying yourself',
  seconds: [5, 60],
  resolve: (_w, p, g) => {
    const what = p.detail || (_w.psyche.compulsion?.text ?? 'what the compulsion demands');
    const patches: Patch[] = [];
    if (g === 'disaster') patches.push({ type: 'psyche.trauma', payload: { kind: 'conditioning', text: `obeys ${p.opponent} more easily`, trigger: p.opponent, strength: 0.6 } });
    const facts = {
      disaster: [`ENGINE TAKES OVER: they obey at once and fully: ${what}. Narrate it as done, from the inside; something in them bent and stayed bent.`],
      failure: [`ENGINE TAKES OVER: they obey: ${what}. Narrate it as done before they can stop themselves.`],
      partial: [`They half resist: they start to obey (${what}) and wrench themselves back.`],
      success: ['They throw it off.'],
      triumph: ['They throw it off and feel exactly where it came from.'],
    }[g];
    return { facts, patches };
  },
});

export const holdingOn = holdGame({
  id: 'holding-on',
  name: 'Holding on',
  skill: 'climbing',
  attrs: ['strength', 'endurance'],
  triggers: ['hold on', 'hang on', 'cling to', 'keep my grip', "don't let go", 'grab on to'],
  pressure: (w, d) => 7 + num(d.shaking, 1) * 2 + Math.max(0, w.body.needs.fatigue - 30) / 20,
  risk: ['falling'],
  gain: () => 'keeping their grip',
  seconds: [10, 300],
  resolve: (w, p, g) => {
    const patches: Patch[] = [tired(w, 15)];
    const ratio = profile(w.body, w.clock.seconds).heightCm / 170;
    const fallM = p.heightM;
    // Square-cube: small bodies take falls far better than big ones.
    const safe = 2.2 * Math.sqrt(ratio < 1 ? 1 / ratio : ratio);
    if (g === 'disaster' || g === 'failure') {
      const sev = Math.max(1, Math.min(5, Math.round((fallM / safe) * (g === 'disaster' ? 2 : 1.3))));
      if (fallM > safe * 0.5) patches.push({ type: 'body.wound.add', payload: { type: sev >= 3 ? 'fracture' : 'bruise', part: sev >= 3 ? 'left leg' : 'back', severity: sev, cause: `fell ${Math.round(fallM * 10) / 10} m` } });
    }
    const facts = { disaster: [`Their grip tears loose at the worst moment and they fall.`], failure: ['Their fingers give out and they fall.'], partial: ['They slip, catch themself, and hang on by a hair.'], success: ['They hold on.'], triumph: ['They hold on easily and find a better grip.'] }[g];
    return { facts, patches };
  },
});

/* ---------- mind and soul ---------- */

interface RealParams {
  id: string | null;
  text: string;
  power: number;
}

export const isItReal: MiniGame<RealParams> = {
  id: 'is-it-real',
  name: 'Is it real?',
  core: 'mind',
  skill: 'insight',
  playedBy: 'character',
  mode: 'turn',
  triggers: ['is it real', 'is this real', 'test if it is real', 'pinch myself', 'touch it to see', 'disbelieve', 'see through the illusion'],
  params: (w, input) => {
    const u = [...w.psyche.unreal].reverse().find((x) => !x.revealed);
    return { id: u?.id ?? null, text: u?.text ?? input.target, power: num(input.details?.power, sanityStage(w.psyche.sanity).stage === 'hallucinations' ? 6 : 4) };
  },
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
  stakes: (w, p): Stakes => ({ risk: ['believing a lie'], gain: ['the truth'], seconds: [10, 120], chance: normalCdf((currentAttributes(w.body, w.clock.seconds).wits.value + skillTier(w.body, 'insight') * 1.2 - p.power * 1.4) / 4 + 0.35) }),
  autoResolve: (w, p, rng): MiniGameResult => {
    const v = (currentAttributes(w.body, w.clock.seconds).wits.value + skillTier(w.body, 'insight') * 1.2 - p.power * 1.4) / 4;
    const grade = gradeFromMargin(normalRoll(() => rng.next()) + v);
    const patches: Patch[] = [];
    const ok = grade === 'success' || grade === 'triumph' || grade === 'partial';
    if (p.id && ok) patches.push({ type: 'psyche.reveal', payload: { id: p.id } });
    const u = p.id ? w.psyche.unreal.find((x) => x.id === p.id) : null;
    const facts = !p.id
      ? [ok ? `It is real: ${p.text || 'what they see'} is truly there.` : 'They cannot be sure either way.']
      : ok
        ? [`They see through it: ${u!.text} is not real${u!.truth ? ` (${u!.truth})` : ''}.`]
        : [grade === 'disaster' ? `They are certain it is real (${u!.text}), and it feels more real than ever.` : `They cannot tell; ${u!.text} seems real enough.`];
    return { grade, seconds: 60, facts, patches };
  },
};

interface PrayParams {
  minutes: number;
  ritual: boolean;
}

export const prayer: MiniGame<PrayParams> = {
  id: 'prayer',
  name: 'Prayer',
  core: 'mind',
  skill: 'devotion',
  playedBy: 'character',
  mode: 'turn',
  triggers: ['pray to', 'say a prayer', 'kneel and pray', 'pray for', 'perform the rite', 'make an offering', 'hold a ritual'],
  params: (_w, input) => ({ minutes: Math.max(5, Math.min(180, num(input.details?.minutes, 15))), ritual: input.details?.ritual === true || /rite|ritual|offering|sacrifice/i.test(input.target) }),
  requirements: (w) => (!w.faith.god ? 'They have no god to pray to' : w.faith.cutOff ? 'Their god has turned away from them' : null),
  stakes: (_w, p): Stakes => ({ risk: ['an indifferent silence'], gain: ['Favor'], seconds: [p.minutes * 60, p.minutes * 60], chance: 0.8 }),
  autoResolve: (w, p, rng): MiniGameResult => {
    const r = prayerRoll(w, p.minutes, p.ritual, rng);
    return { grade: r.grade, seconds: p.minutes * 60, facts: [r.grade === 'triumph' ? 'The prayer is heard; they feel their god close.' : r.grade === 'disaster' ? 'The prayer feels hollow and wrong.' : 'They pray.'], patches: r.patches.filter((x) => x.type !== 'clock.advance' && x.type !== 'body.skill.use') };
  },
};

export const meditation: MiniGame<{ minutes: number }> = {
  id: 'meditation',
  name: 'Meditation',
  core: 'mind',
  skill: 'devotion',
  playedBy: 'character',
  mode: 'turn',
  triggers: ['meditate', 'calm my mind', 'breathe slowly and clear my mind', 'centre myself', 'center myself'],
  params: (_w, input) => ({ minutes: Math.max(5, Math.min(180, num(input.details?.minutes, 30))) }),
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
  stakes: (_w, p): Stakes => ({ risk: ['a restless mind'], gain: ['calm', 'a steadier mind'], seconds: [p.minutes * 60, p.minutes * 60], chance: 0.75 }),
  autoResolve: (w, p, rng): MiniGameResult => {
    const r = meditationRoll(w, p.minutes, rng);
    return { grade: r.grade, seconds: p.minutes * 60, facts: [r.grade === 'failure' || r.grade === 'disaster' ? 'Their thoughts will not settle.' : 'Their breathing slows and the mind quiets.'], patches: r.patches.filter((x) => x.type !== 'clock.advance' && x.type !== 'body.skill.use') };
  },
};

export const dreamWalking: MiniGame<{ who: string; gifted: boolean }> = {
  id: 'dream-walking',
  name: 'Dream walking',
  core: 'mind',
  skill: 'arcana',
  playedBy: 'character',
  mode: 'llm',
  triggers: ['enter her dream', 'enter his dream', 'enter their dream', 'walk in dreams', 'lucid dream', 'dream walk'],
  params: (w, input) => ({ who: input.target || 'their own dream', gifted: Boolean(w.character.draft?.esoteric?.prophecy || w.character.draft?.esoteric?.dream) || Object.values(w.magic.grimoire).some((s) => s.essence === 'mind') }),
  requirements: (w, p) => (w.body.status !== 'asleep' && !/dream/.test(p.who) ? 'They must be asleep (or entering a sleeper’s dream)' : !p.gifted ? 'Walking in dreams takes a gift or mind magic' : null),
  stakes: (): Stakes => ({ risk: ['nightmares that follow you out', 'sanity'], gain: ['what the dream shows'], seconds: [1800, 3 * 3600], chance: 0.55 }),
  autoResolve: (w, p, rng): MiniGameResult => {
    const v = (currentAttributes(w.body, w.clock.seconds).willpower.value - 10) / 4 + skillTier(w.body, 'arcana') * 0.3;
    const grade = gradeFromMargin(normalRoll(() => rng.next()) + v);
    const patches: Patch[] = grade === 'disaster' ? [{ type: 'psyche.sanity', payload: { delta: -6, why: 'lost in a nightmare' } }] : [];
    const facts = { disaster: [`They are caught in ${p.who}'s nightmare and cannot wake for a long while.`], failure: ['The dream slips away; they only half remember it.'], partial: [`They enter ${p.who} but cannot steer it.`], success: [`They walk in ${p.who} lucid and can steer it a little.`], triumph: [`They walk in ${p.who} fully lucid; the dream bends to them.`] }[grade];
    return { grade, seconds: 3600, facts, patches };
  },
};

export const ENDURANCE_GAMES = [armWrestling, drinkingContest, resistInterrogation, stayingAwake, resistCompulsion, holdingOn];
export const MIND_GAMES = [isItReal, prayer, meditation, dreamWalking];
