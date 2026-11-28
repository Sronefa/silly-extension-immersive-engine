/** Turn N of the stub model's scripted story: where the player is and who is there afterwards. */
export function turn(n: number): { where: string; present: string[]; minutes: number };

export const JOURNEY_TURNS: number;
export function journey(n: number): Record<string, unknown> & { minutes: number; activity: string };
export function journeyMinutes(n: number): number;

export const PEOPLE_ROAD: number;
export const PEOPLE_TURNS: number;

export const MARKET_TURNS: number;
