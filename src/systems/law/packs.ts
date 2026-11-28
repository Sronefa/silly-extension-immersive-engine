import { z } from 'zod';
import lawJson from '../../../packs/fantasy/law.json';

export const PUNISHMENTS = ['fine', 'stocks', 'flogging', 'branding', 'mutilation', 'prison', 'labor', 'slavery', 'exile', 'death'] as const;
export type Punishment = (typeof PUNISHMENTS)[number];

export const JUSTICE = ['summary', 'magistrate', 'noble', 'ordeal', 'combat', 'absent'] as const;
export type Justice = (typeof JUSTICE)[number];

const Sentence = z.object({ kind: z.enum(PUNISHMENTS), weight: z.number().positive(), min: z.number().optional(), max: z.number().optional() });
export type SentenceRow = z.infer<typeof Sentence>;

export const LawPackSchema = z.object({
  offenses: z.record(z.string(), z.object({ name: z.string(), severity: z.number().int().min(1).max(5), local: z.boolean().optional() })),
  codes: z.record(
    z.string(),
    z.object({
      name: z.string(),
      justice: z.enum(JUSTICE),
      attend: z.boolean(),
      corruption: z.number(),
      debtSlavery: z.boolean(),
      harsh: z.number(),
      illegal: z.array(z.string()),
      sentences: z.record(z.string(), z.array(Sentence).min(1)),
    }),
  ),
  codeOdds: z.record(z.string(), z.number()),
  justiceWords: z.record(z.enum(JUSTICE), z.string()),
  laborPlaces: z.array(z.string()).min(1),
});
export type LawPack = z.infer<typeof LawPackSchema>;

export const LAW: LawPack = LawPackSchema.parse(lawJson);

/** Match an offense from the story ("stole a purse", "killed the guard") to a pack offense. */
export function resolveOffense(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (!t) return null;
  if (LAW.offenses[t]) return t;
  for (const [id, o] of Object.entries(LAW.offenses)) if (t === o.name) return id;
  const alias: [RegExp, string][] = [
    [/murder|kill|slay|slew|assassinat/, 'murder'],
    [/treason|rebel|regicide/, 'treason'],
    [/kidnap|abduct/, 'kidnapping'],
    [/arson|set fire|burn(ed|t) (down|the)/, 'arson'],
    [/desert/, 'desertion'],
    [/exile/, 'exile-breach'],
    [/escape|broke out|jailbreak/, 'escape'],
    [/sorcer|witchcraft|necroman|unlicensed magic|forbidden magic/, 'sorcery'],
    [/false coin|counterfeit|forged coin|fake coin/, 'false-coin'],
    [/wound|stab|maim|cut (him|her|them)/, 'wounding'],
    [/rob|mug|hold.?up|highway/, 'robbery'],
    [/burglar|break.?in|broke into|housebreak/, 'burglary'],
    [/pickpocket|cutpurse|lift(ed)? a purse|sleight/, 'pickpocketing'],
    [/smuggl/, 'smuggling'],
    [/contraband/, 'contraband'],
    [/clip/, 'clipping'],
    [/default|unpaid debt/, 'default'],
    [/assault|attack|hit|punch|struck|beat/, 'assault'],
    [/resist|fled the guard|fought the guard/, 'resisting'],
    [/brib/, 'bribery'],
    [/blasphem|desecrat|sacrileg/, 'blasphemy'],
    [/fraud|cheat|swindl|con /, 'fraud'],
    [/poach/, 'poaching'],
    [/brawl|fight/, 'brawling'],
    [/trespass|sneak(ed)? into/, 'trespass'],
    [/vagran|begging/, 'vagrancy'],
    [/blade|weapon|armed/, 'weapons'],
    [/steal|stole|theft|thie|took|shoplift|swipe/, 'theft'],
  ];
  for (const [re, id] of alias) if (re.test(t)) return id;
  return null;
}
