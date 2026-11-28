import { z } from 'zod';

/**
 * Crime and law (W3). Laws are codes per jurisdiction (a realm, or a free city), given from the pack and coloured by
 * the story. A crime exists for the law only through witnesses (their own, possibly wrong, memory of the culprit) or
 * evidence; reported crimes raise the heat of that jurisdiction, wanted notices travel at the speed of news, the
 * watch may recognise the player, and an arrest leads to custody, a trial (played when you attend, or without you
 * in a venal court) and a sentence from the code: fines and floggings up to penal slavery, and rarely death.
 */

const Id = z.string().min(1).max(80);
const Time = z.number().int().nonnegative();
const Text = z.string().max(400);

export const JurisdictionSchema = z.object({
  /** The realm or town place id it covers. */
  id: Id,
  name: z.string().min(1).max(120),
  code: z.string().min(1).max(40),
  /** Local quirks in words ("no blades within the walls"). */
  quirks: z.array(z.string().max(160)).max(8),
  /** 0..1 */
  corruption: z.number().min(0).max(1),
  harsh: z.number().min(0).max(1),
  /** Heat: how hard the watch looks for the player, 0..100. */
  heat: z.number().min(0).max(100),
  /** Offenses the player knows are illegal here (learned). */
  known: z.array(z.string().max(40)).max(40),
  /** Exiled from here until. */
  exiledUntil: Time.nullable(),
});
export type Jurisdiction = z.infer<typeof JurisdictionSchema>;

export const CRIME_STATES = ['unseen', 'unreported', 'reported', 'charged', 'judged', 'dropped'] as const;
export type CrimeState = (typeof CRIME_STATES)[number];

export const WitnessSchema = z.object({
  npcId: Id,
  /** Their account of the culprit (may be wrong). */
  account: Text,
  /** Will they tell the watch? */
  reports: z.boolean(),
  /** When they tell. */
  at: Time,
  /** Their description is wrong in a detail. */
  wrong: z.boolean(),
});

export const CrimeSchema = z.object({
  id: Id,
  offense: z.string().min(1).max(40),
  jurisdiction: Id,
  placeId: Id.nullable(),
  at: Time,
  /** 'player' or an NPC id. */
  culprit: Id,
  victim: z.object({ npcId: Id.nullable(), name: z.string().max(80) }),
  what: Text,
  witnesses: z.array(WitnessSchema).max(20),
  /** Evidence left: blood, marked goods, tracks, a mana trace, a body. */
  evidence: z.array(z.string().max(40)).max(10),
  state: z.enum(CRIME_STATES),
});
export type Crime = z.infer<typeof CrimeSchema>;

export const NoticeSchema = z.object({
  id: Id,
  jurisdiction: Id,
  /** 'player' or an NPC id. */
  culprit: Id,
  crimes: z.array(Id).max(20),
  /** What the notice says (built from the witnesses, possibly wrong). */
  description: Text,
  bounty: z.number().min(0),
  postedAt: Time,
  /** Where it was first posted (news spreads from here). */
  origin: z.object({ x: z.number(), y: z.number() }),
  /** The player has seen or heard of it. */
  seen: z.boolean(),
  /** Image id in the album, once a picture is made. */
  imageId: z.string().max(80).nullable(),
  active: z.boolean(),
});
export type Notice = z.infer<typeof NoticeSchema>;

export const STAGES = ['held', 'trial', 'prison', 'execution'] as const;
export type Stage = (typeof STAGES)[number];

export const CustodySchema = z.object({
  jurisdiction: Id,
  crimes: z.array(Id).max(20),
  since: Time,
  stage: z.enum(STAGES),
  /** When the trial sits, or the execution takes place, or the prison term ends. */
  until: Time,
  /** The trial is played as a scene now. */
  trialOpen: z.boolean(),
  /** Where they are held. */
  placeId: Id.nullable(),
});
export type Custody = z.infer<typeof CustodySchema>;

export const STATUS_KINDS = ['free', 'citizen', 'noble', 'clergy', 'foreigner', 'serf', 'bonded', 'convict', 'slave', 'outlaw'] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

export const LegalStatusSchema = z.object({
  kind: z.enum(STATUS_KINDS),
  /** Who owns them (bonded, slave) or who holds their term (convict). */
  owner: z.object({ npcId: Id.nullable(), name: z.string().max(80) }).nullable(),
  since: Time,
  /** End of a term (bonded years, labor years); null = for life. */
  until: Time.nullable(),
  /** Which jurisdiction made it so. */
  jurisdiction: Id.nullable(),
  why: Text,
});
export type LegalStatus = z.infer<typeof LegalStatusSchema>;

export const VerdictSchema = z.object({
  at: Time,
  jurisdiction: Id,
  crimes: z.array(z.string().max(40)).max(20),
  guilty: z.boolean(),
  sentence: Text,
  attended: z.boolean(),
});
export type Verdict = z.infer<typeof VerdictSchema>;

/** Goods taken unlawfully: who owns them and whether they bear a mark. */
export const StolenSchema = z.object({
  owner: z.object({ npcId: Id.nullable(), name: z.string().max(80) }),
  at: Time,
  jurisdiction: Id.nullable(),
  marked: z.boolean(),
});

export const LawSchema = z.object({
  jurisdictions: z.record(Id, JurisdictionSchema),
  crimes: z.record(Id, CrimeSchema),
  notices: z.record(Id, NoticeSchema),
  custody: CustodySchema.nullable(),
  status: LegalStatusSchema,
  /** The status was set from the created character once. */
  statusSet: z.boolean(),
  /** Item id -> stolen record. */
  stolen: z.record(Id, StolenSchema),
  verdicts: z.array(VerdictSchema).max(40),
  /** A pending arrest attempt the narrator must play (guards recognised the player). */
  arrest: z.object({ at: Time, jurisdiction: Id, text: Text }).nullable(),
  seq: z.number().int().nonnegative(),
});
export type Law = z.infer<typeof LawSchema>;

export function defaultLaw(start: number): Law {
  return {
    jurisdictions: {},
    crimes: {},
    notices: {},
    custody: null,
    status: { kind: 'free', owner: null, since: start, until: null, jurisdiction: null, why: '' },
    statusSet: false,
    stolen: {},
    verdicts: [],
    arrest: null,
    seq: 0,
  };
}
