import { overheard } from './tavern';
import type { Actor, PlaceSession } from './session';
import { paceFor } from './session';
import type { ChibiSpec } from './chibi/spec';

/**
 * Townsfolk on the map: the living-town engine says who is out and where they are going; the crowd puts them on
 * the land around the player, walks them along the streets, sends them in at their doors and out again, keeps a
 * friend's talk going, turns heads at a stranger and clears the street when steel comes out.
 *
 * Only people near the player are on the map (how many depends on the quality tier); everyone else is worked out
 * by the hour from their schedule, so a town far away costs nothing.
 */

export interface CrowdPerson {
  /** The resident's id in the town. */
  id: string;
  /** `town:<id>`, or `npc:<npcId>` for a story person living this life. */
  actorId: string;
  name: string;
  heightM: number;
  /** Their look in the creator's words (the screen paints a chibi from it once). */
  look: Record<string, unknown>;
  /** Where they are now and where they are heading, global tiles [row, col]. */
  at: [number, number];
  to: [number, number];
  moving: boolean;
  /** What they are doing (stall, field, patrol, chat, play, sit...). */
  kind: string;
  loop?: [number, number][];
  /** Heading in at a door at the end of the walk. */
  enter: boolean;
  /** Just came out of this door (global tiles), so they appear there rather than mid-street. */
  leftDoor: [number, number] | null;
  /** Talking with this resident (their id), when the kind is chat. */
  partner: string | null;
  /** Hurrying (rain, the cold, the dark). */
  hurry: boolean;
  /** Keeps the peace (a guard, the watch): runs toward trouble, not away. */
  guard?: boolean;
  /** Someone the player met: how they feel about them (they come over gladly, or shy away). */
  feel?: 'warm' | 'cold' | 'afraid' | 'grateful' | 'angry' | null;
}

/** Sellers calling their wares, by what they hold (bread, apples) or anything else. */
const WARES: Record<string, string[]> = {
  bread: ['Fresh bread! Still warm!', 'Loaves, rolls, a honey cake!', 'Bread here, baked at dawn!'],
  apple: ['Apples, sweet and crisp!', 'Turnips, onions, good greens!', 'Fresh from the field, come see!'],
  any: ['Come and look, no harm in looking!', 'Fair prices, friend!', 'Best in the market, ask anyone!', 'You there, have a look!'],
};

/** A child come up to look at the player. */
const KIDS = ['Are you a knight?', 'Where are you from?', 'Got any sweets?', 'Mama says not to talk to strangers…', 'Wanna see a frog?', 'Can I come with you?'];

/** What is worth stooping for in the street. */
const WORTH = new Set(['valuable', 'weapon', 'tool', 'container']);

const DRUNK = ['*hic*', 'I’m not drunk! I’m… *hic*… thinking.', 'One more! Jusht one…', '♪ Oh the river runs… *hic* ♪', 'Who moved the street?'];

const MOURN = ['…', 'Rest easy now.', 'With the gods now.', 'Good years, long years.', '*a quiet sob*'];

const SONGS = ['♪ ♫ ♪', '♪ Oh the river runs down to the sea… ♪', '♫ Fill the cup and fill it high… ♫', '♪ ♪ ♫', '♪ My love wears a ribbon of green… ♪'];
const CHEERS = ['To the happy couple!', 'Long life to them both!', 'A kiss! A kiss!', 'Ha! Look at them blush!'];

export interface CrowdPort {
  /** Everyone out near the land on screen, nearest to the player first, at most `cap`. */
  folk(origin: [number, number], size: number, near: [number, number], cap: number): CrowdPerson[];
  /** A word to the player as they pass, or null. */
  greet(id: string): string | null;
  /** A short exchange between two who are talking. */
  chat(a: string, b: string): { who: 0 | 1; line: string; lead: boolean }[];
  /** Overheard something worth remembering. */
  heard?(text: string): void;
  /** The town crier's next call (the news, a notice, the market), or null. */
  cry?(): string | null;
  /** Trouble: a fight or drawn steel clears the street. */
  alarm?(): boolean;
  /** Townsfolk who saw a crime: they become witnesses the law knows. */
  witness?(crimeId: string, ids: string[]): void;
  /** What the watch would notice about the player: a wanted face, steel in hand, a stranger out at night. */
  watch?(): { wanted: boolean; armed: string | null; night: boolean; stranger: boolean } | null;
  /** A guard noticed the player (the story hears of it). */
  spotted?(kind: 'wanted' | 'armed' | 'night', guard: string): void;
  /** A chasing guard caught up and took hold of the player (a wanted face, or a crime they came running to). */
  caught?(why: 'wanted' | 'crime', guard: string): void;
  /** The player gave a chasing guard the slip. */
  lost?(guard: string): void;
  /** A townsperson picked up something of the player's left in the street: handed back, or pocketed. */
  found?(itemId: string, residentId: string, honest: boolean, seen: boolean): void;
}

interface Walker {
  person: CrowdPerson;
  actor: Actor;
  /** The spot they are walking to (window coordinates). */
  goal: { x: number; y: number } | null;
  /** They vanish when they reach the goal (a door). */
  vanish: boolean;
  /** Seconds left before they may move again on their own (fidgeting at a spot). */
  idle: number;
  loopAt: number;
  lastGreet: number;
  /** Real-time ms until which they keep the spot (talking to the player). */
  hold: number;
  fleeing: boolean;
  /** A guard on their way to the trouble. */
  responding: boolean;
  /** Gathered round a fight to watch (they scatter when the watch comes). */
  gawk?: boolean;
  /** Going to pick up something left lying in the street: an honest one brings it back, others pocket it. */
  fetch?: { id: string; honest: boolean };
  /** Why they came running: a wanted face or a crime ends in a hand on the shoulder, a brawl only in a stare. */
  why?: 'wanted' | 'crime' | 'alarm';
  /** When they came running, and since when they have stood within arm's reach (real ms). */
  since?: number;
  close?: number;
}

/** How far a chasing guard keeps on (m) and for how long (ms) before giving up. */
const LOSE_AT = 26;
const CHASE_MS = 50_000;
/** Within this reach (m) for this long (ms), the guard takes hold. */
const SEIZE_M = 2.3;
const SEIZE_MS = 2200;

/** People on screen at each quality tier. */
export const CROWD_CAP = { full: 40, balanced: 28, light: 14 } as const;

export class Crowd {
  readonly walkers = new Map<string, Walker>();
  private nextSync = 0;
  private nextChat = 0;
  private globalGreet = 0;
  private nextWares = 0;
  private nextKid = 0;
  private talking: { a: Walker; b: Walker; lines: { who: 0 | 1; line: string; lead: boolean }[]; at: number } | null = null;
  /** People who just came on: counts for the stats overlay and tests. */
  spawned = 0;
  cap: number = CROWD_CAP.full;
  /** The crowd's own speech (the screen shows a bubble). */
  onSay: (actorId: string, text: string) => void = () => {};
  /** Chance source (tests replace it). */
  rand: () => number = Math.random;

  constructor(
    private readonly session: PlaceSession,
    private readonly port: CrowdPort,
    private readonly origin: [number, number],
    private readonly size: number,
    private readonly makeSpec: (look: Record<string, unknown>, heightM: number) => ChibiSpec,
  ) {}

  /** Is this map actor one of the crowd's? */
  owns(actorId: string): boolean {
    for (const w of this.walkers.values()) if (w.actor.id === actorId) return true;
    return false;
  }

  personOf(actorId: string): CrowdPerson | null {
    for (const w of this.walkers.values()) if (w.actor.id === actorId) return w.person;
    return null;
  }

  /** Stop and face the player for a while (a talk); they go back to their day after. */
  hold(actorId: string, ms: number, now: number): void {
    for (const w of this.walkers.values()) {
      if (w.actor.id !== actorId) continue;
      w.hold = now + ms;
      w.actor.path = null;
      w.actor.drive = 0;
      this.session.lookAt(w.actor, this.session.player);
    }
  }

  /** Let go of someone (they became a story person standing with the player). */
  release(actorId: string): void {
    for (const [id, w] of this.walkers) if (w.actor.id === actorId) this.walkers.delete(id);
  }

  private local(t: [number, number]): { x: number; y: number } {
    return { x: t[1] - this.origin[1], y: t[0] - this.origin[0] };
  }

  private inside(p: { x: number; y: number }, m = 0): boolean {
    return p.x >= m && p.y >= m && p.x < this.size - m && p.y < this.size - m;
  }

  /** Walking speed: a stroll, quicker in the rain, at the pace of their legs. */
  private speed(w: Walker): number {
    const base = w.fleeing ? 3.2 : w.person.hurry ? 1.9 : w.person.kind === 'play' ? 1.8 : 1.25;
    return base * paceFor(w.person.heightM);
  }

  private walkTo(w: Walker, goal: { x: number; y: number }, vanish: boolean): void {
    // Toward a goal off the land on screen: as far as the edge, then they walk out of sight.
    let g = goal;
    let off = false;
    if (!this.inside(g, 1)) {
      off = true;
      const a = w.actor;
      const S = this.size - 1.5;
      let k = 1;
      if (g.x < 1) k = Math.min(k, (a.x - 1) / Math.max(1e-6, a.x - g.x));
      if (g.x > S) k = Math.min(k, (S - a.x) / Math.max(1e-6, g.x - a.x));
      if (g.y < 1) k = Math.min(k, (a.y - 1) / Math.max(1e-6, a.y - g.y));
      if (g.y > S) k = Math.min(k, (S - a.y) / Math.max(1e-6, g.y - a.y));
      k = Math.max(0, k);
      g = { x: a.x + (g.x - a.x) * k, y: a.y + (g.y - a.y) * k };
    }
    w.goal = g;
    w.vanish = vanish || off;
    const ok = this.session.drive(w.actor, g, this.speed(w));
    if (!ok) {
      // No way there from here (a wall of houses, the river): they will try again later.
      w.goal = null;
      w.idle = 4 + this.rand() * 4;
    }
  }

  /** Once a frame (dt in seconds, now in ms). Syncs with the schedule about once a second. */
  update(dt: number, now: number): void {
    const p = this.session.player;
    if (now >= this.nextSync) {
      this.nextSync = now + 1000;
      this.sync(now);
    }
    const alarm = this.port.alarm?.() ?? false;
    // The watch close to the trouble: those who gathered to watch scatter.
    let watchNear = false;
    for (const w of this.walkers.values()) if (w.responding && Math.hypot(w.actor.x - p.x, w.actor.y - p.y) < 7) watchNear = true;
    for (const [id, w] of this.walkers) {
      const a = w.actor;
      if (alarm && !w.fleeing && !w.responding && !w.gawk && Math.hypot(a.x - p.x, a.y - p.y) < 22) {
        if (w.person.guard) this.respond(w, 'Halt! Break it up!', 'alarm', now);
        // Some come to watch a fight (grown folk, not the timid); the rest run.
        else if (w.person.kind !== 'play' && w.person.feel !== 'afraid' && !watchNear && this.rand() < 0.4) this.gather(w);
        else this.flee(w);
      }
      if (w.gawk) {
        if (!alarm || watchNear) {
          w.gawk = false;
          if (watchNear && this.rand() < 0.5) this.onSay(a.id, this.rand() < 0.5 ? 'The watch!' : 'Scatter!');
          this.flee(w);
        } else if (!a.path) this.session.lookAt(a, p);
        continue;
      }
      if (w.responding) {
        if (this.pursuit(w, now)) continue;
        // Guards close in on the trouble and stand over it.
        if (Math.hypot(a.x - p.x, a.y - p.y) > 2.2 && (!a.path || a.drive === 0) && now >= w.hold) {
          w.hold = 0;
          this.chase(w);
        } else if (!a.path) this.session.lookAt(a, p);
        continue;
      }
      if (w.fetch && (!a.path || a.drive === 0)) {
        this.pickUp(w, now);
        continue;
      }
      if (w.hold > now) {
        this.session.lookAt(a, p);
        continue;
      }
      const arrived = !a.path || a.drive === 0;
      if (arrived && w.goal && Math.hypot(a.x - w.goal.x, a.y - w.goal.y) < 1.2 && w.vanish) {
        this.session.removeActor(a.id);
        this.walkers.delete(id);
        continue;
      }
      if (!arrived) continue;
      w.idle -= dt;
      if (w.idle > 0) continue;
      this.atSpot(w);
    }
    this.talk(now);
    this.greet(now);
  }

  /** What they do once they are where they meant to be. */
  private atSpot(w: Walker): void {
    const a = w.actor;
    const k = w.person.kind;
    if (w.person.loop?.length && (k === 'patrol' || k === 'lamps' || k === 'stroll' || k === 'errand')) {
      w.loopAt = (w.loopAt + 1) % w.person.loop.length;
      this.walkTo(w, this.local(w.person.loop[w.loopAt]!), false);
      w.idle = k === 'lamps' ? 3 : k === 'errand' ? 2 : 1 + this.rand() * 2;
      return;
    }
    if (k === 'cry') {
      // The crier rings a hand bell and calls the news to the square; close enough, the player catches it all.
      const p = this.session.player;
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      const line = d < 18 ? this.port.cry?.() : null;
      if (line) {
        this.onSay(a.id, line);
        if (d < 10) this.port.heard?.(`heard the town crier call: "${line}"`);
      }
      this.session.lookAt(a, p);
      w.idle = 22 + this.rand() * 14;
      return;
    }
    if (k === 'play') {
      // Children run about near their spot; now and then one runs up to look at the stranger.
      const p = this.session.player;
      const now = performance.now();
      if (!w.person.hurry && now >= this.nextKid && Math.hypot(a.x - p.x, a.y - p.y) < 7 && this.rand() < 0.2) {
        this.nextKid = now + 25_000 + this.rand() * 20_000;
        this.walkUp(w, now);
        this.onSay(a.id, KIDS[Math.floor(this.rand() * KIDS.length)]!);
        w.idle = 1;
        return;
      }
      const home = this.local(w.person.to);
      this.walkTo(w, { x: home.x + (this.rand() - 0.5) * 6, y: home.y + (this.rand() - 0.5) * 6 }, false);
      w.idle = 1 + this.rand() * 3;
      return;
    }
    if (k === 'field' || k === 'yard') {
      // Bent over the rows, then a few steps on.
      a.pose = this.rand() < 0.55 ? 'kneel' : 'stand';
      if (a.pose === 'stand' && this.rand() < 0.5) {
        const home = this.local(w.person.to);
        const r = k === 'yard' ? 1.5 : 5;
        this.walkTo(w, { x: home.x + (this.rand() - 0.5) * r, y: home.y + (this.rand() - 0.5) * r * 0.6 }, false);
      }
      w.idle = 5 + this.rand() * 8;
      return;
    }
    if (k === 'perform') {
      // A minstrel on the square: a tune, now and then a verse; the near ones drift over to listen.
      const p = this.session.player;
      this.faceNearest(w);
      if (Math.hypot(a.x - p.x, a.y - p.y) < 20) this.onSay(a.id, SONGS[Math.floor(this.rand() * SONGS.length)]!);
      w.idle = 10 + this.rand() * 8;
      return;
    }
    if (k === 'wedding') {
      // The wedding party at the temple door: the couple at its heart, the guests about them, a cheer now and then.
      this.faceNearest(w);
      if (this.rand() < 0.12) this.onSay(a.id, CHEERS[Math.floor(this.rand() * CHEERS.length)]!);
      w.idle = 8 + this.rand() * 8;
      return;
    }
    if (k === 'drunk') {
      // Put out of the inn at closing: sways, sits down in the street, talks to nobody in particular.
      a.pose = this.rand() < 0.4 ? 'sit' : 'stand';
      this.faceNearest(w);
      if (this.rand() < 0.5) this.onSay(a.id, DRUNK[Math.floor(this.rand() * DRUNK.length)]!);
      w.idle = 6 + this.rand() * 6;
      return;
    }
    if (k === 'funeral') {
      // Mourners at the temple door, quiet; a low word now and then.
      a.pose = 'stand';
      this.faceNearest(w);
      if (this.rand() < 0.06) this.onSay(a.id, MOURN[Math.floor(this.rand() * MOURN.length)]!);
      w.idle = 12 + this.rand() * 10;
      return;
    }
    if (k === 'shelter') {
      // Under the eaves by their own door, watching the street in the rain.
      a.pose = 'stand';
      this.faceNearest(w);
      w.idle = 12 + this.rand() * 10;
      return;
    }
    if (k === 'beg') {
      // Sat by a wall with a bowl, asking whoever passes.
      a.pose = 'sit';
      this.faceNearest(w);
      w.idle = 15;
      return;
    }
    if (k === 'sit') {
      a.pose = 'sit';
      w.idle = 20;
      return;
    }
    if (k === 'market' || k === 'stall') {
      // Customers drift between stalls; sellers turn to whoever is near.
      if (k === 'market' && this.rand() < 0.3) {
        const home = this.local(w.person.to);
        this.walkTo(w, { x: home.x + (this.rand() - 0.5) * 3, y: home.y + (this.rand() - 0.5) * 3 }, false);
      } else this.faceNearest(w);
      // A seller calls out to a passer-by now and then (one voice at a time across the market).
      const p = this.session.player;
      const now = performance.now();
      if (k === 'stall' && now >= this.nextWares && Math.hypot(a.x - p.x, a.y - p.y) < 8 && this.rand() < 0.35) {
        this.nextWares = now + 7000 + this.rand() * 6000;
        const holds = ((w.person.look as { holds?: string[] }).holds ?? []) as string[];
        const bank = WARES[holds.find((h) => WARES[h]) ?? 'any']!;
        this.onSay(a.id, bank[Math.floor(this.rand() * bank.length)]!);
      }
      w.idle = 3 + this.rand() * 5;
      return;
    }
    if ((k === 'chat' || k === 'quarrel') && w.person.partner) {
      const o = this.walkers.get(w.person.partner);
      if (o) this.session.lookAt(a, o.actor);
      w.idle = 2 + this.rand() * 2;
      return;
    }
    this.faceNearest(w);
    w.idle = 3 + this.rand() * 6;
  }

  private faceNearest(w: Walker): void {
    let best: Actor | null = null;
    let bd = 3.5;
    for (const o of [this.session.player, ...this.session.actors]) {
      if (o === w.actor) continue;
      const d = Math.hypot(o.x - w.actor.x, o.y - w.actor.y);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    if (best) this.session.lookAt(w.actor, best);
  }

  /** A guard heads for the player, calling out. */
  private respond(w: Walker, line: string | null, why: 'wanted' | 'crime' | 'alarm', now = performance.now()): void {
    w.responding = true;
    w.why = why;
    w.since = now;
    w.close = 0;
    w.person = { ...w.person, kind: 'respond', loop: undefined };
    w.actor.pose = 'stand';
    if (line) this.onSay(w.actor.id, line);
    this.chase(w);
  }

  /**
   * How a chase ends: a guard who stays within arm's reach takes hold of a wanted or thieving player; one left far
   * behind, or chasing too long, gives up and goes back to their rounds. True when the chase ended this frame.
   */
  private pursuit(w: Walker, now: number): boolean {
    const p = this.session.player;
    const a = w.actor;
    const d = Math.hypot(a.x - p.x, a.y - p.y);
    if (w.why === 'wanted' || w.why === 'crime') {
      if (d <= SEIZE_M) {
        w.close ||= now;
        if (now - w.close >= SEIZE_MS) {
          this.onSay(a.id, this.rand() < 0.5 ? 'Got you. You are coming with me.' : 'That is enough running. Hands where I can see them.');
          this.port.caught?.(w.why, a.name);
          this.endChase(w, now, 30_000);
          return true;
        }
      } else w.close = 0;
    }
    const long = now - (w.since ?? now) > CHASE_MS;
    if (d > LOSE_AT || (long && d > 6)) {
      this.onSay(a.id, this.rand() < 0.5 ? 'Blast it, lost them…' : 'Where did they go?');
      if (w.why !== 'alarm') this.port.lost?.(a.name);
      this.endChase(w, now, 4000);
      return true;
    }
    if (long && w.why === 'alarm') {
      this.endChase(w, now, 3000);
      return true;
    }
    return false;
  }

  /** Back to their own day after a chase (they stand and catch their breath first). */
  private endChase(w: Walker, now: number, rest: number): void {
    w.responding = false;
    w.why = undefined;
    w.close = 0;
    w.goal = null;
    w.hold = now + rest;
    // A different kind, so the next sync gives them their orders again.
    w.person = { ...w.person, kind: 'respond' };
    this.eyed.set(w.person.id, now + 240_000);
  }

  private chase(w: Walker): void {
    const p = this.session.player;
    const a = w.actor;
    const d = Math.hypot(p.x - a.x, p.y - a.y);
    const k = Math.max(0, d - 1.4) / Math.max(d, 1e-6);
    w.goal = { x: a.x + (p.x - a.x) * k, y: a.y + (p.y - a.y) * k };
    w.vanish = false;
    this.session.drive(a, w.goal, 3 * paceFor(w.person.heightM));
  }

  /**
   * A crime in the street: those near enough to see it cry out, the rest of the street flees or gawps, and any
   * guard about comes running. Returns who saw it (resident ids).
   */
  outcry(crimeId: string, cry: string, severe: boolean, night: boolean): string[] {
    const p = this.session.player;
    const sight = night ? 7 : 16;
    const seen: Walker[] = [];
    for (const w of this.walkers.values()) {
      const d = Math.hypot(w.actor.x - p.x, w.actor.y - p.y);
      if (d <= sight) seen.push(w);
    }
    seen.sort((a, b) => Math.hypot(a.actor.x - p.x, a.actor.y - p.y) - Math.hypot(b.actor.x - p.x, b.actor.y - p.y));
    const crier = seen.find((w) => !w.person.guard && w.person.kind !== 'play');
    if (crier) this.onSay(crier.actor.id, cry);
    for (const w of this.walkers.values()) {
      if (w.person.guard) {
        this.respond(w, w === seen[0] ? 'Stop right there!' : null, 'crime');
        continue;
      }
      if (seen.includes(w) && severe) this.flee(w);
      else if (seen.includes(w)) {
        // A lesser crime: they stop and stare.
        w.hold = performance.now() + 6000;
        w.actor.path = null;
        w.actor.drive = 0;
        this.session.lookAt(w.actor, p);
      }
    }
    const ids = seen.map((w) => w.person.id);
    this.port.witness?.(crimeId, ids);
    return ids;
  }

  /** Run for the nearest door and get inside. */
  /** Things of worth left lying in the street (the player walked off): someone near notices and goes for it. */
  private readonly noticed = new Set<string>();
  private lootTick(): void {
    if (!this.port.found) return;
    const p = this.session.player;
    for (const it of this.session.items) {
      if (this.noticed.has(it.id) || !WORTH.has(it.kind) || Math.hypot(it.x - p.x, it.y - p.y) < 3.5) continue;
      let best: Walker | null = null;
      let bd = 7;
      for (const w of this.walkers.values()) {
        if (w.fleeing || w.responding || w.gawk || w.fetch || w.person.kind === 'play' || w.person.kind === 'stall') continue;
        const d = Math.hypot(w.actor.x - it.x, w.actor.y - it.y);
        if (d < bd) {
          bd = d;
          best = w;
        }
      }
      if (!best) continue;
      this.noticed.add(it.id);
      best.fetch = { id: it.id, honest: !!best.person.guard || best.person.feel === 'warm' || best.person.feel === 'grateful' || this.rand() < 0.55 };
      best.hold = 0;
      this.walkTo(best, { x: it.x, y: it.y }, false);
      return;
    }
  }

  /** At the thing: picked up, then brought to the player or slipped into a pocket with a look round. */
  private pickUp(w: Walker, now: number): void {
    const f = w.fetch!;
    w.fetch = undefined;
    const it = this.session.items.find((i) => i.id === f.id);
    const a = w.actor;
    if (!it || Math.hypot(a.x - it.x, a.y - it.y) > 1.6) return;
    const p = this.session.player;
    const seen = Math.hypot(a.x - p.x, a.y - p.y) < 16;
    if (f.honest) {
      this.walkUp(w, now);
      this.onSay(a.id, this.rand() < 0.5 ? `Is this yours? You dropped your ${it.name}!` : `Here, you left this lying in the street.`);
    } else if (seen && this.rand() < 0.5) this.onSay(a.id, '*glances round, and pockets something*');
    this.port.found!(it.id, w.person.id, f.honest, seen);
  }

  /** Come over to watch a fight: a ring of onlookers a few steps off, shouting now and then. */
  private gather(w: Walker): void {
    w.gawk = true;
    const p = this.session.player;
    const a = w.actor;
    const d = Math.max(0.5, Math.hypot(a.x - p.x, a.y - p.y));
    const ring = 4.5 + this.rand() * 2;
    const spot = this.session.nearestFree(a, p.x + ((a.x - p.x) / d) * ring, p.y + ((a.y - p.y) / d) * ring, 2) ?? { x: a.x, y: a.y };
    this.walkTo(w, spot, false);
    if (this.rand() < 0.3) this.onSay(a.id, ['Fight! Fight!', 'Hit back!', 'Somebody get the watch!', 'Ooh, that’ll hurt!'][Math.floor(this.rand() * 4)]!);
  }

  private flee(w: Walker): void {
    w.fleeing = true;
    w.person = { ...w.person, kind: 'flee', loop: undefined };
    const a = w.actor;
    a.pose = 'stand';
    let best: { x: number; y: number } | null = null;
    let bd = Infinity;
    for (const pr of this.session.grid.props) {
      if (pr.id !== 'house-door' || pr.params.building) continue;
      const d = Math.hypot(pr.c + 0.5 - a.x, pr.r + 0.5 - a.y);
      if (d < bd) {
        bd = d;
        best = { x: pr.c + 0.5, y: pr.r + 0.5 };
      }
    }
    const p = this.session.player;
    // No door near: away from the trouble, off the land on screen.
    const away = best && bd < 25 ? best : { x: a.x + (a.x - p.x) * 10, y: a.y + (a.y - p.y) * 10 };
    this.walkTo(w, away, true);
    if (this.rand() < 0.25) this.onSay(a.id, ['Run!', 'Gods!', 'Help! Guards!', 'Get inside!'][Math.floor(this.rand() * 4)]!);
  }

  /** Match the map to the schedule: newcomers come on, those gone in or away go off, new errands start. */
  /** When each guard may next take notice of the player again (resident id to ms). */
  private eyed = new Map<string, number>();
  private watchQuiet = 0;

  /**
   * The watch keeps an eye out: a guard who sees a wanted face shouts and closes in; one who sees a blade in hand
   * walks over and tells the player to put it away; the night watch challenges a stranger out late.
   */
  private watchTick(now: number): void {
    const look = this.port.watch?.();
    if (!look || (!look.wanted && !look.armed && !(look.night && look.stranger))) return;
    // One of the watch speaks for them all: the others leave it a while before they ask again.
    if (!look.wanted && now < this.watchQuiet) return;
    const p = this.session.player;
    for (const w of this.walkers.values()) {
      if (!w.person.guard || w.fleeing || w.responding || now < (this.eyed.get(w.person.id) ?? 0)) continue;
      const a = w.actor;
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d > (look.night ? 6 : 11)) continue;
      if (look.wanted) {
        this.eyed.set(w.person.id, now + 120_000);
        this.respond(w, this.rand() < 0.5 ? 'You there! Halt! You match the notice!' : 'Stop! In the name of the watch!', 'wanted', now);
        this.port.spotted?.('wanted', a.name);
        return;
      }
      if (look.armed && d < 8) {
        this.eyed.set(w.person.id, now + 180_000);
        this.walkUp(w, now);
        this.onSay(a.id, `Put that ${look.armed} away. Not in town.`);
        this.port.spotted?.('armed', a.name);
        this.watchQuiet = now + 60_000;
        return;
      }
      if (look.night && look.stranger && d < 5) {
        this.eyed.set(w.person.id, now + 300_000);
        this.walkUp(w, now);
        this.onSay(a.id, this.rand() < 0.5 ? 'Who goes there? State your business.' : 'Late to be about, stranger. Where are you headed?');
        this.port.spotted?.('night', a.name);
        this.watchQuiet = now + 90_000;
        return;
      }
    }
  }

  /** Step up to the player and stand facing them a while. */
  private walkUp(w: Walker, now: number): void {
    const p = this.session.player;
    const a = w.actor;
    const d = Math.hypot(p.x - a.x, p.y - a.y);
    if (d > 2) {
      const k = (d - 1.6) / d;
      this.session.drive(a, { x: a.x + (p.x - a.x) * k, y: a.y + (p.y - a.y) * k }, this.speed(w));
    }
    w.goal = null;
    w.hold = now + 6000 + d * 700;
  }

  private sync(now: number): void {
    this.watchTick(now);
    this.lootTick();
    const p = this.session.player;
    const near: [number, number] = [p.y + this.origin[0], p.x + this.origin[1]];
    const list = this.port.folk(this.origin, this.size, near, this.cap);
    const want = new Set(list.map((x) => x.id));
    for (const [id, w] of this.walkers) {
      if (want.has(id) || w.fleeing || w.responding || w.gawk || w.fetch) continue;
      // Gone in at a door or off somewhere: those walking to a door finish the walk first.
      if (w.vanish && w.goal && (w.actor.path || w.actor.drive)) continue;
      this.session.removeActor(w.actor.id);
      this.walkers.delete(id);
    }
    if (this.port.alarm?.()) return;
    for (const person of list) {
      const have = this.walkers.get(person.id);
      if (have) {
        if (!have.responding && !have.fleeing && !have.gawk && !have.fetch) this.follow(have, person, now);
        continue;
      }
      // Someone already on the map under this name (a story person the story placed): leave them be.
      if (this.session.actors.some((a) => a.id === person.actorId)) continue;
      const start = this.local(person.leftDoor ?? person.at);
      if (!this.inside(start, 0.5)) continue;
      const spot = this.session.nearestFree(this.session.player, start.x, start.y, 3);
      if (!spot) continue;
      const actor = this.session.addActor({ id: person.actorId, name: person.name, spec: this.makeSpec(person.look, person.heightM), at: [spot.x, spot.y], heightM: person.heightM, pose: 'stand', behavior: 'stand', route: [], wait: 4 });
      this.spawned++;
      const w: Walker = { person, actor, goal: null, vanish: false, idle: this.rand() * 2, loopAt: 0, lastGreet: 0, hold: 0, fleeing: false, responding: false };
      this.walkers.set(person.id, w);
      this.follow(w, person, now, true);
    }
  }

  /** New orders from the schedule: walk to the new spot, or into a door. */
  private follow(w: Walker, person: CrowdPerson, now: number, fresh = false): void {
    const changed = fresh || person.kind !== w.person.kind || Math.hypot(person.to[0] - w.person.to[0], person.to[1] - w.person.to[1]) > 1.5 || person.enter !== w.person.enter;
    // While they keep a spot (talking, catching their breath) new orders wait: they are taken up after.
    if (changed && w.hold > now) return;
    w.person = person;
    if (!changed) return;
    w.actor.pose = 'stand';
    w.loopAt = 0;
    const to = this.local(person.to);
    if ((person.kind === 'chat' || person.kind === 'quarrel') && person.partner) {
      // Friends stand a step apart, facing each other.
      const side = person.id < person.partner ? -0.6 : 0.6;
      this.walkTo(w, { x: to.x + side, y: to.y + side * 0.3 }, false);
      return;
    }
    if (person.loop?.length && !person.enter) {
      // Join the round at its nearest point.
      let best = 0;
      let bd = Infinity;
      person.loop.forEach((t, i) => {
        const l = this.local(t);
        const d = Math.hypot(l.x - w.actor.x, l.y - w.actor.y);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      w.loopAt = best;
      this.walkTo(w, this.local(person.loop[best]!), false);
      return;
    }
    this.walkTo(w, to, person.enter);
  }

  /** Friends talking: a line each, a few seconds apart; near enough, the player hears all of it. */
  private talk(now: number): void {
    const p = this.session.player;
    if (this.talking) {
      const t = this.talking;
      const i = Math.floor((now - t.at) / 2600);
      if (i >= t.lines.length) {
        this.talking = null;
        return;
      }
      const l = t.lines[i]!;
      const key = `${t.at}:${i}`;
      if ((t as { said?: string }).said === key) return;
      (t as { said?: string }).said = key;
      const who = l.who === 0 ? t.a : t.b;
      const other = l.who === 0 ? t.b : t.a;
      this.session.lookAt(who.actor, other.actor);
      const heard = overheard(l.line, Math.hypot(who.actor.x - p.x, who.actor.y - p.y));
      this.onSay(who.actor.id, heard.text);
      if (heard.whole && l.lead) this.port.heard?.(`overheard ${who.person.name} say: "${l.line}"`);
      return;
    }
    if (now < this.nextChat) return;
    this.nextChat = now + 9000 + this.rand() * 9000;
    // The pair talking nearest the player.
    let best: [Walker, Walker] | null = null;
    let bd = 14;
    for (const w of this.walkers.values()) {
      if ((w.person.kind !== 'chat' && w.person.kind !== 'quarrel') || !w.person.partner || w.actor.path) continue;
      const o = this.walkers.get(w.person.partner);
      if (!o || o.actor.path || Math.hypot(o.actor.x - w.actor.x, o.actor.y - w.actor.y) > 3) continue;
      // A quarrel is heard over everything else on the street.
      const d = Math.hypot(w.actor.x - p.x, w.actor.y - p.y) - (w.person.kind === 'quarrel' ? 10 : 0);
      if (d < bd) {
        bd = d;
        best = [w, o];
      }
    }
    if (!best) return;
    const lines = this.port.chat(best[0].person.id, best[1].person.id);
    if (lines.length) this.talking = { a: best[0], b: best[1], lines, at: now };
  }

  /** A word or a nod as the player passes; strangers get looked at. */
  private greet(now: number): void {
    const p = this.session.player;
    for (const w of this.walkers.values()) {
      if (w.fleeing) continue;
      const d = Math.hypot(w.actor.x - p.x, w.actor.y - p.y);
      const fond = w.person.feel === 'warm' || w.person.feel === 'grateful';
      if (d > (fond ? 4.5 : 2.4) || now - w.lastGreet < 90000) continue;
      w.lastGreet = now;
      if (!w.actor.path) this.session.lookAt(w.actor, p);
      if (w.person.feel === 'afraid') {
        // They remember you and want no part of you: a word, then a few quick steps away.
        const k = 4 / Math.max(0.5, d);
        this.walkTo(w, { x: w.actor.x + (w.actor.x - p.x) * k, y: w.actor.y + (w.actor.y - p.y) * k }, false);
        w.idle = 8;
      }
      if (now < this.globalGreet || (!w.person.feel && this.rand() > 0.45)) continue;
      const line = this.port.greet(w.person.id);
      if (!line) continue;
      this.globalGreet = now + 5000;
      this.onSay(w.actor.id, line);
      return;
    }
  }

  /** Everyone off the map (leaving the place). */
  clear(): void {
    for (const w of this.walkers.values()) this.session.removeActor(w.actor.id);
    this.walkers.clear();
  }
}
