import type { Patch } from '../../core/patch';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { skillTier } from '../body/skills';
import { stowLocation } from '../inventory/actions';
import { itemId, makeItem } from '../inventory/make';
import { ITEM_TEMPLATES } from '../inventory/packs';
import { restraints } from '../inventory/rules';
import type { Grade } from '../mechanics/grades';
import { gradeFromMargin, normalCdf, normalRoll } from '../mechanics/grades';
import { rating } from '../mechanics/resolve';
import type { Core, MiniGame, MiniGameInput, MiniGameResult, Stakes } from '../minigames/framework';
import { PLAYER } from '../people/schema';
import { fromSeconds, seasonState } from '../time/calendar';
import { siteOf } from '../travel/geo';
import { weatherAt } from '../weather/model';
import type { Plan } from './engine';
import { craftChance, craftGrade, craftPatches, CRAFTING, planCraft, RECIPES, toolFor } from './engine';

/**
 * Crafting, gathering and camp games (agreed catalogue): smithing, cooking and alchemy work through recipes; fishing,
 * foraging (lookalikes, softened), tracking (signs age with time and rain) and the night camp read the land. Hands-on
 * screens reuse the rhythm, patience and tension cores later; in chat (and for the skilled) they auto-resolve here.
 */

const HOUR = 3600;
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : d);

/** The recipe the story or the menu means ("forge a knife", recipe id in details). */
export function recipeFor(game: string, input: MiniGameInput): string | null {
  const d = str(input.details?.recipe);
  if (d && RECIPES[d]) return d;
  const t = `${d} ${input.target}`.toLowerCase();
  const own = Object.entries(RECIPES).filter(([, r]) => r.game === game || game === 'any');
  return (own.find(([id, r]) => t.includes(id.replace(/-/g, ' ')) || t.includes(r.name.replace(/^an? /, '').toLowerCase()) || (ITEM_TEMPLATES[r.output]?.aliases ?? []).some((a) => t.includes(a))) ?? own[0])?.[0] ?? null;
}

function recipeGame(id: 'smithing' | 'cooking' | 'alchemy', name: string, core: Core, skill: string, triggers: string[]): MiniGame<Plan> {
  return {
    id,
    name,
    core,
    skill,
    playedBy: 'both',
    mode: 'touch',
    triggers,
    params: (w, input) => planCraft(w, recipeFor(id, input) ?? ''),
    requirements: (w, p) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : restraints(w).wrists !== 'free' ? 'Your hands are bound' : p.why),
    stakes: (w, p): Stakes => ({ risk: ['wasted materials', id === 'cooking' ? 'a burnt meal' : id === 'smithing' ? 'a burn at the forge' : 'a spoiled brew'], gain: [p.recipe.name], seconds: [p.recipe.minutes * 50, p.recipe.minutes * 70], chance: craftChance(w, p) }),
    autoResolve: (w, p, rng): MiniGameResult => {
      const grade = craftGrade(w, p, rng, true);
      const r = craftPatches(w, p, grade);
      // craftPatches moves the clock itself; the framework adds the seconds too, so take them out here.
      return { grade, seconds: p.recipe.minutes * 60, facts: r.facts, patches: r.patches.filter((x) => x.type !== 'clock.advance' && x.type !== 'body.skill.use') };
    },
  };
}

export const smithing = recipeGame('smithing', 'Smithing', 'rhythm', 'smithing', ['forge a', 'smith a', 'hammer out', 'at the anvil', 'make a blade', 'forge the']);
export const cooking = recipeGame('cooking', 'Cooking', 'patience', 'cooking', ['cook a', 'cook the', 'make a stew', 'bake', 'roast the', 'cook dinner', 'cook supper', 'make breakfast']);
export const alchemy = recipeGame('alchemy', 'Alchemy', 'patience', 'alchemy', ['brew a', 'brew the', 'make a potion', 'distil', 'mix a draught', 'alchemy']);

/* ---------- fishing ---------- */

interface FishParams {
  water: boolean;
  line: boolean;
  hours: number;
}

function waterHere(world: Readonly<World>): boolean {
  let id = world.player.placeId;
  const words: string[] = [];
  for (let i = 0; id && i < 6; i++) {
    const p = world.places[id];
    if (!p) break;
    words.push(p.name, p.knownAs, p.description);
    id = p.parentId;
  }
  return /\b(river|lake|sea|pond|stream|brook|coast|harbou?r|dock|shore|beach|ford|creek|loch)/i.test(words.join(' ')) || Boolean(siteOf(world, world.player.placeId)?.coast);
}

export const fishing: MiniGame<FishParams> = {
  id: 'fishing',
  name: 'Fishing',
  core: 'tension',
  skill: 'fishing',
  playedBy: 'both',
  mode: 'touch',
  triggers: ['go fishing', 'fish in', 'cast a line', 'catch fish', 'catch some fish', 'tickle trout'],
  params: (w, input) => ({ water: waterHere(w) || input.details?.water === true, line: Boolean(toolFor(w, 'fishing')), hours: Math.max(0.5, Math.min(6, num(input.details?.hours, 2))) }),
  requirements: (w, p) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : !p.water ? 'There is no water to fish here' : null),
  stakes: (w, p): Stakes => {
    const { value } = rating(w, 'fishing');
    return { risk: ['a wasted afternoon'], gain: ['fish for the pot'], seconds: [p.hours * HOUR, p.hours * HOUR], chance: normalCdf(value + (p.line ? 0.4 : -0.6) + 0.35) };
  },
  autoResolve: (w, p, rng): MiniGameResult => {
    const { value } = rating(w, 'fishing');
    const grade = gradeFromMargin(normalRoll(() => rng.next()) + value + (p.line ? 0.4 : -0.6) + Math.log2(p.hours) * 0.3);
    const n = { disaster: 0, failure: 0, partial: 1, success: 2, triumph: 4 }[grade];
    const patches: Patch[] = [];
    if (n > 0) {
      const it = makeItem(w, itemId(w, 'fresh fish'), 'raw-fish', { at: 'place', placeId: null }, { qty: 1 });
      it.uses = n;
      it.loc = stowLocation(w, it);
      patches.push({ type: 'item.add', payload: it });
    }
    if (grade === 'disaster') {
      const line = toolFor(w, 'fishing');
      if (line) patches.push({ type: 'item.update', payload: { id: line.id, changes: { state: { ...line.state, broken: true } } } });
    }
    const facts = [n > 0 ? `They catch ${n === 1 ? 'a single fish' : `${n} fish`}.` : grade === 'disaster' ? 'A big one snaps the line and is gone.' : 'Not a bite.'];
    return { grade, seconds: Math.round(p.hours * HOUR), facts, patches };
  },
};

/* ---------- foraging ---------- */

interface ForageParams {
  terrain: string;
  season: string;
  hours: number;
  wanted: string;
}

export const foraging: MiniGame<ForageParams> = {
  id: 'foraging',
  name: 'Foraging',
  core: 'patience',
  skill: 'herbalism',
  playedBy: 'character',
  mode: 'turn',
  triggers: ['forage', 'gather herbs', 'look for herbs', 'pick berries', 'gather berries', 'search for mushrooms', 'gather mushrooms'],
  params: (w, input) => {
    const site = siteOf(w, w.player.placeId);
    let season = 'summer';
    try {
      season = seasonState(fromSeconds(w.clock.seconds), w.settings.latitude).season;
    } catch {
      // keep summer
    }
    return { terrain: site?.terrain === 'swamp' ? 'marsh' : (site?.terrain ?? 'default'), season, hours: Math.max(0.5, Math.min(6, num(input.details?.hours, 1.5))), wanted: str(input.details?.herb, input.target).toLowerCase() };
  },
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
  stakes: (w, p): Stakes => {
    const { value } = rating(w, 'herbalism');
    return { risk: ['picking a lookalike'], gain: ['herbs and berries'], seconds: [p.hours * HOUR, p.hours * HOUR], chance: normalCdf(value + (p.season === 'winter' ? -1.2 : 0) + 0.35) };
  },
  autoResolve: (w, p, rng): MiniGameResult => {
    const { value } = rating(w, 'herbalism');
    const grade: Grade = gradeFromMargin(normalRoll(() => rng.next()) + value + (p.season === 'winter' ? -1.2 : p.season === 'autumn' ? 0.3 : 0) + Math.log2(p.hours) * 0.3);
    const pool = (CRAFTING.forage[p.terrain] ?? CRAFTING.forage.default!).filter((x) => x !== 'ghostcap');
    const want = pool.find((x) => p.wanted.includes(x) || (ITEM_TEMPLATES[x]?.aliases ?? []).some((a) => p.wanted.includes(a)));
    const finds = { disaster: 1, failure: 0, partial: 1, success: 2, triumph: 3 }[grade];
    const patches: Patch[] = [];
    const names: string[] = [];
    const key = `${w.id}|${w.clock.seconds}`;
    for (let i = 0; i < finds; i++) {
      let tpl = i === 0 && want ? want : pool[Math.floor(stableRoll('forage', key, i) * pool.length)]!;
      let mistaken = false;
      // A lookalike: on a disaster with little skill they pick the wrong thing and think it right (softened).
      if (grade === 'disaster' && CRAFTING.lookalikes[tpl] && skillTier(w.body, 'herbalism') < 3) mistaken = true;
      const shown = ITEM_TEMPLATES[tpl]!.name;
      if (mistaken) tpl = CRAFTING.lookalikes[tpl]!;
      const it = makeItem(w, itemId(w, shown, Object.fromEntries(names.map((n) => [`i-${n}`, 1]))), tpl, { at: 'place', placeId: null }, { name: shown, qty: 1 + Math.floor(stableRoll('forage-n', key, i) * 3) });
      if (mistaken) it.tags = [...it.tags, 'mistaken'].slice(0, 12);
      it.loc = stowLocation(w, it);
      patches.push({ type: 'item.add', payload: it });
      names.push(shown);
    }
    const facts = names.length ? [`They gather ${names.join(' and ')}.`] : ['They find nothing worth taking.'];
    if (grade === 'disaster') facts.push('(Hidden: one find is a poisonous lookalike they took for the real thing.)');
    return { grade, seconds: Math.round(p.hours * HOUR), facts, patches };
  },
};

/* ---------- tracking ---------- */

interface TrackParams {
  ageHours: number;
  rain: number;
  ground: string;
  quarry: string;
}

export const tracking: MiniGame<TrackParams> = {
  id: 'tracking',
  name: 'Tracking',
  core: 'patience',
  skill: 'tracking',
  playedBy: 'character',
  mode: 'turn',
  triggers: ['follow the tracks', 'follow their trail', 'track the', 'track them', 'follow the trail', 'read the tracks', 'look for tracks'],
  params: (w, input) => {
    let rain: number;
    try {
      rain = weatherAt(w, w.geo.pos.x, w.geo.pos.y, w.clock.seconds).precip;
    } catch {
      rain = 0;
    }
    return { ageHours: Math.max(0, num(input.details?.ageHours, 6)), rain: input.details?.rain === true ? Math.max(rain, 0.5) : rain, ground: str(input.details?.ground, 'soft'), quarry: input.target || 'them' };
  },
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
  stakes: (w, p): Stakes => {
    const { value } = rating(w, 'tracking');
    return { risk: ['losing the trail'], gain: [`where ${p.quarry} went`], seconds: [HOUR / 2, 3 * HOUR], chance: normalCdf(value - p.ageHours / 24 - p.rain * 1.5 + (p.ground === 'rock' ? -0.8 : p.ground === 'snow' || p.ground === 'mud' ? 0.6 : 0) + 0.35) };
  },
  autoResolve: (w, p, rng): MiniGameResult => {
    const { value } = rating(w, 'tracking');
    const grade = gradeFromMargin(normalRoll(() => rng.next()) + value - p.ageHours / 24 - p.rain * 1.5 + (p.ground === 'rock' ? -0.8 : p.ground === 'snow' || p.ground === 'mud' ? 0.6 : 0));
    const fresh = p.ageHours < 2 ? 'very fresh' : p.ageHours < 12 ? 'from today' : p.ageHours < 48 ? 'a day or two old' : 'old and fading';
    const facts = {
      disaster: [`They follow the wrong trail entirely, away from ${p.quarry}.`],
      failure: [`The signs of ${p.quarry} are lost${p.rain > 0.3 ? ' to the rain' : ''}.`],
      partial: [`They find the direction ${p.quarry} went, but little else; the trail is ${fresh}.`],
      success: [`They read the trail: ${p.quarry}, ${fresh}, and which way; they can follow it.`],
      triumph: [`They read the trail like a page: how many, how laden, how fast, ${fresh}, and where they are likely heading.`],
    }[grade];
    return { grade, seconds: grade === 'failure' ? HOUR / 2 : HOUR, facts, patches: [] };
  },
};

/* ---------- the night camp ---------- */

interface CampParams {
  fire: boolean;
  watch: boolean;
  site: string;
}

export const campcraft: MiniGame<CampParams> = {
  id: 'campcraft',
  name: 'Night camp',
  core: 'patience',
  skill: 'survival',
  playedBy: 'character',
  mode: 'turn',
  triggers: ['make camp', 'set up camp', 'pitch camp', 'camp for the night', 'build a shelter', 'make a fire for the night'],
  params: (w, input) => ({ fire: input.details?.fire !== false, watch: input.details?.watch === true || w.scene.present.length > 0, site: str(input.details?.site, input.target) }),
  requirements: (w) => (w.body.status !== 'awake' ? `You are ${w.body.status}` : null),
  stakes: (w): Stakes => {
    const { value } = rating(w, 'survival');
    return { risk: ['a cold, wet night', 'being found in the dark'], gain: ['a dry, safe night'], seconds: [HOUR / 2, HOUR], chance: normalCdf(value + 0.35) };
  },
  autoResolve: (w, p, rng): MiniGameResult => {
    const { value } = rating(w, 'survival');
    const grade = gradeFromMargin(normalRoll(() => rng.next()) + value + (Boolean(toolFor(w, 'fire-starter')) || Object.values(w.items).some((i) => i.template === 'tinderbox') ? 0.4 : -0.4));
    const patches: Patch[] = [];
    const facts: string[] = [];
    if (grade === 'disaster') facts.push(`A poor site${p.site ? ` (${p.site})` : ''}: wet ground, a fire that will not catch${p.watch ? '' : ', and no one keeping watch'}. Anyone prowling would find them easily.`);
    else if (grade === 'failure') facts.push('A cold, cramped camp; the fire smokes and gutters.');
    else {
      facts.push(grade === 'triumph' ? 'A fine camp: sheltered from the wind, a fire hidden from the road, good water near.' : grade === 'success' ? 'A decent camp: dry, a steady fire, out of the wind.' : 'A rough camp, but it will do for one night.');
      patches.push({ type: 'body.exposure', payload: { shelter: grade === 'partial' ? 'open' : 'shelter' } });
      patches.push({ type: 'life.moodlet', payload: { subject: PLAYER, key: 'good-camp', label: 'a snug camp', weight: grade === 'triumph' ? 2 : 1, hours: 10, cause: 'made a good camp' } });
    }
    if (!p.watch) facts.push('Nobody keeps watch tonight.');
    return { grade, seconds: HOUR * (grade === 'failure' ? 1.2 : 0.8), facts, patches };
  },
};

export const CRAFT_GAMES = [smithing, cooking, alchemy, fishing, foraging, tracking, campcraft];
