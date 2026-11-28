import { z } from 'zod';

/** Global extension settings, stored in SillyTavern's extensionSettings. Per-chat state is not here. */
export const SettingsSchema = z.object({
  settingsVersion: z.literal(1).default(1),
  enabled: z.boolean().default(true),
  hud: z.object({ collapsed: z.boolean().default(false) }).prefault({}),
  gateway: z
    .object({
      /** job type -> connection profile id */
      routes: z.record(z.string(), z.string()).default({}),
      /** estimated tokens per turn for hidden calls; 0 = unlimited */
      turnBudget: z.number().int().nonnegative().default(0),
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
});

export type Settings = z.infer<typeof SettingsSchema>;

/** Read settings, filling defaults and dropping anything unreadable instead of failing. */
export function parseSettings(raw: unknown): Settings {
  const parsed = SettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : SettingsSchema.parse({});
}
