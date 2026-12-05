import type { Activity, DayContext, Resident } from './schema';

/**
 * What townsfolk say without an AI call: greetings by the hour and the weather, words that go with their work,
 * reactions to how the stranger looks, and the small talk two of them have that the player can overhear. Story
 * people still use their AI-written bark banks; these are for everyone else, so a street of fifty costs nothing.
 */

export interface TalkFacts {
  /** The town's name. */
  town: string;
  /** The player is new here (strangers stand out). */
  stranger: boolean;
  /** Words for how the player looks now ("soaked to the skin", "armed with a sword", "bloody"). */
  look: string[];
  /** What is short or cheap at the market, what is news (the crier's lines, notices). */
  short: string[];
  cheap: string[];
  news: string[];
  /** Names of other townsfolk and story people here, for gossip. */
  names: string[];
  /** The local way of greeting (the culture's customs), shown as a gesture to a stranger. */
  custom?: string;
  /** How known the player is in this town (0..100) and how well liked (-100..100), and what is said of them. */
  fame?: number;
  standing?: number;
  said?: string[];
  /** A wanted notice for the player is up here and has reached this town. */
  wanted?: boolean;
  /** This person has met the player before (a story person now). */
  met?: boolean;
  /** How this person feels about the player, from their bond and what they remember of them. */
  feel?: 'warm' | 'cold' | 'afraid' | 'grateful' | 'angry' | null;
}

/** A chance source in [0, 1). */
type Pick = () => number;

function one<T>(xs: readonly T[], p: Pick): T {
  return xs[Math.min(xs.length - 1, Math.floor(p() * xs.length))]!;
}

function timeGreeting(c: DayContext): string[] {
  const h = c.hour;
  if (h < 5 || h >= 22) return ['Late to be about.', 'Mind how you go in the dark.', 'Night.'];
  if (h < 11) return ['Morning.', 'Good morning.', 'Morning to you.', 'Early start?'];
  if (h < 17) return ['Good day.', 'Afternoon.', 'Day to you.'];
  return ['Evening.', 'Good evening.', 'Evening to you.'];
}

function weatherLine(c: DayContext): string[] {
  if (c.snow >= 0.35) return ['Mind the ice.', 'Snow again. My poor feet.', 'Cold enough to freeze your breath.'];
  if (c.rain >= 0.65) return ['Filthy weather!', 'Get yourself under a roof.', 'It’s coming down in buckets.'];
  if (c.rain >= 0.2) return ['Wet one today.', 'This rain won’t let up.', 'Damp to the bone, I am.'];
  if (c.cold) return ['Bitter out.', 'Cold as a grave today.'];
  if (c.season === 'summer' && c.hour >= 11 && c.hour < 17) return ['Hot one.', 'Good weather for the hay.'];
  return [];
}

const WORK_LINES: Partial<Record<Activity['kind'], string[]>> = {
  funeral: ['A sad day, stranger.', 'We’re burying one of our own.', '*nods quietly*'],
  wedding: ['A happy day! Join us!', 'Wish them well, stranger!'],
  perform: ['A coin for a song, friend?', '♪ ♫'],
  shelter: ['Wait it out under here, if you like.', 'Wet enough for you?'],
  stall: ['Fresh today! Come and see.', 'Best prices in town, I swear it.', 'You look like you need something. Come, look.'],
  field: ['Back’s killing me.', 'Rows won’t hoe themselves.', 'Rain or shine, the field wants doing.'],
  patrol: ['Move along.', 'Keep out of trouble.', 'Watching you, stranger.', 'All quiet.'],
  guard: ['State your business.', 'No trouble in this town.', 'Keep moving.'],
  beg: ['Spare a coin, kind soul?', 'Bless you, bless you... a copper?', 'Haven’t eaten in two days.'],
  water: ['Rope’s fraying on this bucket.', 'Heavy work, water.', 'Well’s low this year.'],
  play: ['You can’t catch me!', 'Who are you?', 'Tag! You’re it!', 'Mama says not to talk to strangers.'],
  market: ['Prices these days...', 'Have you seen the bread? Gone already.', 'Looking for anything in particular?'],
  lamps: ['Lamps lit, all’s well.', 'Mind the ladder.'],
  sit: ['Not from around here, are you?', 'In my day the roads were safer.', 'Sit a while, if you like.'],
  chat: [],
  festival: ['Isn’t it grand?', 'Have you tried the honey cakes?', 'Dance with me!'],
};

/** A greeting from someone who met the player before, by how they feel about them. */
const FEEL: Record<NonNullable<TalkFacts['feel']>, string[]> = {
  warm: ['There you are! Good to see you again.', 'Ah, my friend! Well met.', '*waves* Come by later, will you?'],
  grateful: ['I haven’t forgotten what you did for me.', 'Bless you, truly. I still owe you.', 'You’re always welcome under my roof.'],
  cold: ['Hm. You.', '*nods stiffly*', 'Keep to your business and I’ll keep to mine.'],
  afraid: ['*flinches* Please, I don’t want any trouble.', '*hurries past without meeting your eyes*', 'G-good day...'],
  angry: ['You’ve a nerve, showing your face here.', 'I remember you. Walk on.', '*glares and says nothing*'],
};

/** A word or two to the player as they pass. Null when they say nothing (most people, most of the time). */
export function greetLine(r: Resident, a: Activity, c: DayContext, f: TalkFacts, p: Pick): string | null {
  const child = r.stage === 'child';
  // Strange looks come first: people stare at blood, steel and bare skin.
  const look = f.look[0];
  if (look) {
    if (/bloody/.test(look)) return one(child ? ['Mama! That one’s bleeding!', 'Is that blood?'] : ['Gods, you’re bleeding!', 'Is that blood on you?', 'Who did that to you?'], p);
    if (/armed with (.+)/.test(look)) {
      const w = look.replace(/^armed with /, '');
      return one(a.kind === 'patrol' || a.kind === 'guard' ? [`Keep that ${w} sheathed in town.`, `Easy with the ${w}.`] : child ? [`Is that a real ${w}?`, 'Are you a soldier?'] : [`Put that ${w} away, friend.`, 'No need for steel here.'], p);
    }
    if (/barely dressed/.test(look)) return one(child ? ['Hee hee!', 'Where are your clothes?'] : ['Have you no shame?', 'Cover yourself!', 'Lost your clothes, did you?'], p);
    if (/soaked|wet/.test(look)) return one(['You look half drowned.', 'Get dry before you catch your death.', 'Caught in it, were you?'], p);
    if (/tiny/.test(look)) return one(['Oh! Didn’t see you down there.', 'Mind you don’t get stepped on, little one.'], p);
    if (/giant/.test(look)) return one(['Gods above...', 'Mind the roofs!'], p);
  }
  // A sickness going round: a cough, and people keep their distance.
  if (c.sick && c.sick.share >= 0.05 && p() < 0.3) return one(child ? ['*sniffles*', 'Mama says don’t come close.'] : ['*coughs into a sleeve*', `Keep your distance, ${c.sick.name} is going round.`, 'Not too close, friend. Half the street’s abed.', '*a hacking cough*'], p);
  // Known faces: a wanted poster, a bad name or a good one, someone met before.
  if (f.wanted && !child && p() < 0.6) return one(a.kind === 'patrol' || a.kind === 'guard' ? ['You there! Your face is on the board.', 'Halt. You match a description.'] : ['That’s the one from the notice...', 'Gods, it’s them. From the poster.', '*looks away quickly*'], p);
  const fame = f.fame ?? 0;
  const standing = f.standing ?? 0;
  if (fame >= 25 && standing <= -40 && !child) return one(['*spits on the ground*', 'Keep walking.', 'We know what you did.', 'Not welcome here.'], p);
  if (fame >= 25 && standing >= 40) return one(child ? ['It’s you! Mama talks about you!', 'Are you a hero?'] : ['Good to see you again, friend!', 'Bless you.', 'There’s the one everyone’s talking about!'], p);
  if (f.met && f.feel && p() < 0.75) return one(FEEL[f.feel], p);
  if (f.met && !child && p() < 0.5) return one(['You again! Good day.', 'Back, are you?', 'Ah, it’s you.'], p);
  const bank: string[] = [];
  if (a.kind === 'stall' && f.short.length && p() < 0.5) return one([`Not much today. ${cap(f.short[0]!)}’s scarce, and dear.`, `This is all I have. No ${f.short[0]} to be had.`], p);
  if (a.kind === 'stall' && f.cheap.length) bank.push(`${cap(f.cheap[0]!)} is cheap today, come and see!`);
  if (a.kind === 'cry' && f.news.length) return `Hear ye, hear ye! ${f.news[Math.floor(p() * f.news.length)]}`;
  // Mourners keep it short and quiet.
  if (a.kind === 'funeral') return one(WORK_LINES.funeral!, p);
  bank.push(...(WORK_LINES[a.kind] ?? []));
  if (!child) bank.push(...timeGreeting(c), ...weatherLine(c));
  if (f.stranger && !child) {
    // The local greeting, as people here give it to someone new.
    if (f.custom && p() < 0.35) return `*${f.custom}*`;
    bank.push('New in town?', `Welcome to ${f.town}.`, 'Haven’t seen you before.');
  }
  if (!bank.length) return null;
  return one(bank, p);
}

export interface ChatLine {
  /** Who speaks: 0 = the first of the pair, 1 = the second. */
  who: 0 | 1;
  line: string;
  /** Worth remembering: it says something about the town (a lead for the story). */
  lead: boolean;
}

/** A short exchange between two townsfolk, from what the town knows today. */
export function smallTalk(a: Resident, b: Resident, c: DayContext, f: TalkFacts, p: Pick): ChatLine[] {
  const topics: ChatLine[][] = [];
  const w = weatherLine(c);
  if (w.length) topics.push([{ who: 0, line: one(w, p), lead: false }, { who: 1, line: one(['Aye.', 'Don’t I know it.', 'Tell me about it.'], p), lead: false }]);
  if (f.short.length) topics.push([{ who: 0, line: `No ${f.short[0]} to be had anywhere, and what there is costs a fortune.`, lead: true }, { who: 1, line: 'Someone’s getting rich off it, mark my words.', lead: false }]);
  if (f.cheap.length) topics.push([{ who: 0, line: `${cap(f.cheap[0]!)}’s cheap as dirt this week.`, lead: true }, { who: 1, line: 'Good harvest, they say.', lead: false }]);
  if (f.news.length) topics.push([{ who: 0, line: `Did you hear? ${f.news[Math.floor(p() * f.news.length)]}`, lead: true }, { who: 1, line: one(['I heard.', 'Never!', 'Hm. Times are changing.'], p), lead: false }]);
  const other = f.names.filter((n) => n !== a.name && n !== b.name);
  if (other.length) {
    const n = other[Math.floor(p() * other.length)]!;
    topics.push([
      { who: 0, line: one([`${n} was at the inn till all hours again.`, `Have you seen ${n} lately? Looks poorly.`, `${n} owes me two coppers still.`, `They say ${n} is courting.`], p), lead: true },
      { who: 1, line: one(['You don’t say.', 'That one, honestly.', 'Keep your voice down.'], p), lead: false },
    ]);
  }
  if (f.said?.length && (f.fame ?? 0) >= 15) {
    const it = f.said[f.said.length - 1 - Math.floor(p() * Math.min(3, f.said.length))]!;
    topics.push([
      { who: 0, line: `They say ${it.replace(/^they say /i, '').replace(/\.$/, '')}.`, lead: false },
      { who: 1, line: one((f.standing ?? 0) < -20 ? ['Bad business.', 'I’d lock my door.', 'Shameful.'] : ['Good for them.', 'Is that so?', 'I heard different.'], p), lead: false },
    ]);
  }
  if (f.wanted) topics.push([{ who: 0, line: 'Seen the new notice on the board? A bounty and all.', lead: true }, { who: 1, line: 'I’d keep my eyes open, if I were you.', lead: false }]);
  if (f.stranger) topics.push([{ who: 0, line: 'Who’s that, then?', lead: false }, { who: 1, line: one(['Never seen them before.', 'Traveller, by the look.', 'Trouble, maybe.'], p), lead: false }]);
  if (c.marketDay) topics.push([{ who: 0, line: 'Busy market today.', lead: false }, { who: 1, line: 'Too busy. I lost my purse last time.', lead: false }]);
  if (a.stage === 'child') topics.push([{ who: 0, line: 'Bet you can’t climb the wall by the well.', lead: false }, { who: 1, line: 'Bet I can!', lead: false }]);
  topics.push([{ who: 0, line: one(['How’s the family?', 'Back hurting again?', 'Long day.'], p), lead: false }, { who: 1, line: one(['Can’t complain.', 'Same as ever.', 'Don’t ask.'], p), lead: false }]);
  return topics[Math.floor(p() * topics.length)]!;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Two neighbours at it over the fence line: loud enough for the street to hear, and worth repeating. */
export function quarrelTalk(p: Pick): ChatLine[] {
  const opener = one(['That fence is a foot onto my land and you know it!', 'Your goats were in my cabbages again!', 'You moved the boundary stone, you thief!'], p);
  return [
    { who: 0, line: opener, lead: true },
    { who: 1, line: one(['Liar! My father set that fence!', 'Keep your voice down, the whole street can hear!', 'Prove it, then!'], p), lead: false },
    { who: 0, line: one(['I’ll have the reeve on you!', 'Say that again, I dare you!', 'We’ll see what the council says!'], p), lead: false },
    { who: 1, line: one(['Go on, then! *slams the gate*', 'Bah! *storms off*', '*spits* Get off my step!'], p), lead: false },
  ];
}
