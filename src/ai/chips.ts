import { z } from 'zod';
import type { JobSpec } from './gateway';

/**
 * Reply chips (next steps, look ahead): when someone has just spoken to the player, a cheap call writes three short
 * replies the player might give, ready above the composer by the time the caption is read.
 */

export const ChipsSchema = z.object({ replies: z.array(z.string().max(120)).max(4).default([]) });

const SYSTEM =
  'You suggest what the player could say next in a roleplay. Give three short, different replies (a friendly one, a careful one, a bold one), ' +
  'each at most 12 words, spoken in the first person by the player, with no quotes and no actions. Answer with JSON only.';

export function chipsJob(reply: string, speaker: string, player: string): JobSpec<z.infer<typeof ChipsSchema>> {
  const prompt = [
    '[Immersive Engine · reply chips]',
    `The player is ${player || 'the player'}. ${speaker} just spoke to them. The narrator wrote:`,
    reply.slice(-1500),
    'JSON: {"replies":["...","...","..."]}',
  ].join('\n');
  return { type: 'chips', schema: ChipsSchema, system: SYSTEM, prompt, maxTokens: 200, priority: -1, attempts: 1 };
}

/** Clean chips: trimmed, unquoted, distinct, at most three. */
export function cleanChips(replies: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of replies) {
    const t = r.trim().replace(/^["“«]+|["”»]+$/g, '').trim();
    if (t && !out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.slice(0, 3);
}
