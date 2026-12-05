import { z } from 'zod';
import type { NarratorCard } from './prompt';

/**
 * World packs: a world is data the app loads, so other worlds (sci-fi, modern) can come later without a new app.
 *
 * On disk a pack is a folder (see docs/WORLD_PACKS.md):
 *   world.json          the manifest below (id, name, narrator voice, start, rules base, modules)
 *   lore/*.json         lore entries (keys, content), merged in file order
 *   art/cover.png       picture for the world picker; art/title.png for the title screen (optional)
 *   sound/*.ogg         music and ambience by place kind (optional)
 * `node scripts/pack-world.mjs <folder>` bundles a folder into one `.ieworld.json` file, which the app imports.
 */

const LoreEntry = z.object({
  comment: z.string().max(200).optional(),
  keys: z.array(z.string().max(80)).max(60).default([]),
  content: z.string().min(1).max(20000),
  constant: z.boolean().optional(),
  order: z.number().default(100),
});
export type WorldLoreEntry = z.infer<typeof LoreEntry>;

export const WorldPackSchema = z.object({
  format: z.literal('immersive-engine-world'),
  version: z.literal(1),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,40}$/)
    .describe('lowercase id, also the folder name'),
  name: z.string().min(1).max(60),
  tagline: z.string().max(160).default(''),
  description: z.string().max(4000).default(''),
  author: z.string().max(80).default(''),
  packVersion: z.string().max(20).default('1'),
  genre: z.string().max(40).default('fantasy'),
  /** The engine's rule set the world builds on (items, races, magic, money...). Only "fantasy" exists yet. */
  rules: z.literal('fantasy').default('fantasy'),
  /** Engine systems switched on or off for this world (magic, vehicles...); unknown ones are ignored. */
  modules: z.record(z.string(), z.boolean()).default({}),
  /** The narrator's voice for this world: any field left out keeps the engine's Chronicler. */
  narrator: z
    .object({
      name: z.string().max(60),
      description: z.string().max(8000),
      personality: z.string().max(4000),
      scenario: z.string().max(4000),
      firstMessage: z.string().max(8000),
      example: z.string().max(8000),
      systemPrompt: z.string().max(8000),
      postHistory: z.string().max(4000),
    })
    .partial()
    .default({}),
  /** Lore the narrator reads when its keys come up (constant ones always). */
  lore: z.array(LoreEntry).max(5000).default([]),
  /** Where and when a new story starts (free text the opening scene follows). */
  start: z.object({ place: z.string().max(200).optional(), date: z.string().max(80).optional(), note: z.string().max(2000).optional() }).default({}),
  /** Data URLs (from the art folder). */
  art: z.object({ cover: z.string().optional(), title: z.string().optional() }).default({}),
  sound: z.record(z.string(), z.string()).default({}),
  /** Text-to-speech voice for the narrator, when TTS is on. */
  voice: z.object({ id: z.string().max(80).optional(), style: z.string().max(200).optional() }).default({}),
  /** The world map (reserved for the atlas format). */
  atlas: z.unknown().optional(),
});
export type WorldPack = z.infer<typeof WorldPackSchema>;

/** A world as the picker shows it. */
export interface WorldSummary {
  id: string;
  name: string;
  tagline: string;
  genre: string;
  builtin: boolean;
  cover?: string | undefined;
}

export function parseWorldPack(text: string): WorldPack {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('This file is not a world pack (not JSON).');
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== 'immersive-engine-world') throw new Error('This file is not an Immersive Engine world pack.');
  const r = WorldPackSchema.safeParse(raw);
  if (!r.success) throw new Error(`The world pack is broken: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 3).join('; ')}`);
  return r.data;
}

/** The narrator card a story in this world uses: the pack's voice over the engine's Chronicler, the pack's lore in. */
export function worldCard(base: NarratorCard, pack: WorldPack, guests: WorldLoreEntry[] = []): NarratorCard {
  const n = pack.narrator;
  const pick = (v: string | undefined, d: string) => (v !== undefined && v.trim() ? v : d);
  const startNote = [pack.start.place && `The story begins at ${pack.start.place}.`, pack.start.date && `Date: ${pack.start.date}.`, pack.start.note].filter(Boolean).join(' ');
  return {
    name: pick(n.name, base.name),
    description: pick(n.description, base.description),
    personality: pick(n.personality, base.personality),
    scenario: [pick(n.scenario, base.scenario), startNote].filter((s) => s.trim()).join('\n'),
    firstMessage: pick(n.firstMessage, base.firstMessage),
    example: pick(n.example, base.example),
    systemPrompt: pick(n.systemPrompt, base.systemPrompt),
    postHistory: pick(n.postHistory, base.postHistory),
    lore: [...(pack.lore.length ? pack.lore : base.lore), ...guests].map((e) => ({ keys: e.keys ?? [], content: e.content, constant: !!e.constant, order: e.order ?? 100 })),
  };
}

/** Aerth, the engine's own fantasy world (its lore grows with the world bible). */
export function aerthPack(base: NarratorCard): WorldPack {
  return WorldPackSchema.parse({
    format: 'immersive-engine-world',
    version: 1,
    id: 'aerth',
    name: 'Aerth',
    tagline: 'A late-medieval world bent by a slow age of magic.',
    description:
      'A very fantasy Earth around the year 1450: real shapes bent by ley lines, fractured realms, merchant republics, rare and feared mages, real gods who sometimes answer. Grim when it has to be, with room for quiet everyday life.',
    author: 'Immersive Engine',
    genre: 'fantasy',
    rules: 'fantasy',
    narrator: {},
    lore: base.lore,
  });
}

/** One card ("bring a character in"): Character Card V2/V3 JSON, or a PNG with the card in its text chunk. */
export interface ImportedCharacter {
  name: string;
  description: string;
  personality: string;
  scenario: string;
  /** The card's own lore book entries, if any. */
  lore: WorldLoreEntry[];
}

function b64Utf8(s: string): string {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** The card JSON in a PNG's tEXt chunks ("ccv3" preferred over "chara"), or null. */
export function cardFromPng(png: Uint8Array): unknown {
  if (png.length < 8 || png[0] !== 0x89 || png[1] !== 0x50) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const found: Record<string, string> = {};
  for (let at = 8; at + 12 <= png.length; ) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === 'tEXt') {
      const data = png.subarray(at + 8, at + 8 + len);
      const zero = data.indexOf(0);
      if (zero > 0) found[String.fromCharCode(...data.subarray(0, zero))] = String.fromCharCode(...data.subarray(zero + 1));
    }
    if (type === 'IEND') break;
    at += 12 + len;
  }
  const text = found.ccv3 ?? found.chara;
  if (!text) return null;
  try {
    return JSON.parse(b64Utf8(text));
  } catch {
    return null;
  }
}

/** Read a character card (V1, V2 or V3) into what the app needs. */
export function readCharacter(card: unknown): ImportedCharacter {
  const c = (card && typeof card === 'object' ? card : {}) as Record<string, unknown>;
  const d = (c.data && typeof c.data === 'object' ? c.data : c) as Record<string, unknown>;
  const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : '');
  const name = s('name').trim();
  if (!name) throw new Error('This is not a character card (it has no name).');
  const book = d.character_book as { entries?: { keys?: string[]; content?: string; constant?: boolean; insertion_order?: number; enabled?: boolean }[] } | undefined;
  const lore = (book?.entries ?? [])
    .filter((e) => e.enabled !== false && typeof e.content === 'string' && e.content.trim())
    .map((e) => ({ keys: (e.keys ?? []).filter((k) => typeof k === 'string'), content: e.content!, constant: !!e.constant, order: e.insertion_order ?? 100 }));
  return { name, description: s('description'), personality: s('personality'), scenario: s('scenario'), lore };
}

/**
 * A character brought in to be met in the story: a short always-on note so the narrator brings them in when it fits,
 * the full sheet when their name comes up, and their own lore.
 */
export function guestLore(ch: ImportedCharacter): WorldLoreEntry[] {
  const first = ch.name.split(/\s+/)[0]!;
  const keys = [...new Set([ch.name, first])];
  const sheet = [`[${ch.name}:`, ch.description.trim(), ch.personality.trim() && `Personality: ${ch.personality.trim()}`].filter(Boolean).join(' ') + ']';
  return [
    { comment: `Guest: ${ch.name}`, keys: [], constant: true, content: `[${ch.name} lives in this world. Bring them into the story when it fits naturally; do not force a meeting.]`, order: 90 },
    { comment: `Guest sheet: ${ch.name}`, keys, content: sheet, order: 90 },
    ...ch.lore,
  ];
}
