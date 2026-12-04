/**
 * Time you can feel in a tavern, and things to do with your hands (next steps, the slice's feel). Pure rules, so
 * they are tested in Node: how full the room is by the hour, how far the candles have burned, how the fire dies
 * without logs, when the keeper calls closing time, the plates job, and a friendly game of dice.
 */

/** People drinking in the common room at this hour (0..23), besides the keeper and the server. */
export function patronsAt(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  if (h < 6) return 0;
  if (h < 11) return 1;
  if (h < 16) return 2;
  if (h < 18) return 3;
  if (h < 22) return 5;
  if (h < 23) return 3;
  return 1;
}

/** Candles are lit at dusk (17:00) and burn down over about seven hours; by day they stand short and unlit. */
export function candleLevel(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const since = h >= 17 ? h - 17 : h < 6 ? h + 7 : -1;
  if (since < 0) return 0.35;
  return Math.max(0.12, 1 - since / 7.5);
}

/** A log burns about three hours: the fire is full, then dies down to embers. */
export const LOG_BURN_S = 3 * 3600;

export function fireLevel(sinceLogS: number): number {
  if (sinceLogS < 0) return 1;
  return Math.max(0, 1 - sinceLogS / LOG_BURN_S);
}

/** Closing time: from 23:00 until dawn the keeper wants you in a room or out of the door. */
export function closingTime(hour: number): boolean {
  const h = ((hour % 24) + 24) % 24;
  return h >= 23 || h < 5;
}

/** The night a closing call belongs to (so it is asked once a night). */
export function nightOf(seconds: number): number {
  return Math.floor((seconds - 12 * 3600) / 86400);
}

/** The patrons who come and go, in the creator's words (their chibis are built from these). */
export const PATRONS = [
  { name: 'a drover', look: { sex: 'male', hair: 'grey', hairLength: 8, wears: ['linen-shirt:brown', 'wool-tunic:green', 'breeches:brown', 'leather-boots'], mood: 'tired' } },
  { name: 'a farmer', look: { sex: 'male', hair: 'auburn', hairLength: 12, wears: ['linen-shirt', 'wool-tunic:brown', 'breeches', 'leather-boots'], mood: 'happy' } },
  { name: 'an old woman', look: { sex: 'female', hair: 'white', hairLength: 40, wears: ['linen-shirt:grey', 'wool-cloak:dark brown', 'shoes'], mood: 'neutral' } },
  { name: 'a carter', look: { sex: 'male', hair: 'black', hairLength: 14, wears: ['linen-shirt:grey', 'gambeson', 'breeches:grey', 'leather-boots'], mood: 'neutral' } },
  { name: 'a weaver', look: { sex: 'female', hair: 'brown', hairLength: 50, wears: ['linen-shirt:blue', 'wool-tunic:blue', 'shoes'], mood: 'happy' } },
] as const;

/**
 * Help out for a meal and a bed (the slice's first small job): take a plate from the counter and carry it to a
 * table, three times.
 */
export class PlatesJob {
  served = 0;
  carrying = false;
  constructor(readonly needed = 3) {}

  get done(): boolean {
    return this.served >= this.needed;
  }

  take(): string {
    if (this.done) return 'That is all of them. Go and tell the keeper.';
    if (this.carrying) return 'Your hands are full already.';
    this.carrying = true;
    return 'You take a steaming plate from the counter.';
  }

  serve(): string {
    if (!this.carrying) return 'Take a plate from the counter first.';
    this.carrying = false;
    this.served++;
    return this.done ? 'The last plate is down. That is the job done.' : `Plate served (${this.served} of ${this.needed}).`;
  }
}

export interface DiceRound {
  mine: [number, number];
  theirs: [number, number];
  result: 'win' | 'lose' | 'draw';
}

/** A friendly throw of two dice each; the higher total wins. */
export function diceRound(rand: () => number = Math.random): DiceRound {
  const d = () => 1 + Math.floor(rand() * 6);
  const mine: [number, number] = [d(), d()];
  const theirs: [number, number] = [d(), d()];
  const a = mine[0] + mine[1];
  const b = theirs[0] + theirs[1];
  return { mine, theirs, result: a > b ? 'win' : a < b ? 'lose' : 'draw' };
}

/** How the player looks right now, in the words people react to (nothing when nothing stands out). */
export function lookWords(s: { wet: number; bloody: boolean; armed: string | null; undressed: boolean; heightM: number }): string[] {
  const out: string[] = [];
  if (s.wet >= 50) out.push('soaked to the skin');
  else if (s.wet >= 20) out.push('wet from the rain');
  if (s.bloody) out.push('bloody');
  if (s.armed) out.push(`armed with ${s.armed}`);
  if (s.undressed) out.push('barely dressed');
  if (s.heightM < 0.8) out.push(`tiny (${Math.round(s.heightM * 100)} cm)`);
  else if (s.heightM > 2.6) out.push(`a giant (${s.heightM.toFixed(1)} m)`);
  return out;
}

/** Overheard words: near enough, the whole line; further, only some words; far, a murmur. */
export function overheard(line: string, distanceM: number): { text: string; whole: boolean } {
  if (distanceM <= 3) return { text: line, whole: true };
  if (distanceM >= 9) return { text: '(murmuring)', whole: false };
  const words = line.split(/\s+/);
  const keep = Math.max(1, Math.round(words.length * (1 - (distanceM - 3) / 6)));
  // The words that carry are the last ones, as a voice rises at the end.
  return { text: `…${words.slice(words.length - keep).join(' ')}`, whole: false };
}
