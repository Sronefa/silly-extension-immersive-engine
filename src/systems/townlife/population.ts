import { stableRoll } from '../../core/rng';
import type { HouseUse, JobId, LookWords, Resident, Stage, TownPlan } from './schema';

/**
 * Who lives in a settlement, built from its street plan alone: households in the houses, the trades the town needs
 * in the right buildings, children and old folk, friends across the street. Pre-modern and grounded: most people in
 * a village farm, a town has guards, a priest, a smith, a baker and an inn; the work decides the day.
 */

export interface TownSetting {
  worldId: string;
  /** The land around (farmland, forest, coast, hills...). */
  terrain: string;
  /** The local culture's id (living engine customs), for names and looks. */
  culture: string;
  /** House uses already fixed by the story (a story building that is the inn). */
  fixed?: Record<number, HouseUse>;
  /** Whole years since the town's people were first drawn: everyone is that much older, children grow up. */
  years?: number;
}

/* ---------- names ---------- */

interface NameSet {
  f: string[];
  m: string[];
  sur: string[];
  hair: string[];
  tone: [number, number];
}

const NAMES: Record<string, NameSet> = {
  default: {
    f: ['Alda', 'Berta', 'Cassia', 'Edda', 'Elsbeth', 'Gerda', 'Hilde', 'Ida', 'Jessa', 'Liesel', 'Maren', 'Mira', 'Nell', 'Orla', 'Petra', 'Rosa', 'Sabine', 'Tamsin', 'Una', 'Wenna', 'Ysolde', 'Agna', 'Brida', 'Clemence'],
    m: ['Aldo', 'Bren', 'Conrad', 'Dorran', 'Emmet', 'Fen', 'Garrick', 'Hal', 'Ivo', 'Jory', 'Kel', 'Lothar', 'Merrin', 'Niall', 'Osric', 'Piet', 'Ralf', 'Sten', 'Tobin', 'Ulric', 'Wat', 'Anselm', 'Bertil', 'Corin'],
    sur: ['Miller', 'Thatcher', 'Hale', 'Brook', 'Ashdown', 'Fletcher', 'Cooper', 'Marsh', 'Underhill', 'Tanner', 'Wick', 'Holt', 'Fairweather', 'Barley', 'Crane', 'Dunmore', 'Greaves', 'Pike'],
    hair: ['brown', 'dark brown', 'light brown', 'black', 'auburn', 'blonde'],
    tone: [12, 45],
  },
  'river-towns': {
    f: ['Anwe', 'Bryn', 'Celli', 'Delia', 'Ebba', 'Faline', 'Galla', 'Ilse', 'Junna', 'Lira', 'Mabe', 'Nessa', 'Odile', 'Pell', 'Rhea', 'Saska', 'Tilde', 'Vanne'],
    m: ['Aric', 'Bastin', 'Cole', 'Daro', 'Eben', 'Ferris', 'Gil', 'Hob', 'Jasper', 'Lanno', 'Marten', 'Nob', 'Oren', 'Pask', 'Rook', 'Sandor', 'Tam', 'Velt'],
    sur: ['Ferrier', 'Reedman', 'Weir', 'Rowe', 'Banks', 'Lock', 'Wharf', 'Eddy', 'Mills', 'Salt', 'Keel', 'Marlow'],
    hair: ['brown', 'dark brown', 'black', 'auburn', 'light brown'],
    tone: [18, 50],
  },
  'hill-clans': {
    f: ['Aileen', 'Brenna', 'Caitrin', 'Deirdre', 'Eilidh', 'Fionna', 'Grania', 'Isla', 'Morna', 'Niamh', 'Oona', 'Sorcha'],
    m: ['Angus', 'Bran', 'Calum', 'Dougal', 'Eoin', 'Fergus', 'Gordan', 'Lachlan', 'Murdo', 'Ronan', 'Tavish', 'Uisdean'],
    sur: ['MacRan', 'Dunn', 'Carrick', 'Glen', 'Mhor', 'Brae', 'Craig', 'Lorne'],
    hair: ['red', 'auburn', 'copper', 'brown', 'dark brown', 'strawberry blonde'],
    tone: [5, 25],
  },
  'old-faith': {
    f: ['Agathe', 'Benedicta', 'Clare', 'Domna', 'Eulalie', 'Felicia', 'Hesper', 'Livia', 'Marcella', 'Perpetua', 'Serena', 'Theda'],
    m: ['Ambrose', 'Basil', 'Cyprian', 'Damian', 'Felix', 'Gregor', 'Hilary', 'Lucian', 'Martin', 'Paschal', 'Severin', 'Tobias'],
    sur: ['Abbot', 'Chapel', 'Bell', 'Vigil', 'Candle', 'Psalter', 'Friar', 'Cross'],
    hair: ['brown', 'dark brown', 'black', 'light brown', 'grey'],
    tone: [15, 45],
  },
  'free-cities': {
    f: ['Aurelia', 'Bianca', 'Carlotta', 'Donata', 'Elena', 'Fiora', 'Giulia', 'Isotta', 'Lucia', 'Marina', 'Nicola', 'Rosalba'],
    m: ['Alessio', 'Bruno', 'Cosimo', 'Dario', 'Enzo', 'Fabio', 'Guido', 'Lorenzo', 'Matteo', 'Niccolo', 'Paolo', 'Rinaldo'],
    sur: ['Bardi', 'Contarini', 'Doria', 'Falier', 'Grimani', 'Loredan', 'Morosini', 'Venier', 'Spinola', 'Zeno'],
    hair: ['black', 'dark brown', 'brown', 'auburn'],
    tone: [30, 60],
  },
  'marsh-folk': {
    f: ['Aela', 'Briony', 'Cress', 'Dilly', 'Elva', 'Fern', 'Hazel', 'Iris', 'Linnet', 'Moss', 'Nettle', 'Sedge', 'Teal', 'Wren'],
    m: ['Alder', 'Bram', 'Cob', 'Dace', 'Eel', 'Flint', 'Gorse', 'Heron', 'Pike', 'Rush', 'Tench', 'Wade'],
    sur: ['Fenn', 'Mire', 'Rushford', 'Sedgewick', 'Bog', 'Carr', 'Pool', 'Hythe'],
    hair: ['brown', 'light brown', 'dark brown', 'auburn', 'blonde'],
    tone: [20, 45],
  },
  'northern-holds': {
    f: ['Astrid', 'Brynja', 'Dagny', 'Eira', 'Freya', 'Gudrun', 'Helga', 'Ingrid', 'Runa', 'Sigrid', 'Solveig', 'Thora'],
    m: ['Arne', 'Bjorn', 'Eirik', 'Gunnar', 'Halvar', 'Ivar', 'Knut', 'Leif', 'Olaf', 'Ragnar', 'Sven', 'Torvald'],
    sur: ['Stonehold', 'Ironside', 'Frost', 'Hallsson', 'Ulfsdottir', 'Greyfell', 'Ravn', 'Skarde'],
    hair: ['blonde', 'platinum blonde', 'light brown', 'red', 'strawberry blonde', 'white'],
    tone: [0, 18],
  },
};

/* ---------- trades ---------- */

interface JobDef {
  /** How the townsfolk say it: "the smith". */
  title: string;
  /** Worn on top of everyday clothes, and held while working. */
  wears: string[];
  holds: string[];
}

export const JOBS: Record<JobId, JobDef> = {
  farmer: { title: 'farmer', wears: ['hat:tan'], holds: [] },
  farmhand: { title: 'farmhand', wears: [], holds: [] },
  baker: { title: 'baker', wears: ['apron:cream'], holds: ['bread'] },
  smith: { title: 'smith', wears: ['apron:dark brown', 'gloves:dark brown'], holds: [] },
  innkeeper: { title: 'innkeeper', wears: ['apron:cream'], holds: [] },
  server: { title: 'serving hand', wears: ['apron:cream'], holds: ['ale'] },
  shopkeeper: { title: 'shopkeeper', wears: ['belt-pouch'], holds: [] },
  carpenter: { title: 'carpenter', wears: ['apron:tan', 'leather-belt'], holds: [] },
  weaver: { title: 'weaver', wears: ['scarf:blue'], holds: [] },
  cooper: { title: 'cooper', wears: ['apron:brown'], holds: [] },
  guard: { title: 'guard', wears: ['gambeson', 'helmet', 'leather-belt', 'scabbard'], holds: ['spear'] },
  watchman: { title: 'watchman', wears: ['gambeson', 'wool-cloak:dark brown', 'hood:dark brown'], holds: ['staff'] },
  priest: { title: 'priest', wears: ['wool-cloak:cream', 'hood:cream'], holds: ['book'] },
  porter: { title: 'porter', wears: ['backpack'], holds: [] },
  fisher: { title: 'fisher', wears: ['hat:olive'], holds: [] },
  woodcutter: { title: 'woodcutter', wears: ['leather-belt'], holds: ['axe'] },
  herder: { title: 'herder', wears: ['wool-cloak:brown'], holds: ['staff'] },
  laundress: { title: 'laundress', wears: ['apron:white', 'scarf:white'], holds: [] },
  lamplighter: { title: 'lamplighter', wears: ['hat:black'], holds: ['staff'] },
  crier: { title: 'town crier', wears: ['hat:crimson', 'coat:crimson'], holds: [] },
  beggar: { title: 'beggar', wears: ['wool-cloak:grey'], holds: [] },
  stablehand: { title: 'stablehand', wears: [], holds: [] },
  homemaker: { title: 'homemaker', wears: ['apron'], holds: [] },
  apprentice: { title: 'apprentice', wears: [], holds: [] },
  peddler: { title: 'peddler', wears: ['backpack', 'hat:brown', 'wool-cloak:brown'], holds: ['staff'] },
  minstrel: { title: 'minstrel', wears: ['hat:crimson', 'coat:green'], holds: ['lute'] },
  none: { title: 'townsperson', wears: [], holds: [] },
};

/** Who runs each kind of building. */
const OWNER: Partial<Record<HouseUse, JobId>> = { tavern: 'innkeeper', smithy: 'smith', bakery: 'baker', shop: 'shopkeeper', temple: 'priest', stable: 'stablehand', farm: 'farmer', warehouse: 'porter' };
const WORKSHOP_JOBS: JobId[] = ['carpenter', 'weaver', 'cooper'];

const TRAITS = ['early riser', 'night owl', 'drinker', 'devout', 'sociable', 'homebody', 'gossip', 'idle', 'diligent', 'curious', 'grumpy', 'cheerful'];

/** The words a job goes by: "the smith", "a farmhand". */
export function jobTitle(job: JobId): string {
  return JOBS[job].title;
}

/**
 * What each house is for. The map may say (`use`), the story may have fixed some (the inn it told), and the rest
 * follow what a town of this size needs, the busiest trades nearest the square.
 */
export function houseUses(plan: TownPlan, s: TownSetting): HouseUse[] {
  const uses: HouseUse[] = plan.houses.map((h) => (h.use as HouseUse) ?? 'home');
  if (plan.houses.some((h) => h.use)) {
    for (const [n, u] of Object.entries(s.fixed ?? {})) if (uses[Number(n)] !== undefined) uses[Number(n)] = u;
    return uses;
  }
  for (const [n, u] of Object.entries(s.fixed ?? {})) if (uses[Number(n)] !== undefined) uses[Number(n)] = u;
  const n = plan.houses.length;
  if (!n) return uses;
  const want: HouseUse[] = [];
  if (!uses.includes('tavern')) want.push('tavern');
  want.push('temple', 'smithy', 'bakery', 'shop');
  if (plan.big) want.push('shop', 'shop', 'shop', 'workshop', 'workshop', 'workshop', 'workshop', 'stable', 'warehouse', 'warehouse', 'bakery', 'tavern');
  else want.push('workshop', 'stable');
  // Trades take the houses nearest the square, in a shuffled order so no two towns look the same.
  const near = plan.houses.map((h) => h.n).slice(0, Math.max(want.length + 2, Math.ceil(n * (plan.big ? 0.45 : 0.6))));
  const order = near.map((h) => ({ h, r: stableRoll(s.worldId, 'use', plan.id, h) })).sort((a, b) => a.r - b.r);
  let k = 0;
  for (const u of want) {
    while (k < order.length && uses[order[k]!.h] !== 'home') k++;
    if (k >= order.length) break;
    // The inn sits on the square: the nearest free house.
    if (u === 'tavern') {
      const first = plan.houses.find((h) => uses[h.n] === 'home');
      if (first) uses[first.n] = 'tavern';
      continue;
    }
    uses[order[k]!.h] = u;
    k++;
  }
  // Out at the edge of a farming village, a few farmsteads.
  if (!plan.big) {
    const edge = plan.houses.slice(Math.floor(n * 0.7));
    for (const h of edge) if (uses[h.n] === 'home' && stableRoll(s.worldId, 'farm', plan.id, h.n) < 0.35) uses[h.n] = 'farm';
  }
  return uses;
}

/* ---------- people ---------- */

function pickOf<T>(xs: readonly T[], r: number): T {
  return xs[Math.min(xs.length - 1, Math.floor(r * xs.length))]!;
}

function heightFor(sex: 'female' | 'male', age: number, r: number): number {
  const adult = sex === 'male' ? 1.62 + r * 0.2 : 1.52 + r * 0.18;
  if (age >= 18) return Math.round((adult - (age > 60 ? 0.03 : 0)) * 100) / 100;
  // Children grow toward their adult height.
  const k = Math.min(1, 0.45 + age * 0.032);
  return Math.round(adult * k * 100) / 100;
}

/** Everyday clothes by sex and age, colored from a homespun palette. */
function everyday(sex: 'female' | 'male', stage: Stage, r: (k: string) => number): string[] {
  const dull = ['brown', 'grey', 'tan', 'olive', 'cream', 'dark brown', 'rust'];
  const dyed = ['blue', 'green', 'crimson', 'navy', 'teal', 'purple', 'yellow'];
  const c1 = r('c1') < 0.7 ? pickOf(dull, r('c1b')) : pickOf(dyed, r('c1c'));
  const c2 = pickOf(dull, r('c2'));
  const shoes = r('shoes') < 0.55 ? 'leather-boots' : 'shoes';
  if (sex === 'female') {
    const base = r('dress') < 0.6 ? [`chemise`, `dress:${c1}`] : [`linen-shirt:cream`, `skirt:${c1}`, `wool-tunic:${c2}`];
    const extra = stage === 'elder' ? [`scarf:${c2}`] : r('scarf') < 0.25 ? [`scarf:${pickOf(dyed, r('sc'))}`] : [];
    return [...base, ...extra, shoes];
  }
  const base = [`linen-shirt:${r('sh') < 0.5 ? 'cream' : c2}`, `wool-tunic:${c1}`, `breeches:${c2}`];
  const extra = r('belt') < 0.6 ? ['leather-belt'] : [];
  return [...base, ...extra, shoes];
}

function lookFor(set: NameSet, sex: 'female' | 'male', age: number, stage: Stage, job: JobId, r: (k: string) => number): LookWords {
  const grey = age > 52 ? (r('grey') < 0.5 ? 'grey' : 'white') : age > 42 && r('grey2') < 0.35 ? 'grey' : null;
  const hair = grey ?? pickOf(set.hair, r('hair'));
  const hairLength = sex === 'female' ? 35 + Math.floor(r('hl') * 55) : r('bald') < (age > 45 ? 0.3 : 0.05) ? 0 : 6 + Math.floor(r('hl') * 25);
  const styles = sex === 'female' ? ['braid', 'bun', 'loose', 'braid', 'ponytail'] : ['loose', 'short', 'loose'];
  const def = JOBS[job];
  return {
    sex,
    tone: Math.round(set.tone[0] + r('tone') * (set.tone[1] - set.tone[0])),
    hair,
    hairLength,
    hairStyle: pickOf(styles, r('style')),
    eyes: pickOf(['brown', 'brown', 'hazel', 'blue', 'grey', 'green'], r('eyes')),
    muscle: Math.round(job === 'smith' || job === 'woodcutter' || job === 'porter' || job === 'guard' ? 65 + r('mus') * 25 : stage === 'child' ? 30 : 35 + r('mus') * 30),
    fat: Math.round(job === 'innkeeper' || job === 'baker' ? 50 + r('fat') * 30 : job === 'beggar' ? 15 : 25 + r('fat') * 35),
    wears: [...everyday(sex, stage, r), ...def.wears],
    holds: [...def.holds],
    mood: pickOf(['calm', 'neutral', 'happy', 'tired', 'calm', 'neutral'], r('mood')),
  };
}

/**
 * Everyone living in a settlement, the same every time for the same world. A village of 20 houses has about 70
 * people; a walled town of 60 houses about 250.
 */
export function populate(plan: TownPlan, s: TownSetting): Resident[] {
  const uses = houseUses(plan, s);
  const set = NAMES[s.culture] ?? NAMES.default!;
  const out: Resident[] = [];
  const roll = (...k: (string | number)[]) => stableRoll(s.worldId, 'pop', plan.id, ...k);
  const years = Math.max(0, Math.floor(s.years ?? 0));
  const coast = /coast/.test(s.terrain);
  const forest = /forest|jungle/.test(s.terrain);
  const hills = /hills|mountain/.test(s.terrain);
  // Village trades for the households that do not run a building.
  const pool: [JobId, number][] = plan.big
    ? [['porter', 3], ['carpenter', 1], ['weaver', 1], ['laundress', 1], ['farmhand', 1], ['shopkeeper', 1], ['cooper', 1], ['farmer', 1]]
    : [['farmer', 6], ['farmhand', 3], ['herder', hills ? 3 : 1], ['woodcutter', forest ? 3 : 1], ['fisher', coast ? 4 : 0], ['laundress', 1], ['porter', 1], ['weaver', 1]];
  const poolSum = pool.reduce((a, [, w]) => a + w, 0);
  const fromPool = (r: number): JobId => {
    let x = r * poolSum;
    for (const [j, w] of pool) if ((x -= w) < 0) return j;
    return 'farmer';
  };
  // Town offices: guards in a town, a night watchman in a village, the lamplighter and the crier.
  const offices: JobId[] = plan.big ? ['guard', 'guard', 'guard', 'guard', 'guard', 'guard', 'lamplighter', 'crier', 'beggar', 'beggar', 'watchman'] : ['watchman'];
  let k = 0;
  let household = 0;
  for (const h of plan.houses) {
    const use = uses[h.n]!;
    // Nobody lives in a warehouse or a stable; the priest lives at the temple alone.
    if (use === 'warehouse' || use === 'stable') continue;
    household++;
    const hr = (...x: (string | number)[]) => roll('h', h.n, ...x);
    const surname = pickOf(set.sur, hr('sur'));
    const add = (sex: 'female' | 'male', born: number, job: JobId, workHouse: number | null): Resident | null => {
      const id = `${plan.id}#${k++}`;
      const r = (key: string) => stableRoll(s.worldId, 'res', id, key);
      // Ages run on with the calendar; an old parent who keeps no trade does not live for ever.
      const age = born + years;
      if (job === 'none' && age >= 16 && age > 76 + r('span') * 16) return null;
      const stage: Stage = age < 16 ? 'child' : age >= 58 ? 'elder' : 'adult';
      const traits = TRAITS.filter((t, i) => r(`t${i}`) < (t === 'drinker' ? 0.18 : t === 'devout' ? 0.25 : 0.12)).slice(0, 3);
      const res: Resident = {
        id,
        town: plan.id,
        household,
        name: pickOf(sex === 'female' ? set.f : set.m, r('name')),
        surname,
        sex,
        age,
        stage,
        job,
        home: h.n,
        workHouse,
        traits,
        friend: null,
        look: lookFor(set, sex, age, stage, job, r),
        heightM: heightFor(sex, age, r('height')),
        npcId: null,
      };
      out.push(res);
      return res;
    };
    if (use === 'temple') {
      add(hr('psex') < 0.6 ? 'male' : 'female', 35 + Math.floor(hr('page') * 30), 'priest', h.n);
      continue;
    }
    const owner = OWNER[use] ?? (use === 'workshop' ? pickOf(WORKSHOP_JOBS, hr('ws')) : null);
    // A household: one or two adults, children, sometimes an old parent.
    const size = hr('size');
    const couple = size > 0.18;
    const headAge = 22 + Math.floor(hr('age') * 34);
    const headSex: 'female' | 'male' = hr('hsex') < (owner === 'smith' || owner === 'guard' ? 0.1 : 0.45) ? 'female' : 'male';
    // A town office goes to a household that runs no building (so none is lost to the smithy or a farm).
    const office = !owner && use !== 'farm' && k > 0 && offices.length && hr('office') < (plan.big ? 0.35 : 0.2) ? offices.shift()! : null;
    const headJob: JobId = owner ?? office ?? (use === 'farm' ? 'farmer' : fromPool(hr('job')));
    add(headSex, headAge, headJob, owner ? h.n : null);
    if (couple) {
      const sex2: 'female' | 'male' = headSex === 'male' ? 'female' : 'male';
      const age2 = Math.max(18, headAge + Math.floor((hr('age2') - 0.5) * 10));
      // Partners often share the trade (the innkeeper's wife serves; the baker's husband bakes); else they keep house.
      const job2: JobId = use === 'tavern' ? 'server' : use === 'bakery' || use === 'shop' ? (hr('share') < 0.6 ? headJob : 'homemaker') : use === 'farm' || headJob === 'farmer' ? 'farmer' : hr('j2') < 0.55 ? 'homemaker' : fromPool(hr('j2b'));
      add(sex2, age2, job2, job2 === headJob && owner ? h.n : job2 === 'server' ? h.n : null);
    }
    const kids = headAge < 24 ? Math.floor(hr('kids') * 2) : Math.floor(hr('kids') * (couple ? 5 : 2));
    for (let i = 0; i < kids; i++) {
      const age = Math.max(1, Math.min(headAge - 17, Math.floor(hr('kage', i) * Math.min(19, headAge - 17))));
      const sex: 'female' | 'male' = hr('ksex', i) < 0.5 ? 'female' : 'male';
      // From thirteen, children learn the family trade (and grow into it as the years pass).
      const job: JobId = age + years >= 13 ? (owner ? 'apprentice' : headJob === 'farmer' ? 'farmhand' : hr('kj', i) < 0.5 ? 'apprentice' : 'farmhand') : 'none';
      add(sex, age, job, job === 'apprentice' && owner ? h.n : null);
    }
    if (headAge > 38 && hr('elder') < 0.25) add(hr('esex') < 0.6 ? 'female' : 'male', 60 + Math.floor(hr('eage') * 18), 'none', null);
  }
  // Any office not filled by a household goes to a lodger in the last homes.
  const homes = plan.houses.filter((h) => uses[h.n] === 'home');
  for (const job of offices) {
    if (!homes.length) break;
    const h = homes[Math.floor(roll('lodge', k) * homes.length)]!;
    const id = `${plan.id}#${k++}`;
    const r = (key: string) => stableRoll(s.worldId, 'res', id, key);
    const sex: 'female' | 'male' = job === 'guard' || job === 'watchman' ? (r('sex') < 0.15 ? 'female' : 'male') : r('sex') < 0.4 ? 'female' : 'male';
    const age = (job === 'beggar' ? 30 + Math.floor(r('age') * 40) : 20 + Math.floor(r('age') * 30)) + years;
    const stage: Stage = age >= 58 ? 'elder' : 'adult';
    out.push({ id, town: plan.id, household: ++household, name: pickOf(sex === 'female' ? set.f : set.m, r('name')), surname: pickOf(set.sur, r('sur')), sex, age, stage, job, home: h.n, workHouse: null, traits: [], friend: null, look: lookFor(set, sex, age, stage, job, r), heightM: heightFor(sex, age, r('height')), npcId: null });
  }
  pairFriends(out, s.worldId, plan.id);
  return out;
}

/** Friends meet for a talk: adults with adults, children with children, never the same household. */
function pairFriends(people: Resident[], worldId: string, townId: string): void {
  for (const stage of ['adult', 'child', 'elder'] as const) {
    const pool = people.filter((p) => p.stage === stage).map((p) => ({ p, r: stableRoll(worldId, 'friend', townId, p.id) })).sort((a, b) => a.r - b.r).map((x) => x.p);
    for (let i = 0; i + 1 < pool.length; i += 2) {
      const a = pool[i]!;
      let j = i + 1;
      while (j < pool.length && pool[j]!.household === a.household) j++;
      if (j >= pool.length) continue;
      const b = pool[j]!;
      [pool[i + 1], pool[j]] = [pool[j]!, pool[i + 1]!];
      a.friend = b.id;
      b.friend = a.id;
    }
  }
}

/** How townsfolk refer to someone they do not know by name: "the smith", "an old woman", "a girl". */
export function knownAsOf(r: Pick<Resident, 'job' | 'stage' | 'sex' | 'age'>): string {
  if (r.stage === 'child') return r.age < 6 ? 'a small child' : r.sex === 'female' ? 'a girl' : 'a boy';
  if (r.job === 'none' || r.job === 'homemaker') return r.stage === 'elder' ? (r.sex === 'female' ? 'an old woman' : 'an old man') : r.sex === 'female' ? 'a woman' : 'a man';
  const t = JOBS[r.job].title;
  const unique: JobId[] = ['smith', 'innkeeper', 'priest', 'baker', 'lamplighter', 'crier', 'watchman'];
  return unique.includes(r.job) ? `the ${t}` : /^[aeiou]/.test(t) ? `an ${t}` : `a ${t}`;
}

/** A line for the tracker and the story about who this is. */
export function describe(r: Resident, plan: TownPlan, uses: HouseUse[]): string {
  const who = r.stage === 'child' ? `${r.sex === 'female' ? 'a girl' : 'a boy'} of about ${r.age}` : `${r.sex === 'female' ? 'a woman' : 'a man'} of about ${Math.round(r.age / 5) * 5}`;
  const work = r.workHouse !== null && uses[r.workHouse] && uses[r.workHouse] !== 'home' ? ` at the ${uses[r.workHouse]}` : '';
  const job = r.job === 'none' ? '' : `, ${JOBS[r.job].title}${work}`;
  return `${r.name} ${r.surname} of ${plan.name}, ${who}${job}. ${r.traits.length ? `Known as ${r.traits.join(', ')}.` : ''}`.trim();
}

/**
 * A visitor passing through a town (a peddler, a minstrel): a stranger with a name and a look, the same for the
 * same key. They lodge at `lodging` (the inn) for the night.
 */
export function visitorOf(plan: TownPlan, s: TownSetting, key: string, job: 'peddler' | 'minstrel', lodging: number): Resident {
  const set = NAMES[s.culture] ?? NAMES.default!;
  const id = `${plan.id}#visit-${key}`;
  const r = (k: string) => stableRoll(s.worldId, 'visit', id, k);
  const sex: 'female' | 'male' = r('sex') < (job === 'minstrel' ? 0.4 : 0.25) ? 'female' : 'male';
  const age = 20 + Math.floor(r('age') * 35);
  return {
    id,
    town: plan.id,
    household: -1,
    name: pickOf(sex === 'female' ? set.f : set.m, r('name')),
    surname: pickOf(set.sur, r('sur')),
    sex,
    age,
    stage: 'adult',
    job,
    home: lodging,
    workHouse: null,
    traits: job === 'minstrel' ? ['sociable', 'drinker'] : ['sociable'],
    friend: null,
    look: lookFor(set, sex, age, 'adult', job, r),
    heightM: heightFor(sex, age, r('height')),
    npcId: null,
  };
}
