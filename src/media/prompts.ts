import type { Npc, World } from '../core/world';
import type { ImageKind, ImagePrompt } from '../systems/creator/look';
import { currentLookWords, eventWords, FRAMING, lookHash, lookPrompt, NEGATIVE } from '../systems/creator/look';
import { ITEM_TEMPLATES } from '../systems/inventory/packs';
import { worn } from '../systems/inventory/rules';
import type { NpcLook } from './store';

/**
 * Image prompts in the Megumin-style stack: the locked look (the same in every image of a character), then the
 * clothes worn right now, then the framing for the kind of image, then the style. The A-pose base body is drawn
 * in plain underclothes so the paper doll can dress it.
 */

/** Emotions an emotion set covers (the chat view picks the closest by name). */
export const EMOTIONS = ['neutral', 'happy', 'sad', 'angry', 'afraid', 'surprised', 'disgusted', 'embarrassed', 'smug', 'pained', 'tired', 'flirty'] as const;

/** The visible clothes and restraints, outermost first, as words ("wool cloak, linen shirt, iron collar"). */
export function outfitWords(world: Readonly<World>): string {
  const items = worn(world).filter((i) => (i.garment && i.garment.layer !== 'under') || i.restraint);
  const order = ['over', 'outer', 'mid', 'base', 'restraint'];
  items.sort((a, b) => order.indexOf(a.garment?.layer ?? 'restraint') - order.indexOf(b.garment?.layer ?? 'restraint'));
  const words = items.map((i) => `${i.state.torn ? 'torn ' : ''}${i.state.bloody ? 'bloodied ' : ''}${i.name}`);
  return words.length ? words.join(', ') : 'naked';
}

/** The player character's prompt: their locked look plus what engine events changed since (scars, curses). */
export function playerImagePrompt(world: Readonly<World>, kind: ImageKind, emotion = ''): ImagePrompt | null {
  const draft = world.character.draft;
  if (!draft) return null;
  return lookPrompt(draft, kind, { emotion, outfit: kind === 'apose' ? undefined : outfitWords(world), extra: eventWords(world) });
}

/** The look hash of the player right now (changes when an engine event changes how they look). */
export function playerLookHash(world: Readonly<World>): string {
  return lookHash(currentLookWords(world));
}

/** An NPC's prompt from their saved visual profile (or from their description until one is made). */
export function npcImagePrompt(npc: Npc, look: NpcLook | null, kind: ImageKind, emotion = '', styles: readonly string[] = ['anime']): ImagePrompt {
  const frame = FRAMING[kind];
  const lookText = look ? look.tags.join(', ') : npc.description;
  const prompt = [...styles.map((s) => `${s} style`), 'adult', lookText, emotion ? `${emotion} expression` : '', frame.tags].filter(Boolean).join(', ');
  return { prompt, negative: NEGATIVE, look: lookText, width: frame.width, height: frame.height };
}

/** An item icon in one fixed style: one object, centered, on a plain background. Wear is drawn as overlays later. */
export function itemIconPrompt(templateId: string, styles: readonly string[] = ['anime']): ImagePrompt {
  const t = ITEM_TEMPLATES[templateId];
  const name = t?.name ?? templateId;
  const prompt = [...styles.map((s) => `${s} style`), `${name}`, 'game item icon, single object, centered, no people, plain white background, clean outline'].join(', ');
  return { prompt, negative: `${NEGATIVE}, person, hands`, look: name, width: 512, height: 512 };
}
