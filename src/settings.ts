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
});

export type Settings = z.infer<typeof SettingsSchema>;

/** Read settings, filling defaults and dropping anything unreadable instead of failing. */
export function parseSettings(raw: unknown): Settings {
  const parsed = SettingsSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : SettingsSchema.parse({});
}
