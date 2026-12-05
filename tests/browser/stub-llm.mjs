// A tiny OpenAI-compatible model for browser tests: SillyTavern talks to it as a "Custom" chat completion
// source. Story replies are scripted per player turn ("turn N"), and the extension's hidden extraction and
// fix calls get the JSON delta scripted for the reply they read (marked ⟦d:key⟧ in the reply text).
// Run: node tests/browser/stub-llm.mjs   (port 5005, or STUB_PORT)
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const port = Number(process.env.STUB_PORT ?? 5005);
const PLACES = ['Gate', 'Market', 'Temple', 'Harbor', 'Inn'];
const PEOPLE = ['Bram', 'Mara', 'Iven', 'Sola', 'Tamsin', 'Oro'];

const place = (name, within = 'Saltmere') => ({ name, kind: 'building', within, nameKnown: true, knownAs: '', description: '' });
const person = (name, nameKnown = true, knownAs = '') => ({ name, knownAs, nameKnown, description: `${name} looks busy`, secret: name === 'Mara' ? 'works for the smugglers' : '' });

/** Turn N of the scripted story: where the player is and who is there afterwards. */
export function turn(n) {
  const where = PLACES[Math.floor(n / 7) % PLACES.length];
  const present = PEOPLE.filter((_, j) => (n + j) % 3 === 0).slice(0, 1 + (n % 3));
  return { where, present, minutes: 1 + ((n * 7) % 13) };
}

const road = { name: 'Old North Road', kind: 'outdoors', within: 'the Greywood', nameKnown: true, knownAs: '', description: 'A rutted road under old trees.' };
const DAY = [
  { activity: 'travel', minutes: 360, location: road, drank: { what: 'water from the waterskin', amount: 'cup' }, temperature: 'cool', shelter: 'open', playerActivity: 'walking north' },
  { activity: 'meal', minutes: 30, ate: { what: 'bread', portion: 'meal' }, drank: { what: 'waterskin', amount: 'mug' } },
  { activity: 'travel', minutes: 300, drank: { what: 'water', amount: 'mug' } },
  { activity: 'rest', minutes: 210, ate: { what: 'cheese', portion: 'meal' }, drank: { what: 'stream water', amount: 'plenty' }, shelter: 'shelter' },
  { activity: 'sleep', minutes: 480, shelter: 'shelter', temperature: 'cool' },
  { activity: 'wash', minutes: 60, washed: true, drank: { what: 'stream water', amount: 'plenty' }, ate: { what: 'berries', portion: 'snack' } },
];

/** Phase 2 journey: 3 days on the road (6 turns a day, 24 hours each), a fight on day 1, cuffs at the end. */
export const JOURNEY_TURNS = 3 * DAY.length + 2;
export function journey(n) {
  if (n === 2) return { activity: 'fight', minutes: 5, wounds: [{ type: 'cut', part: 'left forearm', severity: 'moderate', cause: 'a bandit knife' }], tension: 'deadly', mood: 'violent' };
  if (n === JOURNEY_TURNS - 1) return { activity: 'action', minutes: 2, restraints: [{ kind: 'wrists-behind', on: true, item: 'iron cuffs', locked: true }], tension: 'dangerous' };
  const i = n > 2 ? n - 1 : n;
  return { ...DAY[i % DAY.length], tension: 'calm' };
}
/** Game minutes a journey turn takes. */
export function journeyMinutes(n) {
  return journey(n).minutes;
}

// Phase 3: day 1 at an inn with Mira (she sees a ring, not the dagger hidden while she was away, and is
// promised news of her brother), nine days on the road, back on day 10.
const inn = { name: 'The Rusty Anchor', kind: 'tavern', within: 'Saltmere', nameKnown: true, knownAs: '', description: 'A smoky harbor tavern.' };
const mira = { name: 'Mira', knownAs: '', nameKnown: true, description: 'a red-haired barmaid', secret: 'reports strangers to the harbor watch' };
const PEOPLE_INTRO = [
  {
    reply: '[Mira|friendly] "A room? A silver piece a night." Mira takes your silver ring instead and hands you a key.',
    delta: {
      activity: 'talk', minutes: 5, location: inn, present: [mira], tension: 'calm',
      people: [{ name: 'Mira', emotion: 'friendly', traits: ['sharp'], memories: [{ text: 'Ari paid for a room with a silver ring', about: 'player', importance: 6, emotion: 'curious' }], feelings: [{ toward: 'player', trust: 1, affection: 1, why: 'paid well' }] }],
    },
  },
  {
    reply: 'Mira goes to the kitchen. Alone, you slide your dagger under the mattress.',
    delta: { activity: 'action', minutes: 3, present: [], people: [{ name: 'Mira', memories: [{ text: 'Ari hid a dagger under the mattress', about: 'player', importance: 7 }] }] },
  },
  {
    reply: 'Mira comes back and you tell her you will look for her brother.\n[Mira|hopeful] "You would do that for me?" *She grips your hand.*',
    delta: {
      activity: 'talk', minutes: 10, present: [mira],
      people: [{ name: 'Mira', emotion: 'hopeful', matters: true, memories: [{ text: 'Ari promised to bring news of her brother from the north', about: 'player', importance: 8, core: true }] }],
      pledges: [{ kind: 'promise', from: 'player', to: 'Mira', text: 'bring news of her brother from the north', dueInDays: 14 }],
    },
  },
];
/** Road turns in the Phase 3 script (9 days of 6 turns). */
export const PEOPLE_ROAD = 9 * DAY.length;
export const PEOPLE_TURNS = PEOPLE_INTRO.length + PEOPLE_ROAD + 1;
function peopleTurn(n) {
  if (n < PEOPLE_INTRO.length) return PEOPLE_INTRO[n];
  const r = n - PEOPLE_INTRO.length;
  if (r < PEOPLE_ROAD) return { reply: `Day ${Math.floor(r / DAY.length) + 1} on the road north.`, delta: { ...DAY[r % DAY.length], ...(r === 0 ? { present: [], location: road } : {}) } };
  // Back on day 10. The line is untagged on purpose: the extraction names the speaker for the chat view.
  return {
    reply: 'Mira drops a tankard when she sees you. "You came back," she whispers.',
    delta: { activity: 'travel', minutes: 120, location: inn, present: [mira], people: [{ name: 'Mira', emotion: 'stunned' }], speakers: [{ name: 'Mira', emotion: 'stunned', opening: 'You came back' }] },
  };
}

// Phase 5: the market. Tam sells a lantern; the player haggles, then climbs a wall. The decider tags each line.
const market = { name: 'Harbor Market', kind: 'market', within: 'Saltmere', nameKnown: true, knownAs: '', description: 'Stalls along the quay.' };
const tam = { name: 'Tam', knownAs: '', nameKnown: true, description: 'a stout lantern seller', secret: '' };
const MARKET = [
  { reply: 'Tam polishes a brass lantern at his stall.', delta: { activity: 'talk', minutes: 5, location: market, present: [tam], tension: 'calm' }, decision: { kind: 'none' } },
  {
    reply: '[Tam|proud] "Twenty silver, and worth every coin."',
    delta: { activity: 'talk', minutes: 2, present: [tam] },
    decision: {
      kind: 'social', what: 'haggle for the lantern',
      social: { npc: 'Tam', game: 'haggle', goal: 'a cheaper lantern', approach: 'reason', fit: 0.3, wording: 0.2, offer: null, asked: 20, item: 'brass lantern', currency: 'silver' },
      profile: { wants: ['steady customers'], fears: ['the guild fee'], values: ['honest dealing'], soft: [{ text: 'his daughter', approach: 'flattery' }], walls: [], greed: 0.5, courage: 0.5, compassion: 0.6, wariness: 0.4, patience: 6 },
    },
  },
  { reply: 'Tam scratches his beard and thinks it over.', delta: { activity: 'talk', minutes: 2, present: [tam] }, decision: { kind: 'social', what: 'offer 14', social: { npc: 'Tam', game: 'haggle', approach: 'reason', fit: 0.5, wording: 0.5, offer: 14 } } },
  { reply: 'You go at the warehouse wall.', delta: { activity: 'action', minutes: 3, present: [] }, decision: { kind: 'check', what: 'climb the warehouse wall', skill: 'climbing', attribute: 'strength', difficulty: 'hard', modifiers: [{ why: 'wet stones', value: -0.5 }], hands: true } },
];
export const MARKET_TURNS = MARKET.length;

// Phase 6: the road to Velmar. The innkeeper tells the way, the player sets off and walks on in engine beats.
const crookedMug = { name: 'The Crooked Mug', kind: 'inn', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A low inn by the east road.' };
const ROAD = [
  { reply: 'Rain drums on the shutters of the Crooked Mug.', delta: { activity: 'talk', minutes: 5, location: crookedMug, tension: 'calm' } },
  { reply: '"Velmar? A day east along the road, past the old bridge," the innkeeper says.', delta: { activity: 'talk', minutes: 3, geography: [{ place: 'Velmar', from: null, direction: 'e', km: 30, by: 'road', walled: true, howKnown: 'told', teller: 'the innkeeper' }] } },
  { reply: 'You shoulder your pack and step out onto the road east.', delta: { activity: 'walk', minutes: 5, travel: { setOff: 'Velmar' } } },
];
const ROAD_WALK = { reply: 'The road winds east through wet fields.', delta: { activity: 'walk', minutes: 300 } };
const roadTurn = (n) => ROAD[n] ?? ROAD_WALK;

// Phase 7: money, a loan and a theft at Harrowford market.
const hfMarket = { name: 'Harrowford market', kind: 'market', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'Stalls under striped awnings.' };
const hesk = { name: 'Hesk', knownAs: '', nameKnown: true, description: 'a stout provisioner behind a stall of sacks', secret: '' };
const SOCIETY = [
  { reply: 'The caravan master counts your pay into your palm. Hesk waves you over to the stall.', delta: { activity: 'trade', minutes: 5, location: hfMarket, present: [hesk], tension: 'calm', traders: [{ who: 'Hesk', trade: 'provisioner' }], payments: [{ kind: 'wage', dir: 'received', amount: 30, coin: null, other: 'the caravan master', for: 'a week of guard work' }] } },
  { reply: '"Four, and a tenth more when you pay me back," Hesk says.', delta: { activity: 'talk', minutes: 5, present: [hesk], loan: { dir: 'borrowed', other: 'Hesk', amount: 4, coin: null, ratePerMonth: 0.1, dueDays: 10, collateral: '' } } },
  { reply: 'Hesk shouts "Thief!" as the apple vanishes into your sleeve.', delta: { activity: 'other', minutes: 1, present: [hesk], crimes: [{ offense: 'theft', victim: 'Hesk', what: 'an apple off the stall', hidden: false, goods: [], marked: false, evidence: [] }] } },
];
const societyTurn = (n) => SOCIETY[n] ?? { reply: 'The market bustles.', delta: { activity: 'talk', minutes: 2, present: [hesk] } };

// Phase 8: Mira's missing brother. A thread taken up, a night that lets the director act, a lead, the closing.
const mug = { name: 'The Crooked Mug', kind: 'inn', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A low inn by the east road.' };
const miraB = { name: 'Mira', knownAs: '', nameKnown: true, description: 'a red-haired barmaid', secret: '' };
const BROTHER = "Mira's missing brother";
const STORY = [
  { reply: '"My brother Tobin never came back from the north road," Mira says. "Find him, and you have a room all winter."', delta: { activity: 'talk', minutes: 10, location: mug, present: [miraB], tension: 'calm', threads: [{ title: BROTHER, goal: 'Find Tobin, who never came back from the north road', origin: 'request', giver: 'Mira', deadlineDays: 10, deadlineText: 'the search parties stop', reward: 'a room all winter' }], tensions: [{ text: 'the men Tobin rode with were seen with smugglers', who: 'the smugglers', theme: 'crime', strength: 2 }] } },
  { reply: 'You sleep deeply under the eaves of the Crooked Mug.', delta: { activity: 'sleep', minutes: 720, present: [] } },
  { reply: 'A mud-spattered carter is talking loudly at the counter about a caravan that never reached Velmar.', delta: { activity: 'meal', minutes: 30, present: [miraB], threads: [{ title: BROTHER, fact: 'The caravan Tobin rode with never reached Velmar', lead: 'Ask at the caravan yard in Harrowford', leadPlace: 'The Crooked Mug' }] } },
  { reply: 'Mira runs into her brother\'s arms, laughing and crying at once.', delta: { activity: 'talk', minutes: 20, present: [miraB], threads: [{ title: BROTHER, status: 'done', epilogue: 'Tobin came home thin but alive.' }] } },
];
const storyTurn = (n) => STORY[n] ?? { reply: 'The common room hums.', delta: { activity: 'talk', minutes: 2, present: [miraB] } };

// Phase 9: everyday life. A lodging and a job at the Mug, a letter to Tobin, a routine week.
const tobinL = { name: 'Tobin', knownAs: '', nameKnown: true, description: 'Mira’s brother, a carter', secret: '' };
const LIFE = [
  { reply: 'Mira and her brother Tobin argue by the hearth of the Crooked Mug.', delta: { activity: 'talk', minutes: 5, location: mug, present: [miraB, tobinL], tension: 'calm' } },
  {
    reply: 'Mira nods. "A cot upstairs, and you serve from eight." Tobin heads off up the north road.',
    delta: {
      activity: 'talk',
      minutes: 15,
      present: [miraB],
      home: { event: 'moved in', place: 'The Crooked Mug', tenure: 'lodging', bed: 1, lock: 1, hearth: false },
      job: { event: 'hired', title: 'serving girl', employer: 'Mira', place: 'The Crooked Mug', days: 'every day', hours: '8 to 16', wage: null, coin: null, per: 'day' },
      moodlets: [{ who: 'player', feeling: 'glad to have a roof and work', strength: 2, hours: 48 }],
      ambitions: [{ who: 'player', wants: 'to save enough for a cottage', kind: 'home', status: 'open' }],
    },
  },
];
const lifeTurn = (n) => LIFE[n] ?? { reply: 'The common room hums.', delta: { activity: 'talk', minutes: 2, present: [miraB] } };

// Phase 10: fantasy depth. Wenna teaches a small light in her tower; the player casts it; a crypt shakes the mind.
const towerF = { name: 'Wenna’s tower', kind: 'building', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A crooked stone tower full of books and a cold hearth.' };
const wennaF = { name: 'Wenna', knownAs: '', nameKnown: true, description: 'an old hedge-witch', secret: '' };
const FANTASY = [
  { reply: 'Wenna’s tower smells of dust and candle smoke.', delta: { activity: 'talk', minutes: 5, location: towerF, present: [wennaF], tension: 'calm' } },
  { reply: 'Wenna shows you the shape of a small light between her fingers.', delta: { activity: 'talk', minutes: 60, present: [wennaF], spellLearned: { name: 'Glow', essence: 'light', effect: 'light', form: 'touch', from: 'Wenna' } } },
  { reply: 'A soft light blooms on the tip of your staff.', delta: { activity: 'talk', minutes: 2, present: [wennaF] }, decision: { kind: 'spell', what: 'cast Glow on my staff', spell: { name: 'Glow', target: 'my staff' } } },
  { reply: 'In the crypt below, a dead man sits up.', delta: { activity: 'talk', minutes: 5, present: [wennaF], horror: { what: 'saw a dead man sit up in the crypt', severity: 3 } } },
];
const fantasyTurn = (n) => FANTASY[n] ?? { reply: 'Candles gutter.', delta: { activity: 'talk', minutes: 2, present: [wennaF] } };

function delta(key) {
  const fk = /^f(\d+)$/.exec(key);
  if (fk) return fantasyTurn(Number(fk[1])).delta;
  const lk = /^l(\d+)$/.exec(key);
  if (lk) return lifeTurn(Number(lk[1])).delta;
  const yk = /^y(\d+)$/.exec(key);
  if (yk) return storyTurn(Number(yk[1])).delta;
  const sk = /^s(\d+)$/.exec(key);
  if (sk) return societyTurn(Number(sk[1])).delta;
  const mk = /^m(\d+)$/.exec(key);
  if (mk) return MARKET[Number(mk[1])]?.delta ?? {};
  const rk = /^r(\d+)$/.exec(key);
  if (rk) return roadTurn(Number(rk[1])).delta;
  const pk = /^p(\d+)$/.exec(key);
  if (pk) return peopleTurn(Number(pk[1])).delta;
  const j = /^j(\d+)$/.exec(key);
  if (j) return journey(Number(j[1]));
  if (/^j\d+-alt$/.test(key)) return { activity: 'action', minutes: 2, tension: 'tense' };
  if (key === 'opening') return { activity: 'wait', minutes: 2, tension: 'tense', mood: 'grim' };
  if (key === 'greet') return { activity: 'talk', minutes: 2, location: place('The Rusty Anchor'), present: [person('Seraphina')], mood: 'calm', tension: 'calm' };
  const alt = /^t(\d+)-alt$/.exec(key);
  if (alt) return { activity: 'walk', minutes: 40, location: place('Alley'), present: [person('Thief', false, 'a ragged thief')], tension: 'dangerous', mood: 'menacing' };
  const m = /^t(\d+)$/.exec(key);
  if (!m) return {};
  const t = turn(Number(m[1]));
  return {
    activity: 'talk',
    minutes: t.minutes,
    location: place(t.where),
    present: t.present.map((p) => (p === 'Mara' ? person('Mara', Number(m[1]) > 20, 'the hooded woman') : person(p))),
    mood: 'busy',
    tension: Number(m[1]) % 10 === 9 ? 'tense' : 'calm',
    playerActivity: `talking in the ${t.where.toLowerCase()}`,
  };
}

const log = { main: [], map: 0, director: 0, decider: 0, extraction: 0, fix: 0, tick: 0, lore: 0, creator: { suggest: 0, cast: 0, look: 0, opening: 0, details: 0 }, images: [], read: [] };

// Phase 4: the creator's calls (AI suggests, the cast, NPC visual profiles, the opening scene).
const CAST_NAMES = ['Dorran Vex', 'Brenna Hale', 'Kesh', 'Ivo Marr', 'Tamsin Reed', 'Oro'];
function creator(all) {
  if (all.includes('[Immersive Engine · creator suggests]')) {
    log.creator.suggest++;
    if (/Fill these fields: preset, sex/.test(all) || /Look presets:/.test(all)) return JSON.stringify({ preset: 'wood-elf', sex: 'female' });
    return JSON.stringify({ name: 'Lysa' });
  }
  if (all.includes('[Immersive Engine · look details]')) {
    log.creator.details++;
    return JSON.stringify({ details: ['a thin scar through the left eyebrow', 'freckles across the nose'] });
  }
  if (all.includes('[Immersive Engine · creator cast]')) {
    log.creator.cast++;
    const seats = [...all.matchAll(/^(\d+): ([^;\n]+)/gm)].map((m) => Number(m[1]));
    return JSON.stringify({ people: seats.map((index) => ({ index, name: CAST_NAMES[index % CAST_NAMES.length], description: index === 0 ? 'a lean slaver with rings on every finger' : 'a tired captive with a split lip', secret: index === 0 ? 'owes a crime lord' : '', traits: index === 0 ? ['greedy'] : ['wary'] })) });
  }
  if (all.includes('[Immersive Engine · npc look]')) {
    log.creator.look++;
    return JSON.stringify({ tags: ['1boy', 'lean', 'rings', 'black hair', 'narrow face'], natural: 'A lean man with black hair, a narrow face and many rings.' });
  }
  if (all.includes('[Immersive Engine · opening scene]')) {
    log.creator.opening++;
    return 'Cold iron bars press against your back. Straw, damp and sour, sticks to your bare feet.\n[Dorran Vex|smug] "Buyers soon, little bird." He taps the cage with a ringed finger. ⟦d:opening⟧';
  }
  return null;
}

// A stand-in for the AUTOMATIC1111 web UI (SillyTavern's "auto" image source): a flat-colored PNG per request.
/** A small PNG (RGB) drawn by a function of x and y, for art the stub "paints". */
function png(w, h, at) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b] = at(x, y);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
/** A purple box on white: obviously not the drawn art, so a test (and a screenshot) can tell it is in use. */
const PNG_PROP = png(64, 64, (x, y) => (x > 12 && x < 52 && y > 8 && y < 60 ? (x < 16 || x > 48 || y < 12 || y > 56 ? [40, 20, 50] : [150, 70, 190]) : [255, 255, 255]));
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
function sdapi(method, url, body) {
  if (url.startsWith('/sdapi/v1/txt2img')) {
    log.images.push({ prompt: body.prompt ?? '', negative: body.negative_prompt ?? '', width: body.width, height: body.height });
    return { images: [String(body.prompt ?? '').includes('isometric game asset') ? PNG_PROP : PNG_1PX], parameters: {}, info: '{}' };
  }
  if (url.startsWith('/sdapi/v1/options')) return {};
  if (url.startsWith('/sdapi/v1/sd-models')) return [{ title: 'stub.safetensors', model_name: 'stub' }];
  if (url.startsWith('/sdapi/v1/samplers')) return [{ name: 'Euler a' }];
  if (url.startsWith('/sdapi/v1/schedulers')) return [{ name: 'automatic', label: 'Automatic' }];
  if (url.startsWith('/sdapi/v1/upscalers')) return [{ name: 'None' }];
  if (url.startsWith('/sdapi/v1/latent-upscale-modes')) return [{ name: 'Latent' }];
  if (url.startsWith('/sdapi/v1/sd-vae') || url.startsWith('/sdapi/v1/sd-modules')) return [];
  if (url.startsWith('/sdapi/v1/progress')) return { progress: 0, state: { job_count: 0 } };
  if (url.startsWith('/sdapi/v1/interrupt')) return {};
  return null;
}
const swipes = new Map();

function text(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => c.text ?? '').join('');
  return '';
}

function reply(body) {
  const messages = body.messages ?? [];
  const all = messages.map((m) => text(m.content)).join('\n');
  const made = creator(all);
  if (made !== null) return made;
  if (all.includes('[Immersive Engine · state fix]')) {
    log.fix++;
    return JSON.stringify({ minutes: -30, present: [], explanation: 'Everyone had left, and it was half an hour earlier.' });
  }
  if (all.includes('[Immersive Engine · world tick]')) {
    log.tick++;
    const away = /## Mira \[[^\]]*AWAY/.test(all);
    return JSON.stringify({ people: [{ name: 'Mira', did: away ? [{ text: 'Asked every traveller about the north road', visible: true }] : [], nowAt: 'The Rusty Anchor', mood: 'worried', opinions: [{ about: 'player', text: 'Ari keeps promises, I hope.', replaces: null }], gists: [] }] });
  }
  if (all.includes('[Immersive Engine · lorebook agent]')) {
    log.lore++;
    const hasMira = /npc#0: Mira/.test(all);
    return JSON.stringify({
      actions: hasMira ? [{ op: 'update', ref: 'npc#0', sections: [{ name: 'Appearance', text: 'Red hair, ink-stained fingers.' }, { name: 'Identity', text: 'Mira is secretly a princess.' }] }] : [],
      done: true,
    });
  }
  if (all.includes('[Immersive Engine · barks]')) {
    log.barks = (log.barks ?? 0) + 1;
    const who = /Person: ([^,.\n]+)/.exec(all)?.[1] ?? 'someone';
    return JSON.stringify({
      greet: [`Evening, stranger. ${who} at your service.`],
      idle: ['Another long night, then.'],
      work: ['These mugs will not wash themselves.'],
      complain: ['My feet ache.'],
      react: /looks: [^\n]*soaked/.test(all) ? ['Gods, you are soaked through! Come and stand by the fire.'] : [],
      chat: [{ to: 'Bram', line: 'Did you hear about the north road?', lead: true }],
    });
  }
  if (all.includes('[Immersive Engine · reply chips]')) {
    log.chips = (log.chips ?? 0) + 1;
    return JSON.stringify({ replies: ['Good evening to you.', 'Who is asking?', 'Pour me your strongest.'] });
  }
  if (all.includes('[A beat of play on the map.')) {
    log.beats = (log.beats ?? 0) + 1;
    log.beatPrompts = [...(log.beatPrompts ?? []), all.slice(all.indexOf('[A beat of play on the map.'), all.indexOf('[A beat of play on the map.') + 300)];
    return 'The floorboards creak under your boots as you settle in. [Mira|warm] "Make yourself at home, love."';
  }
  if (all.includes('[Immersive Engine · director]')) {
    log.director++;
    const thread = /- (thread:[^:\s]+):/.exec(all)?.[1] ?? 'none';
    return JSON.stringify({
      events: [
        { text: 'A carter from the north road stops at the inn with news of a caravan that never arrived.', causes: [thread], chain: ['the caravan Tobin rode with is overdue', 'carters talk at inns'], kind: 'event', theme: 'mystery', darkness: 0.2, plausibility: 0.9, coincidence: false, signs: [], inDays: 0 },
        { text: 'A meteor strikes the inn.', causes: ['the sky'], chain: [], kind: 'event', theme: 'danger', darkness: 0.9, plausibility: 0.9 },
      ],
    });
  }
  if (all.includes('[Immersive Engine · map agent]')) {
    // G4: the map agent plans a building. The taproom is the room the story already named.
    log.map++;
    return JSON.stringify({
      kind: 'inn',
      wealth: 'modest',
      style: 'timber',
      storeys: [
        { name: 'Ground floor', rooms: [{ name: 'the taproom', purpose: 'common room', size: 'large', light: 'bright', users: 'drinkers', storage: 'ale' }, { name: 'the kitchen', purpose: 'kitchen', size: 'medium' }, { name: 'the pantry', purpose: 'storeroom', size: 'small', light: 'dark' }] },
        { name: 'Upper floor', rooms: [{ name: 'the landing', purpose: 'corridor', size: 'small' }, { name: 'guest room', purpose: 'guest room', size: 'medium' }, { name: "the keeper's room", purpose: 'bedroom', size: 'medium' }] },
      ],
      cellar: [],
      links: [{ a: 'the taproom', b: 'the kitchen' }],
      entrance: 'the taproom',
      secrets: [{ kind: 'stash', room: 'the taproom', note: 'The keeper hides the night takings.', holds: 'a purse of 30 silver', difficulty: 'easy' }],
    });
  }
  // The standalone app's memory writer and its summaries.
  if (all.includes('[Immersive Engine · memory]')) {
    log.memory = (log.memory ?? 0) + 1;
    const said = all.split('Narrator:\n').at(-1) ?? '';
    const line = said.split('\n')[0].replace(/⟦[^⟧]*⟧/g, '').trim();
    const secret = /secret/i.test(all.split('Narrator:\n')[0].slice(-200));
    return JSON.stringify({
      beat: `Beat: ${line.slice(0, 80)}`,
      importance: secret ? 8 : 3,
      emotion: 2,
      who: [],
      facts: secret ? [{ about: 'Mara', text: 'Mara keeps the cellar key behind the bar.', holder: 'story', replaces: null, importance: 9 }] : [],
    });
  }
  if (all.includes('You condense parts of a roleplay story')) return JSON.stringify({ title: 'A stretch of the story', text: 'Summary of several beats.' });
  if (all.includes('[Immersive Engine · decider]')) {
    log.decider++;
    const mn = /market (\d+)/.exec(all.split('writes:').at(-1) ?? '')?.[1];
    const fn = /fantasy (\d+)/.exec(all.split('writes:').at(-1) ?? '')?.[1];
    if (fn !== undefined) return JSON.stringify(fantasyTurn(Number(fn)).decision ?? { kind: 'none' });
    return JSON.stringify(mn !== undefined ? (MARKET[Number(mn)]?.decision ?? { kind: 'none' }) : { kind: 'none' });
  }
  if (all.includes('[Immersive Engine · state extraction]')) {
    log.extraction++;
    const keys = [...all.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]);
    log.read.push(keys.at(-1) ?? 'greet');
    // The reply being tracked is the last message of the transcript; a greeting without a key counts as "greet".
    return JSON.stringify(delta(keys.at(-1) ?? 'greet'));
  }
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  const mn = /market (\d+)/.exec(text(lastUser?.content))?.[1];
  if (mn !== undefined) {
    const hit = messages.map((m) => text(m.content)).find((t) => /(^|\n)ENGINE/.test(t));
    const outcome = hit ? hit.slice(hit.search(/(^|\n)ENGINE/)).trim().split('\n')[0] : null;
    log.main.push({ turn: null, market: Number(mn), outcome });
    return `${MARKET[Number(mn)]?.reply ?? 'The market bustles.'} ⟦d:m${mn}⟧`;
  }
  const rn = /road (\d+)/.exec(text(lastUser?.content))?.[1];
  if (rn !== undefined) {
    const hit = messages.map((m) => text(m.content)).find((t) => t.includes('[Travel, already decided'));
    const outcome = hit ? hit.slice(hit.indexOf('[Travel, already decided')).split(']')[0] + ']' : null;
    log.main.push({ turn: null, road: Number(rn), outcome });
    return `${roadTurn(Number(rn)).reply} ⟦d:r${rn}⟧`;
  }
  const sn = /society (\d+)/.exec(text(lastUser?.content))?.[1];
  if (sn !== undefined) {
    log.main.push({ turn: null, society: Number(sn), state: messages.map((m) => text(m.content)).find((t) => t.includes('[Immersive Engine: the current state')) ?? null });
    return `${societyTurn(Number(sn)).reply} ⟦d:s${sn}⟧`;
  }
  const fn = /fantasy (\d+)/.exec(text(lastUser?.content))?.[1];
  if (fn !== undefined) {
    const all3 = messages.map((m) => text(m.content));
    log.main.push({ turn: null, fantasy: Number(fn), state: all3.find((t) => t.includes('[Immersive Engine: the current state')) ?? null, outcome: all3.find((t) => t.includes('ENGINE')) ?? null });
    return `${fantasyTurn(Number(fn)).reply} ⟦d:f${fn}⟧`;
  }
  const ln = /life (\d+)/.exec(text(lastUser?.content))?.[1];
  if (ln !== undefined) {
    log.main.push({ turn: null, life: Number(ln), state: messages.map((m) => text(m.content)).find((t) => t.includes('[Immersive Engine: the current state')) ?? null });
    return `${lifeTurn(Number(ln)).reply} ⟦d:l${ln}⟧`;
  }
  const yn = /story (\d+)/.exec(text(lastUser?.content))?.[1];
  if (yn !== undefined) {
    const all2 = messages.map((m) => text(m.content));
    log.main.push({ turn: null, story: Number(yn), state: all2.find((t) => t.includes('[Immersive Engine: the current state')) ?? null, director: all2.find((t) => t.includes('[Director:')) ?? null });
    return `${storyTurn(Number(yn)).reply} ⟦d:y${yn}⟧`;
  }
  const pn = /people (\d+)/.exec(text(lastUser?.content))?.[1];
  if (pn !== undefined) {
    log.main.push({ turn: null, people: Number(pn), state: messages.map((m) => text(m.content)).find((t) => t.includes('[Immersive Engine: the current state')) ?? null, lore: messages.map((m) => text(m.content)).find((t) => t.includes('[Lorebook:')) ?? null });
    return `${peopleTurn(Number(pn)).reply} ⟦d:p${pn}⟧`;
  }
  const jn = /journey (\d+)/.exec(text(lastUser?.content))?.[1];
  if (jn !== undefined) {
    const seen = swipes.get(`j${jn}`) ?? 0;
    swipes.set(`j${jn}`, seen + 1);
    log.main.push({ turn: null, journey: Number(jn), state: messages.map((m) => text(m.content)).find((t) => t.includes('[Immersive Engine: the current state')) ?? null });
    return seen === 0 ? `Journey ${jn}: the road goes on. ⟦d:j${jn}⟧` : `Journey ${jn}.${seen}: you slip away. ⟦d:j${jn}-alt⟧`;
  }
  const n = /turn (\d+)/.exec(text(lastUser?.content))?.[1];
  const state = messages.map((m) => text(m.content)).find((t) => t.includes('[Immersive Engine: the current state')) ?? null;
  log.main.push({ turn: n === undefined ? null : Number(n), state });
  if (n === undefined) return 'The narrator waits. ⟦d:greet⟧';
  const seen = swipes.get(n) ?? 0;
  swipes.set(n, seen + 1);
  const t = turn(Number(n));
  return seen === 0
    ? `Reply ${n}: you are at the ${t.where} with ${t.present.join(' and ')}. ⟦d:t${n}⟧`
    : `Swipe ${n}.${seen}: a thief drags you into an alley! ⟦d:t${n}-alt⟧`;
}

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.method === 'GET' && req.url?.endsWith('/models')) return send(200, { object: 'list', data: [{ id: 'stub', object: 'model' }] });
    if (req.method === 'GET' && req.url === '/stub/log') return send(200, log);
    if (req.method === 'POST' && req.url === '/stub/reset') {
      log.main = [];
      log.extraction = 0;
      log.decider = 0;
      log.director = 0;
      log.map = 0;
      log.fix = 0;
      log.tick = 0;
      log.lore = 0;
      log.read = [];
      log.creator = { suggest: 0, cast: 0, look: 0, opening: 0, details: 0 };
      log.images = [];
      log.barks = 0;
      log.chips = 0;
      log.beats = 0;
      log.beatPrompts = [];
      swipes.clear();
      return send(200, { ok: true });
    }
    if (req.url?.startsWith('/sdapi/')) {
      const out = sdapi(req.method, req.url, req.method === 'POST' ? JSON.parse(raw || '{}') : {});
      if (out !== null) return send(200, out);
    }
    if (req.method === 'POST' && req.url?.endsWith('/chat/completions')) {
      const body = JSON.parse(raw || '{}');
      const content = reply(body);
      return send(200, {
        id: `stub-${Date.now()}`,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        model: 'stub',
        choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      });
    }
    send(404, { error: `no route ${req.method} ${req.url}` });
  });
});

// Only listen when run directly; the browser spec imports `turn` from here.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  server.listen(port, '127.0.0.1', () => console.log(`stub model on http://127.0.0.1:${port}/v1`));
}
