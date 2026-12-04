import type { EngineApp } from './app';
import { castFills, castJob, OPENING_MARKER, openingInstruction } from './ai/creator';
import { playerRecord } from './agents/lorebook/player';
import type { Draft } from './systems/creator';
import { buildCharacter, castOf, problems } from './systems/creator';
import { createWorld } from './core/world';
import { calendarFor } from './systems/time';
import { slicePatches } from './content/slice';

/**
 * Begin a story from the creator (the Phase 4 exit): optionally a new chat, the cast named by the AI, the world
 * written from the draft (body, place, people, belongings), the player's lorebook entry, the locked portrait moved
 * into the world's album (and the A-pose made), and the opening scene written by the narrator as the first tracked
 * reply.
 */

const LOG = '[Immersive Engine]';

export interface BeginOptions {
  /** Start a new chat with the open character first (recommended when the chat already has a story). */
  newChat: boolean;
  /** A portrait made and locked in the review step, to keep in the new world's album. */
  portrait?: { url: string; prompt: string; source: 'generated' | 'uploaded' } | null;
  /** Ask the narrator for the opening scene (on by default). */
  opening?: boolean;
  /** Progress words for the creator's last screen. */
  onStep?: (text: string) => void;
}

export interface BeginResult {
  chatId: string | null;
  openingId: number | null;
  notes: string[];
}

export async function beginStory(app: EngineApp, draft: Draft, options: BeginOptions): Promise<BeginResult> {
  const issues = problems(draft);
  if (issues.length > 0) throw new Error(issues.join(' '));
  const step = (t: string) => {
    app.activity.value = t;
    options.onStep?.(t);
  };
  const notes: string[] = [];
  try {
    if (options.newChat) {
      step('Starting a new chat');
      const id = await app.host.newChat();
      // The new chat's world loads through the chat-changed event; wait for it.
      for (let i = 0; i < 200 && (app.chatId.value !== id || app.status.value !== 'ready'); i++) await new Promise((r) => setTimeout(r, 50));
      await app.idle();
      if (app.status.value !== 'ready') throw new Error('The new chat did not open.');
    }
    const world = app.world.value;
    if (!world) throw new Error('No chat open.');

    // Names and faces for the people the start brings in.
    const seats = castOf(draft);
    let fills = castFills(seats, null);
    if (seats.length > 0 && app.settings.value.tracker.extraction) {
      step('Casting the people around you');
      try {
        fills = castFills(seats, await app.gateway.run(castJob(draft, seats)));
      } catch (error) {
        notes.push('The AI could not name everyone; default names were used.');
        console.warn(LOG, 'Cast failed', error instanceof Error ? error.message : error);
      }
    }

    step('Writing your world');
    const fresh = createWorld(world.id, world.clock.seconds);
    const built = buildCharacter(fresh, draft, fills, app.tracker.patches);
    notes.push(...built.notes);
    let after = await app.beginWorld(built.patches);
    // The slice's village goes on its spot of the world map, with the road out (a placeholder spot for now).
    const slice = slicePatches(after);
    if (slice.length) {
      const why = app.act(slice);
      if (why) notes.push(`The village could not be put on the map: ${why}`);
      else after = app.world.value ?? after;
    }

    step('Writing your lorebook entry');
    if (app.settings.value.lore.enabled && app.lore.openChat) {
      const cal = calendarFor(after);
      try {
        await app.lore.writePlayer(playerRecord(after, draft, cal, built.npcIds));
        await app.lore.ensureEntries(after, cal);
      } catch (error) {
        notes.push('The lorebook entry could not be written.');
        console.warn(LOG, 'Lorebook write failed', error);
      }
    }

    if (options.portrait) {
      await app.media.add({ kind: 'portrait', subject: 'player', prompt: options.portrait.prompt, source: options.portrait.source, title: draft.name, gameAt: after.clock.seconds, lookHash: '' }, options.portrait.url);
    }
    // The A-pose for the paper doll, in the background (it never holds up the story).
    if (app.settings.value.images.apose && app.host.images.available() && app.settings.value.images.mode !== 'off') {
      void app.studio.generate('player', 'apose').catch((error) => console.warn(LOG, 'A-pose failed', error instanceof Error ? error.message : error));
    }

    let openingId: number | null = null;
    if (options.opening !== false) {
      step('The narrator sets the scene');
      app.updatePrompt();
      try {
        const text = cleanOpening(await app.host.narrate(openingInstruction(after, draft)));
        if (text) {
          openingId = await app.host.appendMessage(text);
          await app.reconcile();
        }
      } catch (error) {
        notes.push('The narrator could not write the opening; send a message to begin.');
        console.warn(LOG, 'Opening failed', error instanceof Error ? error.message : error);
      }
    }
    return { chatId: app.chatId.value, openingId, notes };
  } finally {
    app.activity.value = null;
  }
}

function cleanOpening(text: string): string {
  return text.replace(OPENING_MARKER, '').trim();
}
