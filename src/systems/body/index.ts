import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import { playerRef } from '../time';
import { BODY_INSTRUCTIONS, BodyDeltaShape, bodyAfter, bodyBefore } from './delta';
import { DISEASES } from './packs';
import { BODY_PATCHES } from './patches';
import { formatLength, profile, sizeWords } from './profile';
import { knownConditions, needViews, statusWords, woundWords } from './views';

export * from './schema';
export * from './packs';
export * from './profile';
export * from './physiology';
export * from './patches';
export * from './skills';
export * from './views';
export * from './treatment';

/** The body module: needs, wounds, illness, conditions, attributes and skills of the player character. */
export const bodyModule: TrackerModule = {
  id: 'body',
  label: 'Body',
  fields: [
    { id: 'body.needs', label: 'How your body feels (hunger, thirst, sleep, warmth)', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'body.wounds', label: 'Wounds and illness', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'body.attributes', label: 'Attributes and skills', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
    { id: 'body.conditions', label: 'Conditions and transformations', owner: 'engine', visibility: 'shown', allowed: ['shown', 'hidden'] },
  ],
  patches: BODY_PATCHES,
  tickers: [
    { id: 'body', lod: 'region', run: (w, at) => (at > w.body.lastUpdate ? [{ type: 'body.elapse', payload: { until: at } }] : []) },
    { id: 'body.growth', lod: 'world', run: (w, at) => [...(at > w.body.lastUpdate ? [{ type: 'body.elapse', payload: { until: at } }] : []), { type: 'body.grow', payload: { day: Math.floor(at / 86400) } }] },
  ],
  settle: (w) => (w.clock.seconds > w.body.lastUpdate ? [{ type: 'body.elapse', payload: { until: w.clock.seconds } }] : []),
  delta: {
    shape: BodyDeltaShape,
    instructions: BODY_INSTRUCTIONS,
    before: (w, d) => bodyBefore(w, d),
    after: (w, d, _ctx, notes) => bodyAfter(w, d, notes),
  },
  prompt(world, ctx) {
    return bodyPrompt(world, ctx.visibility('body.conditions') !== 'off');
  },
  hudWords(world, ctx) {
    const out = statusWords(world);
    if (ctx.visibility('body.needs') === 'shown') {
      for (const n of needViews(world)) if (n.urgency > 0) out.push({ word: n.word[0]!.toUpperCase() + n.word.slice(1), urgency: n.urgency });
    }
    return out;
  },
};

export function bodyPrompt(world: Readonly<World>, conditions = true): string[] {
  const body = world.body;
  const who = playerRef(world);
  const p = profile(body, world.clock.seconds);
  const lines: string[] = [];
  if (body.status === 'dead') return [`${who} is DEAD (${body.statusReason || 'dead'}). Narrate nothing ${who} does.`];
  const looks = [p.race.name, `${formatLength(p.heightCm)}`, `${body.build} build`].join(', ');
  lines.push(`Body: ${who} is ${looks} (${sizeWords(body, p)}).`);
  if (p.scale < 0.3)
    lines.push(
      `${who} is tiny: ordinary things are huge to them, a crumb is a meal and a thimble of water plenty, cats and rats are deadly, careless hands or feet can crush them, and normal-sized people may not notice or hear them.`,
    );
  else if (p.scale > 3) lines.push(`${who} is a giant: ordinary people and buildings are small to them, and a careless step can crush.`);
  if (body.status === 'unconscious') lines.push(`${who} is unconscious (${body.statusReason}) and can do nothing until they come round.`);
  else if (body.status === 'asleep') lines.push(`${who} is asleep.`);
  const feels = needViews(world)
    .filter((n) => n.urgency > 0 || ['full', 'chilly', 'damp', 'sore', 'pale', 'on edge'].includes(n.word))
    .map((n) => n.word);
  if (feels.length > 0) lines.push(`${who} feels: ${feels.join(', ')}.`);
  if (body.wounds.length > 0) lines.push(`Wounds: ${body.wounds.map(woundWords).join('; ')}.`);
  for (const d of body.diseases) {
    const pack = DISEASES[d.diseaseId];
    if (!pack) continue;
    if (d.stage === 'incubating') lines.push(`[Hidden from ${who}: they caught ${pack.name}; symptoms start in about ${Math.max(1, Math.round((d.until - world.clock.seconds) / 86400))} day(s).]`);
    else if (d.stage === 'sick') lines.push(`Illness: ${pack.name} (${pack.symptoms})${d.severity > 0.7 ? ', and it is getting dangerous' : ''}.`);
    else lines.push(`Recovering from ${pack.name}.`);
  }
  if (conditions) {
    const known = knownConditions(body, world.clock.seconds);
    const hidden = body.conditions.filter((c) => !c.known);
    if (known.length > 0) lines.push(`Conditions: ${known.map((c) => (c.about ? `${c.name} (${c.about})` : c.name)).join('; ')}.`);
    if (hidden.length > 0) lines.push(`[Hidden from ${who}: ${hidden.map((c) => `${c.name}${c.about ? `: ${c.about}` : ''}`).join('; ')}.]`);
  }
  if (body.marks.length > 0) lines.push(`Marks: ${body.marks.slice(-6).join(', ')}.`);
  if (world.actions.length > 0) lines.push(`Just now ${who} (by their own choice): ${world.actions.map((a) => a.text).join('; ')}.`);
  return lines;
}
