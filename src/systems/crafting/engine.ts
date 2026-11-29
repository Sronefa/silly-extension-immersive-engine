import { z } from 'zod';
import craftingJson from '../../../packs/fantasy/crafting.json';
import type { Patch } from '../../core/patch';
import type { RandomSource } from '../../core/rng';
import { stableRoll } from '../../core/rng';
import type { World } from '../../core/world';
import { skillTier } from '../body/skills';
import type { Difficulty } from '../body/skills';
import { stowLocation } from '../inventory/actions';
import { itemId, makeItem } from '../inventory/make';
import { ITEM_TEMPLATES } from '../inventory/packs';
import { isCarried } from '../inventory/rules';
import type { Item } from '../inventory/schema';
import type { Grade } from '../mechanics/grades';
import { gradeIndex, GRADES, gradeFromMargin, normalCdf, normalRoll } from '../mechanics/grades';
import { rating } from '../mechanics/resolve';

/**
 * Crafting rules (agreed core): real tracked materials, a station and tools found in the world, steps that take clock
 * time, results with a quality tier plus flaws or virtues, learn by doing. Recipes are known (taught, a trade's basics)
 * or found by experiment. A skilled crafter can skip the hands-on game and auto-resolve slightly below their best.
 * Harshness is softened: a mistaken herb only spoils a brew and upsets the stomach.
 */

const Input = z.object({ of: z.string(), qty: z.number().int().min(1) });
const Recipe = z.object({
  name: z.string(),
  game: z.enum(['smithing', 'cooking', 'alchemy', 'tailoring', 'fletching']),
  skill: z.string(),
  station: z.string(),
  tools: z.array(z.string()),
  inputs: z.array(Input),
  output: z.string(),
  qty: z.number().int().min(1).default(1),
  minutes: z.number().int().min(1),
  difficulty: z.enum(['trivial', 'easy', 'normal', 'hard', 'extreme']),
  known: z.boolean(),
});
export type Recipe = z.infer<typeof Recipe>;

const Pack = z.object({
  stations: z.record(z.string(), z.object({ name: z.string(), place: z.string(), items: z.array(z.string()) })),
  recipes: z.record(z.string(), Recipe),
  virtues: z.record(z.string(), z.array(z.string())),
  flaws: z.record(z.string(), z.array(z.string())),
  forage: z.record(z.string(), z.array(z.string())),
  lookalikes: z.record(z.string(), z.string()),
});

export const CRAFTING = Pack.parse(craftingJson);
export const RECIPES = CRAFTING.recipes;

export const QUALITY_WORDS: Record<number, string> = { [-2]: 'shoddy', [-1]: 'rough', 0: 'decent', 1: 'fine', 2: 'masterwork' };

const NEED: Record<Difficulty, number> = { trivial: -2, easy: -1, normal: 0, hard: 1.2, extreme: 3 };

/** Does an item count as this input ("iron-bar" by template, "#meat|#fish" by tag)? */
export function matches(item: Item, of: string): boolean {
  return of.split('|').some((o) => (o.startsWith('#') ? item.tags.includes(o.slice(1)) : item.template === o));
}

/** How many of an input one item holds (a stack, or its uses). */
export function countOf(item: Item): number {
  return item.uses === null ? item.qty : item.uses;
}

/** Is the recipe known: learned, or one of a trade's basics the character knows (everyone can roast and stew)? */
export function knowsRecipe(world: Readonly<World>, id: string): boolean {
  if (world.crafting.known[id]) return true;
  const r = RECIPES[id];
  if (!r?.known) return false;
  return r.game === 'cooking' || r.difficulty === 'trivial' || skillTier(world.body, r.skill) >= 1;
}

function placeText(world: Readonly<World>): string {
  const out: string[] = [];
  let id = world.player.placeId;
  for (let i = 0; id && i < 6; i++) {
    const p = world.places[id];
    if (!p) break;
    out.push(p.name, p.knownAs, p.description);
    id = p.parentId;
  }
  return out.join(' ').toLowerCase();
}

/** Is there a station of this kind here (by the place's words or a carried item)? */
export function stationHere(world: Readonly<World>, station: string): boolean {
  const s = CRAFTING.stations[station];
  if (!s) return true;
  if (new RegExp(`\\b(${s.place})`, 'i').test(placeText(world))) return true;
  return Object.values(world.items).some((i) => s.items.includes(i.template) && isCarried(world, i));
}

/** The best carried tool with a tag, and its quality (-2..2). */
export function toolFor(world: Readonly<World>, tag: string): Item | null {
  const all = Object.values(world.items).filter((i) => isCarried(world, i) && i.tags.includes(tag) && !i.state.broken);
  return all.sort((a, b) => (b.gear?.quality ?? 0) - (a.gear?.quality ?? 0))[0] ?? null;
}

export interface Plan {
  recipeId: string;
  recipe: Recipe;
  /** Why it cannot be made now, or null. */
  why: string | null;
  take: { itemId: string; uses: number }[];
  toolQuality: number;
  mistaken: boolean;
}

/** Can the recipe be made right now: the station, the tools, the materials in hand or in bags. */
export function planCraft(world: Readonly<World>, recipeId: string): Plan {
  const recipe = RECIPES[recipeId];
  if (!recipe) return { recipeId, recipe: RECIPES.roast!, why: 'Unknown recipe', take: [], toolQuality: 0, mistaken: false };
  const plan: Plan = { recipeId, recipe, why: null, take: [], toolQuality: 0, mistaken: false };
  if (!knowsRecipe(world, recipeId)) return { ...plan, why: `You do not know how to make ${recipe.name}` };
  if (!stationHere(world, recipe.station)) return { ...plan, why: `You need ${CRAFTING.stations[recipe.station]?.name ?? recipe.station}` };
  let q = 0;
  for (const t of recipe.tools) {
    const tool = toolFor(world, t);
    if (!tool) return { ...plan, why: `You need a tool (${t.replace('-tool', ' tools').replace('cookware', 'a pot')})` };
    q += tool.gear?.quality ?? 0;
  }
  plan.toolQuality = recipe.tools.length ? q / recipe.tools.length : 0;
  const used = new Map<string, number>();
  for (const inp of recipe.inputs) {
    let need = inp.qty;
    for (const it of Object.values(world.items).filter((i) => isCarried(world, i) && matches(i, inp.of))) {
      const left = countOf(it) - (used.get(it.id) ?? 0);
      if (left <= 0) continue;
      const n = Math.min(left, need);
      used.set(it.id, (used.get(it.id) ?? 0) + n);
      plan.take.push({ itemId: it.id, uses: n });
      if (it.tags.includes('mistaken')) plan.mistaken = true;
      need -= n;
      if (need <= 0) break;
    }
    if (need > 0) return { ...plan, why: `Not enough ${inp.of.replace(/#/g, '').replace(/\|/g, ' or ').replace(/-/g, ' ')}` };
  }
  return plan;
}

/** Chance of at least a partial result, for the stakes line. */
export function craftChance(world: Readonly<World>, plan: Plan): number {
  const { value } = rating(world, plan.recipe.skill);
  return normalCdf(value + plan.toolQuality * 0.3 - NEED[plan.recipe.difficulty] + 0.35);
}

/** Roll the work: skill and tools against the recipe. Skilled hands that skip the game land just below their best. */
export function craftGrade(world: Readonly<World>, plan: Plan, rng: RandomSource, skipped: boolean): Grade {
  const { value } = rating(world, plan.recipe.skill);
  let g = gradeFromMargin(normalRoll(() => rng.next()) + value + plan.toolQuality * 0.3 - NEED[plan.recipe.difficulty]);
  if (skipped && skillTier(world.body, plan.recipe.skill) >= 4) g = GRADES[Math.max(gradeIndex('partial'), Math.min(gradeIndex('success'), gradeIndex(g)))]!;
  if (plan.mistaken && gradeIndex(g) > gradeIndex('partial')) g = 'partial';
  return g;
}

/** What a graded attempt does: materials used, the result with its quality and marks, learning by doing. */
export function craftPatches(world: Readonly<World>, plan: Plan, grade: Grade): { patches: Patch[]; facts: string[]; item: Item | null } {
  const r = plan.recipe;
  const out: Patch[] = [];
  const facts: string[] = [];
  const takeAll = grade !== 'failure';
  for (const t of takeAll ? plan.take : plan.take.slice(0, 1)) out.push({ type: 'item.use', payload: { id: t.itemId, uses: t.uses } });
  out.push({ type: 'clock.advance', payload: { seconds: r.minutes * 60 } });
  out.push({ type: 'body.skill.use', payload: { skill: r.skill, difficulty: r.difficulty, success: grade === 'success' || grade === 'triumph', teacher: false } });
  if (grade === 'disaster' || grade === 'failure') {
    facts.push(grade === 'disaster' ? `The work on ${r.name} is ruined and the materials wasted.` : `${r.name} does not come out; some of the materials are lost.`);
    if (grade === 'disaster' && (r.game === 'smithing' || r.game === 'cooking')) out.push({ type: 'body.wound.add', payload: { type: 'burn', part: 'left hand', severity: 1, cause: `a slip at the ${r.game === 'smithing' ? 'forge' : 'fire'}` } });
    out.push({ type: 'crafting.made', payload: { recipeId: plan.recipeId, quality: null } });
    return { patches: out, facts, item: null };
  }
  const q = Math.max(-2, Math.min(2, Math.round({ partial: -1, success: 0, triumph: 1.4 }[grade] + plan.toolQuality * 0.5 + (skillTier(world.body, r.skill) >= 5 ? 0.5 : 0))));
  const key = `${world.id}|${world.clock.seconds}|${plan.recipeId}`;
  const virtues = CRAFTING.virtues[r.game] ?? [];
  const flaws = CRAFTING.flaws[r.game] ?? [];
  const traits: string[] = [];
  if (q >= 1 && virtues.length) traits.push(virtues[Math.floor(stableRoll('virtue', key) * virtues.length)]!);
  if (q <= -1 && flaws.length) traits.push(flaws[Math.floor(stableRoll('flaw', key) * flaws.length)]!);
  if (plan.mistaken) traits.push(r.game === 'alchemy' ? 'cloudy and wrong-smelling' : 'off-tasting');
  const t = ITEM_TEMPLATES[r.output];
  const base = makeItem(world, itemId(world, t?.name ?? r.output), t ? r.output : null, { at: 'place', placeId: null }, { name: t?.name ?? r.output });
  const item: Item = { ...base };
  if (t?.stack) item.qty = r.qty;
  else if (r.qty > 1) item.uses = (t?.uses ?? 1) * r.qty;
  if (item.gear) item.gear = { ...item.gear, quality: q, traits };
  if (item.food && r.game === 'cooking') item.food = { ...item.food, kcal: Math.round(item.food.kcal * (1 + q * 0.12)) };
  if (plan.mistaken) item.tags = [...item.tags, 'tainted'].slice(0, 12);
  if (r.game === 'alchemy' && q >= 1) item.tags = [...item.tags, 'potent'].slice(0, 12);
  item.description = `${QUALITY_WORDS[q] ?? 'decent'}${traits.length ? `; ${traits.join(', ')}` : ''}; made by hand`.slice(0, 300);
  item.loc = stowLocation(world, item);
  out.push({ type: 'item.add', payload: item });
  out.push({ type: 'crafting.made', payload: { recipeId: plan.recipeId, quality: q } });
  facts.push(`They make ${r.qty > 1 ? `${r.qty} of ` : ''}${t?.name ?? r.name}: ${item.description}.`);
  return { patches: out, facts, item };
}

/** Try materials together to find a recipe (alchemy and cooking). */
export function experiment(world: Readonly<World>, itemIds: string[], rng: RandomSource): { grade: Grade; found: string | null; patches: Patch[]; text: string } {
  const items = itemIds.map((id) => world.items[id]).filter((i): i is Item => Boolean(i && isCarried(world, i)));
  const patches: Patch[] = [];
  if (items.length < 1) return { grade: 'failure', found: null, patches, text: 'Choose something to try.' };
  const key = items.map((i) => i.template || i.name).sort().join('+');
  const candidates = Object.entries(RECIPES).filter(([id, r]) => (r.game === 'alchemy' || r.game === 'cooking') && !knowsRecipe(world, id) && r.inputs.every((inp) => items.some((i) => matches(i, inp.of))) && items.every((i) => r.inputs.some((inp) => matches(i, inp.of))));
  const skill = candidates[0]?.[1].skill ?? (items.some((i) => i.tags.includes('herb')) ? 'alchemy' : 'cooking');
  const { value } = rating(world, skill, 'intellect');
  const grade = gradeFromMargin(normalRoll(() => rng.next()) + value - 0.4);
  for (const i of items) patches.push({ type: 'item.use', payload: { id: i.id, uses: 1 } });
  patches.push({ type: 'clock.advance', payload: { seconds: 45 * 60 } }, { type: 'body.skill.use', payload: { skill, difficulty: 'normal', success: grade === 'success' || grade === 'triumph', teacher: false } });
  const hit = candidates[0];
  if (hit && grade !== 'failure' && grade !== 'disaster') {
    patches.push({ type: 'crafting.learn', payload: { recipeId: hit[0], how: 'experiment' } });
    return { grade, found: hit[0], patches, text: `The mix works: you have found how to make ${hit[1].name}.` };
  }
  patches.push({ type: 'crafting.tried', payload: { key: key.slice(0, 160) } });
  if (grade === 'disaster' && items.some((i) => i.tags.includes('toxic') || i.tags.includes('mistaken'))) {
    patches.push({ type: 'body.condition.add', payload: { id: 'c-fumes', name: 'Queasy from fumes', kind: 'illness', about: 'breathed in a bad brew', durationS: 4 * 3600, permanent: false, known: true, effects: { attributes: { endurance: 0.85 } } } });
    return { grade, found: null, patches, text: 'The brew turns foul and the fumes make you sick for a while.' };
  }
  return { grade, found: null, patches, text: hit ? 'Something is there, but you cannot get it to come together yet.' : 'Nothing useful comes of it.' };
}

/** Drinking a potion: what it does to the body. A tainted brew only upsets the stomach. */
export function potionPatches(world: Readonly<World>, item: Item): { patches: Patch[]; text: string } | { error: string } {
  if (!item.tags.includes('potion')) return { error: `${item.name} is not a potion` };
  const potent = item.tags.includes('potent') ? 1.4 : 1;
  const out: Patch[] = [{ type: 'item.use', payload: { id: item.id, uses: 1 } }, { type: 'body.intake', payload: { kcal: item.food?.kcal ?? 10, waterL: item.food?.waterL ?? 0.05 } }];
  if (item.tags.includes('tainted')) {
    out.push({ type: 'body.condition.add', payload: { id: 'c-upset-stomach', name: 'Upset stomach', kind: 'illness', about: 'a badly made brew', durationS: 12 * 3600, permanent: false, known: true, effects: { attributes: { endurance: 0.9, strength: 0.95 } } } });
    return { patches: out, text: `drank ${item.name}; it tastes wrong and their stomach turns` };
  }
  const effect = item.tags.find((t) => t.startsWith('effect:'))?.slice(7) ?? '';
  if (effect === 'heal') {
    for (const w of world.body.wounds.filter((x) => x.healed < 1).slice(0, 3)) out.push({ type: 'body.wound.update', payload: { id: w.id, changes: { healed: Math.min(1, Math.round((w.healed + (0.15 * potent) / w.severity) * 100) / 100), bleeding: Math.max(0, w.bleeding * 0.3) } } });
  } else if (effect === 'sleep') {
    out.push({ type: 'body.condition.add', payload: { id: 'c-drowsy', name: 'Drowsy', kind: 'drug', about: 'a sleeping draught', durationS: Math.round(6 * 3600 * potent), permanent: false, known: true, effects: { attributes: { agility: 0.7, wits: 0.6 } } } });
  } else if (effect === 'purge') {
    for (const c of world.body.conditions.filter((x) => /poison|sick|stomach|queasy|fumes/i.test(x.name) && !x.permanent)) out.push({ type: 'body.condition.remove', payload: { id: c.id } });
    for (const d of world.body.diseases.filter((x) => x.stage === 'incubating')) out.push({ type: 'body.disease.remove', payload: { id: d.id } });
  } else if (effect === 'warm') {
    out.push({ type: 'body.needs', payload: { coreC: Math.min(37.2, world.body.needs.coreC + 0.8 * potent) } });
    out.push({ type: 'body.condition.add', payload: { id: 'c-warmed', name: 'Warmed through', kind: 'drug', about: 'a warming draught', durationS: Math.round(4 * 3600 * potent), permanent: false, known: true, effects: {} } });
  }
  return { patches: out, text: `drank ${item.name}` };
}
