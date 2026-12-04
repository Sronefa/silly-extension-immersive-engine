import { z } from 'zod';

/** Hidden side calls that go to the cheap side model when one is chosen (the narrator's own replies never do). */
export const SIDE_JOBS = ['extraction', 'decider', 'director', 'npc-tick', 'lorebook', 'map-plan', 'npc-look', 'barks', 'chips'] as const;

/** Job routes: the side model for the side calls, then any route set by hand. */
export function routesOf(gateway: { routes: Record<string, string>; side: string }): Record<string, string> {
  const out: Record<string, string> = {};
  if (gateway.side) for (const j of SIDE_JOBS) out[j] = gateway.side;
  return { ...out, ...gateway.routes };
}

/** Global extension settings, stored in SillyTavern's extensionSettings. Per-chat state is not here. */
export const SettingsSchema = z.object({
  settingsVersion: z.literal(1).default(1),
  enabled: z.boolean().default(true),
  hud: z.object({ collapsed: z.boolean().default(true) }).prefault({}),
  gateway: z
    .object({
      /** job type -> connection profile id */
      routes: z.record(z.string(), z.string()).default({}),
      /** estimated tokens per turn for hidden calls; 0 = unlimited */
      turnBudget: z.number().int().nonnegative().default(0),
      /** A fast, cheap connection profile for the side calls (tracker, decider, director, barks, chips...); '' = the chat's own. */
      side: z.string().default(''),
    })
    .prefault({}),
  backstage: z.boolean().default(false),
  tracker: z
    .object({
      /** Run the hidden extraction call after every reply. */
      extraction: z.boolean().default(true),
      /** Inject the state in words into every generation. */
      inject: z.boolean().default(true),
      /** How many recent messages the extraction call reads. */
      contextMessages: z.number().int().min(1).max(20).default(4),
      /** Per-field visibility overrides (field id -> shown | hidden | off). */
      visibility: z.record(z.string(), z.enum(['shown', 'hidden', 'off'])).default({}),
      /** Show need meters next to the words ("it's our own body"). */
      meters: z.boolean().default(false),
      /** Show attribute numbers and real units next to the words. */
      numbers: z.boolean().default(false),
      /** Where the state goes in the prompt: chat depth from the end. */
      depth: z.number().int().min(0).max(20).default(1),
    })
    .prefault({}),
  people: z
    .object({
      /** Batched world ticks and nightly reflection for important NPCs (extra hidden calls). */
      ticks: z.boolean().default(true),
    })
    .prefault({}),
  lore: z
    .object({
      /** The lorebook agent keeps lasting facts in this chat's own lorebooks. */
      enabled: z.boolean().default(true),
      /** Give the narrator the active lorebook entries. */
      inject: z.boolean().default(true),
      /** Story messages between automatic passes. */
      every: z.number().int().min(1).max(50).default(6),
      /** Max active entries at once (people present and the place are always among them). */
      maxActive: z.number().int().min(1).max(30).default(8),
      /** Tool-loop rounds per pass. */
      maxSteps: z.number().int().min(1).max(6).default(3),
    })
    .prefault({}),
  map: z
    .object({
      /** The map agent plans each building the player is in (in the background, with the model). */
      enabled: z.boolean().default(true),
    })
    .prefault({}),
  images: z
    .object({
      /** auto: make missing portraits by itself; dot: show a red dot and wait for a tap; off: never ask. */
      mode: z.enum(['auto', 'dot', 'off']).default('dot'),
      /** Cut the plain background out of A-pose images so the paper doll stands on a transparent background. */
      removeBackground: z.boolean().default(true),
      /** Make the A-pose right after the portrait is locked in the creator. */
      apose: z.boolean().default(true),
    })
    .prefault({}),
  creator: z
    .object({
      /** Offer the creator when a chat has no character yet. */
      offer: z.boolean().default(true),
    })
    .prefault({}),
  mechanics: z
    .object({
      /** Before each reply, tag the player's message and let the rules resolve checks, mini games and talks. */
      decider: z.boolean().default(true),
    })
    .prefault({}),
  travel: z
    .object({
      /** On a journey, walk each beat before the narrator writes it (stops on dusk, rain, crossings...). */
      engine: z.boolean().default(true),
    })
    .prefault({}),
  director: z
    .object({
      /** The director weighs the world after replies and lets plausible events through (W4). */
      enabled: z.boolean().default(true),
      /** A cheap hidden call proposes candidate events from the pressure points; off = the engine's own rules only. */
      ai: z.boolean().default(true),
    })
    .prefault({}),
  light: z
    .object({
      /** Darken the chat background with the light where you are (really dark when pitch black). */
      screen: z.boolean().default(true),
    })
    .prefault({}),
  chatView: z
    .object({
      /** Show replies as narrator prose and speaker bubbles with portraits. */
      enabled: z.boolean().default(true),
      /** Ask the narrator to tag spoken lines as [Name|emotion]. */
      tags: z.boolean().default(true),
    })
    .prefault({}),
  look: z
    .object({
      /** Dress the whole app (top bar, panels, chat, input) in the engine's game look while it is on. */
      game: z.boolean().default(true),
      /** Fold SillyTavern's top icons behind a Backstage button while the game look is on. */
      backstage: z.boolean().default(true),
    })
    .prefault({}),
  game: z
    .object({
      /** Open the isometric game by itself when a chat with a character opens (the agreed main screen). */
      autoOpen: z.boolean().default(true),
      /** Show the narrator's words as captions over the game while they stream in. */
      captions: z.boolean().default(true),
      /** Beats: small actions pile up and the narrator writes one short beat when something matters. */
      beats: z.boolean().default(true),
      /** Bark banks: a cheap call writes short lines per person, played on the map at once. */
      barks: z.boolean().default(true),
      /** Reply chips: after someone speaks to you, three short replies are ready above the composer. */
      chips: z.boolean().default(true),
      /** Sound: the place's ambience (crowd, fire, wind, rain) and the sounds of what you do. */
      sound: z.boolean().default(true),
      /** Quiet generated music under the ambience. */
      music: z.boolean().default(true),
      /** Overall loudness, 0..1. */
      volume: z.number().min(0).max(1).default(0.6),
      /** Phone vibration on hits and falls, and a heartbeat when badly hurt. */
      haptics: z.boolean().default(true),
      /** People's spoken lines read aloud through SillyTavern's TTS (off by default). */
      voices: z.boolean().default(false),
    })
    .prefault({}),
  content: z
    .object({
      /** Install and update the engine's narrator card, world lorebook and player persona. */
      install: z.boolean().default(true),
      /** The narrator was opened once after its first install (later only on request or when switched on). */
      opened: z.boolean().default(false),
    })
    .prefault({}),
});

export type Settings = z.infer<typeof SettingsSchema>;

/** Read settings, filling defaults and dropping anything unreadable instead of failing. */
export function parseSettings(raw: unknown): Settings {
  const parsed = SettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : SettingsSchema.parse({});
}
