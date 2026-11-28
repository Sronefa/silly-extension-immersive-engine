import { z } from 'zod';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import type { TrackerModule } from '../tracker/framework';
import type { Candidate, Pressure } from './engine';
import { BEAT_WORDS, beatsDue, themeOf } from './engine';
import { DIRECTOR_PATCHES } from './patches';
import type { Theme } from './schema';
import { THEMES } from './schema';

export * from './schema';
export * from './engine';
export * from './patches';

const Str = (max: number) => z.string().transform((s) => s.trim().slice(0, max));

export const DirectorDeltaShape = {
  tensions: z
    .array(
      z.object({
        text: Str(300).describe('What is simmering, one sentence ("the slaver crew is asking about strangers")'),
        who: Str(80).default('').describe('Who is behind it, if anyone'),
        theme: z.string().default('danger').describe(THEMES.join(', ')),
        strength: z.coerce.number().default(2).describe('1 a faint worry .. 3 sure to come back'),
      }),
    )
    .max(3)
    .nullable()
    .default(null)
    .describe('Trouble this exchange set up that could come back later (someone wronged or threatened, people asking questions, a feud started); else null'),
};

export const DIRECTOR_INSTRUCTIONS = ['- tensions: only lasting trouble set up in this exchange, not what already resolved.'];

function directorAfter(raw: Record<string, unknown>): Patch[] {
  const out: Patch[] = [];
  for (const t of (raw.tensions as { text: string; who: string; theme: string; strength: number }[] | null) ?? []) {
    if (!t?.text) continue;
    const theme: Theme = themeOf(t.theme ?? '', 'danger');
    out.push({ type: 'director.pressure', payload: { text: t.text, who: t.who ?? '', theme, heat: Math.max(1, Math.min(100, 20 * Math.max(1, Math.min(3, t.strength || 2)))) } });
  }
  return out;
}

/** What the AI side call proposed, checked: each must cite a pressure point the engine knows, or it is refused. */
export const DirectorProposalSchema = z.object({
  events: z
    .array(
      z.object({
        text: z.string().default(''),
        causes: z.array(z.string()).default([]),
        chain: z.array(z.string()).default([]),
        kind: z.string().default('event'),
        theme: z.string().default('danger'),
        darkness: z.coerce.number().default(0.4),
        plausibility: z.coerce.number().default(0.5),
        coincidence: z.boolean().default(false),
        signs: z.array(z.string()).default([]),
        inDays: z.coerce.number().default(0),
      }),
    )
    .max(4)
    .default([]),
});
export type DirectorProposal = z.infer<typeof DirectorProposalSchema>;

export function aiCandidates(raw: unknown, pressures: readonly Pressure[]): Candidate[] {
  const parsed = DirectorProposalSchema.safeParse(raw ?? {});
  if (!parsed.success) return [];
  const ids = new Map(pressures.map((p) => [p.id, p]));
  const out: Candidate[] = [];
  for (const [i, e] of parsed.data.events.entries()) {
    const text = e.text.trim().slice(0, 400);
    if (!text) continue;
    const cited = e.causes.map((c) => c.trim()).find((c) => ids.has(c));
    const p = cited ? ids.get(cited)! : null;
    const chain = [p?.text ?? '', ...e.chain.map((c) => c.trim().slice(0, 400))].filter(Boolean).slice(0, 8);
    out.push({
      id: `ai#${i}`,
      kind: e.kind === 'nudge' ? 'nudge' : 'event',
      text,
      // An uncited event keeps a pressure id no point has, so scoring refuses it ("no cause in the world").
      pressure: p?.id ?? `none:${i}`,
      cause: chain.length > 0 ? chain : ['(no cause given)'],
      theme: themeOf(e.theme, p?.theme ?? 'danger'),
      darkness: Math.max(0, Math.min(1, e.darkness)),
      plausibility: Math.max(0, Math.min(1, e.plausibility)),
      coincidence: e.coincidence,
      signs: e.signs.map((s) => s.trim().slice(0, 400)).filter(Boolean).slice(0, 2),
      inDays: Math.max(0, Math.min(14, e.inDays)),
      threadId: p?.threadId ?? null,
      source: 'ai',
    });
  }
  return out;
}

/** The director (W4): pressure points, cause chains, a strict coincidence budget, foreshadowing and the Backstage log. */
export const directorModule: TrackerModule = {
  id: 'director',
  label: 'Director',
  patches: DIRECTOR_PATCHES,
  tickers: [{ id: 'director.day', lod: 'world', run: (_w, at) => [{ type: 'director.day', payload: { at } }] }],
  delta: {
    shape: DirectorDeltaShape,
    instructions: DIRECTOR_INSTRUCTIONS,
    // The narrator was told the due beats with the reply just read.
    before: (w) => {
      const ids = beatsDue(w).map((b) => b.id);
      return ids.length > 0 ? [{ type: 'director.told', payload: { ids } }] : [];
    },
    after: (_w, d) => directorAfter(d),
  },
  prompt(world: Readonly<World>) {
    const lines: string[] = [];
    for (const b of beatsDue(world)) lines.push(`[${BEAT_WORDS[b.kind]}: ${b.text}]`);
    const never = world.director.config.neverTouch;
    if (never.length > 0) lines.push(`[Story limits set by the player; never bring in: ${never.join(', ')}.]`);
    return lines;
  },
};
