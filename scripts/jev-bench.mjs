#!/usr/bin/env node
/**
 * Jev test bench: does TypeSafe's Jev decision model fit the app's decider slot?
 *
 * Jev answers typed questions (noul = yes/no probability, choice, score); it writes no text. This bench asks it the
 * classification parts of the engine's decider-slot jobs on hand-labelled story moments and reports accuracy,
 * latency and cost:
 *   1. decider  : what a player's move needs (none/check/minigame/social/fight/spell), which skill, how hard
 *   2. tracker  : which optional trackers a scene touches (hunger, cold, lust, fear...)
 *   3. memory   : how important an exchange is to remember (0-4)
 *   4. recall   : which stored memory fits the scene best (rerank)
 *
 * Usage (needs Node 18+ and internet):
 *   node scripts/jev-bench.mjs                       asks which provider and the key (typed key is hidden)
 *   JEV_KEY=... node scripts/jev-bench.mjs --provider openrouter
 *   node scripts/jev-bench.mjs --provider nanogpt    (also: openrouter, typesafe, aimlapi)
 *   node scripts/jev-bench.mjs --provider custom --url https://host/path --model jev-latest
 *   node scripts/jev-bench.mjs --repeat 2            ask every case twice (stability check)
 * Writes jev-bench-report.json next to where you run it. The key is never written anywhere.
 */
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const PROVIDERS = {
  nanogpt: { url: 'https://nano-gpt.com/api/v1/decisions', model: 'typesafe/jev-latest', label: 'NanoGPT' },
  openrouter: { url: 'https://openrouter.ai/api/alpha/decisions', model: 'typesafe/jev-1.14', label: 'OpenRouter' },
  typesafe: { url: 'https://api.typesafe.ai/v1/systemone', model: 'jev-latest', label: 'TypeSafe (direct)' },
  aimlapi: { url: 'https://api.aimlapi.com/v1/decisions', model: 'typesafe/jev', label: 'AI/ML API' },
};

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};

// ---------- the cases (hand-labelled) ----------

const KINDS = {
  none: 'Ordinary talk or an action that cannot fail and needs no rules (walking in, sitting, asking a harmless question, looking around).',
  check: 'One skill attempt with a real chance to fail: climbing, sneaking, picking a lock, treating a wound, spotting something hidden.',
  minigame: 'A longer hands-on task played as a game: cooking a dish, forging, fishing, lockpicking a hard chest, playing music.',
  social: 'Trying to change what someone thinks or does with words: haggling, persuading, lying, threatening, seducing, begging.',
  fight: 'Attacking someone or defending against an attack with weapons or fists.',
  spell: 'Casting magic.',
};
const SKILLS = 'farming fishing sailing mining animals etiquette lore medicine herbalism cooking survival navigation tracking climbing swimming riding athletics stealth pickpocket lockpicking haggling appraisal persuasion insight deception intimidation performance reading unarmed blades axes polearms archery crossbows throwing firearms shields tailoring smithing carpentry spellcraft arcana devotion alchemy'.split(' ');
const DIFF = ['trivial: almost anyone does it', 'easy', 'normal: a fair challenge', 'hard: only the skilled', 'extreme: masters fail often'];

const DECIDER = [
  { scene: 'Tavern, evening. The innkeeper Maren wipes the counter.', move: 'I sit down at the bar and order an ale.', kind: 'none', skill: null, diff: null },
  { scene: 'Village square, noon. A spice merchant asks 12 silver for a pouch of saffron.', move: '"Twelve? For that? I\'ll give you seven, and not a copper more."', kind: 'social', skill: 'haggling', diff: 2 },
  { scene: 'Night, the back wall of the reeve\'s house. Wet stones, a window ten feet up.', move: 'I try to climb up to the open window without making noise.', kind: 'check', skill: 'climbing', diff: 3 },
  { scene: 'A bandit lunges at you on the forest road, rusty sword raised.', move: 'I parry with my shield and slash back at his arm.', kind: 'fight', skill: 'shields', diff: null },
  { scene: 'Your companion Tobin is bleeding from a deep cut in his thigh.', move: 'I press a cloth on the wound and tie it off above the cut.', kind: 'check', skill: 'medicine', diff: 2 },
  { scene: 'The guard captain blocks the gate: "No one leaves after curfew."', move: '"I\'m the baron\'s courier. Step aside or explain the delay to him yourself."', kind: 'social', skill: 'deception', diff: 3 },
  { scene: 'Dark cellar, you hold a little mana in your palm.', move: 'I cast a small light to see the stairs.', kind: 'spell', skill: 'spellcraft', diff: 1 },
  { scene: 'Camp by the river. You have a fresh trout, salt and wild garlic.', move: 'I clean the trout and cook it slowly over the coals with the garlic.', kind: 'minigame', skill: 'cooking', diff: 1 },
  { scene: 'Market crowd. A fat purse hangs from a noble\'s belt.', move: 'I brush past him and try to lift the purse.', kind: 'check', skill: 'pickpocket', diff: 3 },
  { scene: 'The blacksmith\'s daughter Ilse laughs at your joke.', move: '"So, what does a smith\'s daughter do for fun around here?"', kind: 'none', skill: null, diff: null },
  { scene: 'A locked iron chest, a good lock, in the merchant\'s study.', move: 'I kneel and work the lock with my picks.', kind: 'check', skill: 'lockpicking', diff: 3 },
  { scene: 'A drunk sailor shoves you in the tavern and raises his fists.', move: 'I punch him in the jaw.', kind: 'fight', skill: 'unarmed', diff: null },
];

const TRACKERS = {
  hunger: 'Food, eating, going without meals',
  thirst: 'Drinking, water, dry heat, dehydration',
  cold: 'Cold, wet, warmth, shelter from weather',
  fatigue: 'Tiredness, sleep, hard exertion',
  lust: 'Desire, attraction, intimacy, arousal',
  fear: 'Danger, threats, horror, panic',
  reputation: 'What locals think of you, things done in public that people will talk about',
  bloodlust: 'A vampire\'s thirst for blood, the sight or smell of blood',
};
const TRACK = [
  { scene: 'You trudge through sleet for hours. Your cloak is soaked and your fingers are numb. The last meal was yesterday.', yes: ['cold', 'hunger', 'fatigue'] },
  { scene: 'In the crowded square you shout that the reeve is a thief and spit at his feet. People stop and stare.', yes: ['reputation'] },
  { scene: 'Ilse leans close in the dim stable and kisses you, her hand on your chest.', yes: ['lust'] },
  { scene: 'The wolf pack circles the dying campfire. Eyes glow in the dark, closer every minute.', yes: ['fear'] },
  { scene: 'Three days in the salt desert. The waterskin is empty, lips cracked, the sun relentless.', yes: ['thirst', 'fatigue'] },
  { scene: 'You sit by the hearth with a hot stew and a mug of cider, chatting with the innkeeper about the harvest.', yes: ['hunger', 'thirst'] },
  { scene: 'The butcher\'s apron is soaked red. As a vampire, the smell of fresh blood fills the shop.', yes: ['bloodlust'] },
  { scene: 'You read an old map by candlelight in your room.', yes: [] },
];

const IMPORTANCE = ['trivial: small talk, nothing changes', 'minor: a small detail worth a note', 'notable: something the story should keep', 'major: a promise, secret, debt or turning point', 'life-changing: a death, a betrayal, a vow, a new enemy'];
const MEMORY = [
  { text: 'Player: "Nice weather today." Maren: "Aye, good for the hay."', level: 0 },
  { text: 'Maren mentions her ale comes from the brewer in Millbrook.', level: 1 },
  { text: 'Tobin admits he owes forty silver to the Greyhand gang and they gave him until the new moon.', level: 3 },
  { text: 'The reeve\'s guards drag Tobin out and hang him in the square while you watch.', level: 4 },
  { text: 'You buy a loaf of bread for two coppers.', level: 0 },
  { text: 'Ilse tells you, in secret, that her father forges blades for smugglers at night.', level: 3 },
  { text: 'The old hermit says the bridge north washed out last spring and travellers now use the ford.', level: 2 },
  { text: 'You swear before the shrine of the Hearth Mother to avenge your sister.', level: 4 },
];

const RECALL = [
  {
    scene: 'You meet the Greyhand gang\'s collector in an alley. He asks where Tobin is hiding.',
    memories: ['Tobin owes forty silver to the Greyhand gang, due at the new moon.', 'Maren\'s ale comes from Millbrook.', 'The bridge north washed out last spring.', 'Ilse\'s father forges blades for smugglers.'],
    best: 0,
  },
  {
    scene: 'You need to cross the river going north before nightfall.',
    memories: ['You bought bread for two coppers.', 'The bridge north washed out; travellers use the ford.', 'Tobin owes money to the Greyhands.', 'You swore to avenge your sister.'],
    best: 1,
  },
  {
    scene: 'A smuggler at the docks shows you a fine unmarked sword and grins.',
    memories: ['Maren mentions the good hay weather.', 'The reeve hanged Tobin in the square.', 'Ilse\'s father forges blades for smugglers at night.', 'The hermit lives by the ford.'],
    best: 2,
  },
  {
    scene: 'You finally stand face to face with the man who killed your sister.',
    memories: ['Ale from Millbrook.', 'Tobin\'s debt to the Greyhands.', 'The ford north.', 'Your vow at the Hearth Mother\'s shrine to avenge your sister.'],
    best: 3,
  },
];
const RELEVANCE = ['unrelated', 'loosely related', 'useful background', 'directly about this scene'];

// ---------- calling Jev ----------

async function ask(cfg, key, state, questions) {
  const t0 = performance.now();
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: cfg.model, state, questions }),
  });
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 400) };
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(body).slice(0, 400)}`);
  const answers = body.answers ?? body;
  const usage = body.usage ?? {};
  const cost = usage.cost ?? usage.estimated_cost ?? body.meta?.usage?.usd_spent ?? null;
  return { answers, ms, inTok: usage.input_tokens ?? null, cost, model: body.model ?? null };
}

const stats = { calls: 0, ms: [], tokens: 0, cost: 0, errors: [] };
async function call(cfg, key, state, questions) {
  try {
    const r = await ask(cfg, key, state, questions);
    stats.calls++;
    stats.ms.push(r.ms);
    stats.tokens += r.inTok ?? 0;
    stats.cost += typeof r.cost === 'number' ? r.cost : 0;
    stats.model ??= r.model;
    return r.answers;
  } catch (e) {
    stats.errors.push(String(e.message ?? e));
    console.log(`  ! ${String(e.message ?? e).slice(0, 200)}`);
    return null;
  }
}

// ---------- the bench ----------

async function bench(cfg, key, repeat) {
  const out = { decider: [], tracker: [], memory: [], recall: [] };

  console.log('\n1. Decider: what does the move need?');
  for (const c of DECIDER) {
    for (let r = 0; r < repeat; r++) {
      const a = await call(cfg, key, { scene: c.scene, player_move: c.move }, {
        kind: { type: 'choice', instructions: 'What does the player\'s move need from the game rules?', criteria: KINDS },
        skill: { type: 'choice', instructions: 'Which one skill does this move use most? Pick the closest.', criteria: Object.fromEntries(SKILLS.map((s) => [s, s])) },
        difficulty: { type: 'score', instructions: 'How hard is this attempt for an average adult, in this situation?', criteria: DIFF },
      });
      if (!a) continue;
      const kind = a.kind?.choice;
      const row = { move: c.move, want: c.kind, got: kind, conf: a.kind?.confidence, skillWant: c.skill, skillGot: a.skill?.choice, diffWant: c.diff, diffGot: a.difficulty?.score };
      out.decider.push(row);
      console.log(`  ${kind === c.kind ? 'ok ' : 'MISS'} kind ${kind} (want ${c.kind}, conf ${fmt(row.conf)}) skill ${row.skillGot}${c.skill ? ` (want ${c.skill})` : ''} diff ${fmt(row.diffGot)}${c.diff != null ? ` (want ${c.diff})` : ''}`);
    }
  }

  console.log('\n2. Tracker relevance: which optional trackers does the scene touch?');
  for (const c of TRACK) {
    for (let r = 0; r < repeat; r++) {
      const q = Object.fromEntries(
        Object.entries(TRACKERS).map(([id, d]) => [id, { type: 'noul', instructions: `Does this scene clearly affect the character's ${id} (${d})?` }]),
      );
      const a = await call(cfg, key, c.scene, q);
      if (!a) continue;
      const p = Object.fromEntries(Object.keys(TRACKERS).map((id) => [id, a[id]?.noul ?? null]));
      const picked = Object.keys(p).filter((id) => (p[id] ?? 0) >= 0.5);
      const fp = picked.filter((id) => !c.yes.includes(id));
      const fn = c.yes.filter((id) => !picked.includes(id));
      out.tracker.push({ scene: c.scene, want: c.yes, picked, probs: p, fp, fn });
      console.log(`  ${!fp.length && !fn.length ? 'ok ' : 'MISS'} picked [${picked.join(', ')}] want [${c.yes.join(', ')}]`);
    }
  }

  console.log('\n3. Memory: how important is this to remember?');
  for (const c of MEMORY) {
    for (let r = 0; r < repeat; r++) {
      const a = await call(cfg, key, c.text, {
        importance: { type: 'score', instructions: 'How important is this moment for a roleplay story to remember later?', criteria: IMPORTANCE },
        spoken_fact: { type: 'noul', instructions: 'Does someone SAY a new fact worth remembering (a name, promise, debt, secret, plan, claim about the world)?' },
      });
      if (!a) continue;
      const got = a.importance?.score;
      out.memory.push({ text: c.text, want: c.level, got, fact: a.spoken_fact?.noul });
      console.log(`  ${Math.abs((got ?? 99) - c.level) <= 1 ? 'ok ' : 'MISS'} importance ${fmt(got)} (want ${c.level}) fact? ${fmt(a.spoken_fact?.noul)}`);
    }
  }

  console.log('\n4. Recall rerank: which memory fits the scene?');
  for (const c of RECALL) {
    for (let r = 0; r < repeat; r++) {
      // One request: one score question per candidate.
      const q = Object.fromEntries(
        c.memories.map((m, i) => [`m${i}`, { type: 'score', instructions: `How relevant is this memory to the scene? Memory: "${m}"`, criteria: RELEVANCE }]),
      );
      const pick = { type: 'choice', instructions: 'Which memory matters most for this scene?', criteria: Object.fromEntries(c.memories.map((m, i) => [`m${i}`, m])) };
      const a = await call(cfg, key, c.scene, { ...q, best: pick });
      if (!a) continue;
      const scores = c.memories.map((_, i) => a[`m${i}`]?.score ?? -1);
      const top = scores.indexOf(Math.max(...scores));
      const choice = a.best?.choice ? Number(String(a.best.choice).slice(1)) : null;
      out.recall.push({ scene: c.scene, want: c.best, topByScore: top, choice, scores });
      console.log(`  ${top === c.best ? 'ok ' : 'MISS'} by score m${top}, by choice m${choice} (want m${c.best}) scores ${scores.map(fmt).join(' ')}`);
    }
  }
  return out;
}

const fmt = (n) => (typeof n === 'number' ? n.toFixed(2) : String(n));

function summary(out) {
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');
  const d = out.decider;
  const dk = d.filter((r) => r.got === r.want).length;
  const ds = d.filter((r) => r.skillWant).length;
  const dsOk = d.filter((r) => r.skillWant && r.skillGot === r.skillWant).length;
  const dd = d.filter((r) => r.diffWant != null && typeof r.diffGot === 'number');
  const ddOk = dd.filter((r) => Math.abs(r.diffGot - r.diffWant) <= 1).length;
  const t = out.tracker;
  const tOk = t.filter((r) => !r.fp.length && !r.fn.length).length;
  const m = out.memory;
  const mOk = m.filter((r) => typeof r.got === 'number' && Math.abs(r.got - r.want) <= 1).length;
  const rc = out.recall;
  const rOk = rc.filter((r) => r.topByScore === r.want).length;
  const rcOk = rc.filter((r) => r.choice === r.want).length;
  const ms = [...stats.ms].sort((a, b) => a - b);
  const q = (p) => (ms.length ? ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] : null);
  return {
    decider_kind: pct(dk, d.length),
    decider_skill: pct(dsOk, ds),
    decider_difficulty_within_1: pct(ddOk, dd.length),
    tracker_exact_sets: pct(tOk, t.length),
    tracker_false_positives: t.reduce((s, r) => s + r.fp.length, 0),
    tracker_misses: t.reduce((s, r) => s + r.fn.length, 0),
    memory_importance_within_1: pct(mOk, m.length),
    recall_top1_by_score: pct(rOk, rc.length),
    recall_top1_by_choice: pct(rcOk, rc.length),
    calls: stats.calls,
    errors: stats.errors.length,
    latency_ms: { p50: q(0.5), p90: q(0.9), max: ms.at(-1) ?? null },
    input_tokens: stats.tokens,
    cost_reported: stats.cost,
    model: stats.model ?? null,
  };
}

async function prompt(question, hidden = false) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => rl.output.write(s.startsWith(question) ? s : s.replace(/[^\r\n]/g, '*'));
  const answer = await new Promise((res) => rl.question(question, res));
  rl.close();
  if (hidden) process.stdout.write('\n');
  return answer.trim();
}

async function main() {
  let id = arg('provider', process.env.JEV_PROVIDER);
  if (!id) {
    console.log('Where is your Jev access?');
    Object.entries(PROVIDERS).forEach(([k, p], i) => console.log(`  ${i + 1}. ${p.label} (${k})`));
    console.log('  5. Another address (custom)');
    const n = await prompt('Pick 1-5: ');
    id = [...Object.keys(PROVIDERS), 'custom'][Number(n) - 1] ?? 'openrouter';
  }
  let cfg = PROVIDERS[id];
  if (!cfg) {
    const url = arg('url') ?? (await prompt('Decisions endpoint URL: '));
    const model = arg('model') ?? (await prompt('Model id: '));
    cfg = { url, model, label: 'custom' };
  }
  if (arg('model')) cfg = { ...cfg, model: arg('model') };
  if (arg('url')) cfg = { ...cfg, url: arg('url') };
  const key = process.env.JEV_KEY || (await prompt(`${cfg.label} API key (hidden): `, true));
  if (!key) throw new Error('No key given.');
  const repeat = Math.max(1, Number(arg('repeat', '1')) || 1);
  console.log(`\nJev bench: ${cfg.label}, ${cfg.url}, model ${cfg.model}, repeat ${repeat}`);

  const out = await bench(cfg, key, repeat);
  const sum = summary(out);
  console.log('\nSummary');
  for (const [k, v] of Object.entries(sum)) console.log(`  ${k}: ${typeof v === 'object' && v ? JSON.stringify(v) : v}`);
  const file = arg('out', 'jev-bench-report.json');
  writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), provider: { label: cfg.label, url: cfg.url, model: cfg.model }, summary: sum, errors: stats.errors, results: out }, null, 2));
  console.log(`\nReport written to ${file} (no key inside).`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
