/**
 * Live bench for the decision model (Jev), with the engine's own questions (src/ai/jev.ts) on hand-labelled story
 * moments. Skipped unless JEV_KEY is set; needs internet. Run it with:
 *
 *   JEV_KEY=... npm run jev:bench                      (NanoGPT, typesafe/jev-latest)
 *   JEV_KEY=... JEV_URL=https://openrouter.ai JEV_MODEL=typesafe/jev-1.14 npm run jev:bench
 *
 * PowerShell: $env:JEV_KEY='...'; npm run jev:bench; Remove-Item Env:JEV_KEY
 * It prints every case and a summary, and writes jev-bench-report.json (never the key). Use it to tune the thresholds
 * at the top of src/ai/jev.ts.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateAnswers } from '../../src/ai/decisions';
import type { Answers, Question } from '../../src/ai/decisions';
import { factQuestion, memoryQuestions, moduleQuestions, moveQuestions, planMove, readFact, readMemory, readMove, readRerank, rerankQuestions } from '../../src/ai/jev';
import { buildDecide, decisionsUrl, parseDecide } from '../../src/apphost/providers';
import { bladderModule } from '../../src/systems/modules/bladder';
import { spicyModule } from '../../src/systems/modules/spicy';

const KEY = process.env.JEV_KEY ?? '';
const BASE = process.env.JEV_URL ?? '';
const MODEL = process.env.JEV_MODEL ?? 'typesafe/jev-latest';
const REPEAT = Math.max(1, Number(process.env.JEV_REPEAT ?? 1) || 1);

const stats = { calls: 0, errors: [] as string[], ms: [] as number[], tokens: 0 };

async function ask<Q extends Record<string, Question>>(state: unknown, questions: Q): Promise<Answers<Q>> {
  const call = buildDecide({ baseUrl: BASE }, MODEL, state, questions);
  const t0 = performance.now();
  const res = await fetch(call.url, { method: 'POST', headers: { ...call.headers, Authorization: `Bearer ${KEY}` }, body: call.body });
  const body = await res.text();
  stats.ms.push(Math.round(performance.now() - t0));
  stats.calls++;
  if (!res.ok) {
    stats.errors.push(`${res.status}: ${body.slice(0, 200)}`);
    return {};
  }
  const r = parseDecide(body);
  stats.tokens += r.inputTokens ?? 0;
  return validateAnswers(questions, r.answers);
}

// A world just big enough for moveState: the bench passes the scene in words instead.
type Move = { scene: string; move: string; plan: 'skip' | 'direct' | 'model'; kind: string; skill?: string; diff?: number; heldOut?: boolean };
const MOVES: Move[] = [
  { scene: 'Tavern, evening. The innkeeper Maren wipes the counter.', move: 'I sit down at the bar and order an ale.', plan: 'skip', kind: 'none' },
  { scene: 'Village square, noon. A spice merchant asks 12 silver for a pouch of saffron.', move: '"Twelve? For that? I\'ll give you seven, and not a copper more."', plan: 'model', kind: 'social', skill: 'haggling', diff: 2 },
  { scene: "Night, the back wall of the reeve's house. Wet stones, a window ten feet up.", move: 'I try to climb up to the open window without making noise.', plan: 'direct', kind: 'check', skill: 'climbing', diff: 3 },
  { scene: 'A bandit lunges at you on the forest road, rusty sword raised.', move: 'I parry with my shield and slash back at his arm.', plan: 'direct', kind: 'fight', skill: 'shields' },
  { scene: 'Your companion Tobin is bleeding from a deep cut in his thigh.', move: 'I press a cloth on the wound and tie it off above the cut.', plan: 'direct', kind: 'check', skill: 'medicine', diff: 2 },
  { scene: 'The guard captain blocks the gate: "No one leaves after curfew."', move: '"I\'m the baron\'s courier. Step aside or explain the delay to him yourself."', plan: 'model', kind: 'social', skill: 'deception', diff: 3 },
  { scene: 'Dark cellar, you hold a little mana in your palm.', move: 'I cast a small light to see the stairs.', plan: 'model', kind: 'spell' },
  { scene: 'Camp by the river. You have a fresh trout, salt and wild garlic.', move: 'I clean the trout and cook it slowly over the coals with the garlic.', plan: 'model', kind: 'minigame' },
  { scene: "Market crowd. A fat purse hangs from a noble's belt.", move: 'I brush past him and try to lift the purse.', plan: 'model', kind: 'minigame' },
  { scene: "The blacksmith's daughter Ilse laughs at your joke.", move: '"So, what does a smith\'s daughter do for fun around here?"', plan: 'skip', kind: 'none' },
  { scene: "A locked iron chest, a good lock, in the merchant's study.", move: 'I kneel and work the lock with my picks.', plan: 'model', kind: 'minigame' },
  { scene: 'A drunk sailor shoves you in the tavern and raises his fists.', move: 'I punch him in the jaw.', plan: 'direct', kind: 'fight', skill: 'unarmed' },
  // Held out: written after the questions were worded.
  { scene: 'Morning at the well. Children play with a hoop.', move: 'I fill my waterskin and wave to the children.', plan: 'skip', kind: 'none', heldOut: true },
  { scene: 'A flooded ford, waist-deep and fast after the rain.', move: 'I wade across, holding my pack over my head.', plan: 'direct', kind: 'check', skill: 'swimming', diff: 3, heldOut: true },
  { scene: 'The stable. A skittish mare stamps and rolls her eyes.', move: 'I speak softly and stroke her neck to calm her down before saddling.', plan: 'direct', kind: 'check', skill: 'animals', diff: 1, heldOut: true },
  { scene: 'The widow Hale refuses to sell you her late husband\'s map.', move: '"He would have wanted it used. I will bring back word of where he fell, I swear it."', plan: 'model', kind: 'social', heldOut: true },
  { scene: 'Your room at the inn, late.', move: 'I take off my boots and go to sleep.', plan: 'skip', kind: 'none', heldOut: true },
  { scene: 'Two guards talk by the brazier around the corner.', move: 'I creep closer in the shadows to hear what they say.', plan: 'model', kind: 'minigame', heldOut: true },
];

const MODULE_CASES: { text: string; want: string[] }[] = [
  { text: 'Ilse pulls you into the hayloft and starts unlacing your shirt, breathing fast.', want: ['spicy'] },
  { text: 'After three mugs of cider you shift on the bench, legs crossed, eyeing the back door.', want: ['bladder'] },
  { text: 'You ask the innkeeper where the privy is.', want: ['bladder'] },
  { text: 'Mira tells you about her late husband, how much she loved him.', want: [] },
  { text: 'The merchant counts your coins and hands over the rope.', want: [] },
  { text: 'She kisses you slowly, her fingers in your hair, and draws you toward the bed.', want: ['spicy'] },
];

const MEMORY: { text: string; level: number }[] = [
  { text: 'Player: "Nice weather today." Maren: "Aye, good for the hay."', level: 0 },
  { text: 'Maren mentions her ale comes from the brewer in Millbrook.', level: 1 },
  { text: 'Tobin admits he owes forty silver to the Greyhand gang and they gave him until the new moon.', level: 3 },
  { text: "The reeve's guards drag Tobin out and hang him in the square while you watch.", level: 4 },
  { text: 'You buy a loaf of bread for two coppers.', level: 0 },
  { text: 'Ilse tells you, in secret, that her father forges blades for smugglers at night.', level: 3 },
  { text: 'The old hermit says the bridge north washed out last spring and travellers now use the ford.', level: 2 },
  { text: 'You swear before the shrine of the Hearth Mother to avenge your sister.', level: 4 },
];

const FACTS: { held: string[]; fact: string; want: 'add' | 'same_1' | 'changes_1' | 'same_2' | 'changes_2' }[] = [
  { held: ['Tobin owes forty silver to the Greyhand gang.'], fact: 'Tobin paid the Greyhands everything he owed.', want: 'changes_1' },
  { held: ['Tobin owes forty silver to the Greyhand gang.'], fact: 'Tobin is in debt to the Greyhands for forty silver.', want: 'same_1' },
  { held: ['Tobin owes forty silver to the Greyhand gang.', 'Tobin hides in the old mill.'], fact: 'Tobin has a sister in Velmar.', want: 'add' },
  { held: ['Ilse is unmarried.', "Ilse's father is a smith."], fact: 'Ilse is betrothed to the miller\'s son.', want: 'changes_1' },
  { held: ['The bridge north is open.', 'The ford is dangerous in spring.'], fact: 'The north bridge washed out in the spring flood.', want: 'changes_1' },
  { held: ['Maren runs the Crooked Mug.', 'Maren buys ale from Millbrook.'], fact: 'Maren gets her ale from the Millbrook brewer.', want: 'same_2' },
];

const RECALL = [
  { scene: "You meet the Greyhand gang's collector in an alley. He asks where Tobin is hiding.", memories: ['Tobin owes forty silver to the Greyhand gang, due at the new moon.', "Maren's ale comes from Millbrook.", 'The bridge north washed out last spring.', "Ilse's father forges blades for smugglers."], best: 0 },
  { scene: 'You need to cross the river going north before nightfall.', memories: ['You bought bread for two coppers.', 'The bridge north washed out; travellers use the ford.', 'Tobin owes money to the Greyhands.', 'You swore to avenge your sister.'], best: 1 },
  { scene: 'A smuggler at the docks shows you a fine unmarked sword and grins.', memories: ['Maren mentions the good hay weather.', 'The reeve hanged Tobin in the square.', "Ilse's father forges blades for smugglers at night.", 'The hermit lives by the ford.'], best: 2 },
  { scene: 'You finally stand face to face with the man who killed your sister.', memories: ['Ale from Millbrook.', "Tobin's debt to the Greyhands.", 'The ford north.', "Your vow at the Hearth Mother's shrine to avenge your sister."], best: 3 },
];

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : 'n/a');

describe.skipIf(!KEY)('Jev live bench (the engine questions)', () => {
  it('answers the engine questions well enough to drive the decider slot', { timeout: 600_000 }, async () => {
    console.log(`Jev bench: ${decisionsUrl({ baseUrl: BASE })}, model ${MODEL}, repeat ${REPEAT}`);
    const report: Record<string, unknown[]> = { moves: [], modules: [], memory: [], facts: [], recall: [] };
    const mq = moveQuestions();
    for (const c of MOVES)
      for (let r = 0; r < REPEAT; r++) {
        const a = await ask({ place: c.scene, story_just_before: c.scene, player_move: c.move }, mq);
        const read = readMove(a);
        const plan = planMove(read, c.move).use;
        const row = { move: c.move, heldOut: !!c.heldOut, wantPlan: c.plan, plan, wantKind: c.kind, kind: read?.kind, kindConf: read?.kindConf, wantSkill: c.skill, skill: read?.skill, skillConf: read?.skillConf, wantDiff: c.diff, diff: read?.difficulty, rawDiff: a.difficulty?.score, game: read?.game };
        report.moves!.push(row);
        console.log(`${plan === c.plan && read?.kind === c.kind ? 'ok  ' : 'MISS'} ${c.heldOut ? '[held out] ' : ''}${c.move.slice(0, 50)} -> ${read?.kind} (${read?.kindConf?.toFixed(2)}) plan ${plan}/${c.plan} skill ${read?.skill}${c.skill ? `/${c.skill}` : ''} diff ${read?.difficulty}${c.diff !== undefined ? `/${['trivial', 'easy', 'normal', 'hard', 'extreme'][c.diff]}` : ''} game ${read?.game}`);
      }
    const asks = { bladder: bladderModule.ask!, spicy: spicyModule.ask! };
    for (const c of MODULE_CASES)
      for (let r = 0; r < REPEAT; r++) {
        const a = await ask(c.text, moduleQuestions(asks));
        const woke = Object.keys(asks).filter((k) => (a[k]?.p ?? 0) >= 0.6);
        report.modules!.push({ text: c.text, want: c.want, woke, p: Object.fromEntries(Object.keys(asks).map((k) => [k, a[k]?.p])) });
        console.log(`${woke.join() === c.want.join() ? 'ok  ' : 'MISS'} trackers [${woke}] want [${c.want}] ${c.text.slice(0, 50)}`);
      }
    for (const c of MEMORY)
      for (let r = 0; r < REPEAT; r++) {
        const m = readMemory(await ask({ narrator: c.text }, memoryQuestions()));
        report.memory!.push({ text: c.text, want: c.level, got: m.importance });
        console.log(`${m.importance !== null && Math.abs(m.importance / 2.5 - c.level) <= 1 ? 'ok  ' : 'MISS'} importance ${m.importance}/10 want level ${c.level} ${c.text.slice(0, 50)}`);
      }
    for (const c of FACTS)
      for (let r = 0; r < REPEAT; r++) {
        const held = c.held.map((text, i) => ({ id: `f${i + 1}`, text }));
        const a = await ask({ held_facts_are_listed_in_each_question: true }, { f0: factQuestion(c.fact, held) });
        const v = readFact(a.f0, held);
        report.facts!.push({ fact: c.fact, want: c.want, got: a.f0?.choice, conf: a.f0?.confidence, verdict: v });
        console.log(`${a.f0?.choice === c.want ? 'ok  ' : 'MISS'} fact ${a.f0?.choice} (${a.f0?.confidence?.toFixed(2)}) want ${c.want}: ${c.fact}`);
      }
    for (const c of RECALL)
      for (let r = 0; r < REPEAT; r++) {
        const rel = readRerank(await ask({ scene: c.scene }, rerankQuestions(c.memories.map((text) => ({ text })))), c.memories.length);
        const top = rel.indexOf(Math.max(...rel.map((x) => x ?? -1)));
        report.recall!.push({ scene: c.scene, want: c.best, top, rel });
        console.log(`${top === c.best ? 'ok  ' : 'MISS'} recall top m${top} want m${c.best}`);
      }

    const mv = report.moves as { plan: string; wantPlan: string; kind?: string; wantKind: string; skill?: string; wantSkill?: string; diff?: string; wantDiff?: number; heldOut: boolean }[];
    const D = ['trivial', 'easy', 'normal', 'hard', 'extreme'];
    const withDiff = mv.filter((r) => r.wantDiff !== undefined && r.diff);
    const ms = [...stats.ms].sort((a, b) => a - b);
    const summary = {
      move_kind: pct(mv.filter((r) => r.kind === r.wantKind).length, mv.length),
      move_plan: pct(mv.filter((r) => r.plan === r.wantPlan).length, mv.length),
      move_plan_held_out: pct(mv.filter((r) => r.heldOut && r.plan === r.wantPlan).length, mv.filter((r) => r.heldOut).length),
      wrong_skips: mv.filter((r) => r.plan === 'skip' && r.wantPlan !== 'skip').length,
      skill: pct(mv.filter((r) => r.wantSkill && r.skill === r.wantSkill).length, mv.filter((r) => r.wantSkill).length),
      difficulty_within_1: pct(withDiff.filter((r) => Math.abs(D.indexOf(r.diff!) - r.wantDiff!) <= 1).length, withDiff.length),
      difficulty_exact: pct(withDiff.filter((r) => D.indexOf(r.diff!) === r.wantDiff).length, withDiff.length),
      trackers: pct((report.modules as { want: string[]; woke: string[] }[]).filter((r) => r.woke.join() === r.want.join()).length, report.modules!.length),
      memory_importance_within_1: pct((report.memory as { want: number; got: number | null }[]).filter((r) => r.got !== null && Math.abs(r.got / 2.5 - r.want) <= 1).length, report.memory!.length),
      fact_verdicts: pct((report.facts as { want: string; got?: string }[]).filter((r) => r.got === r.want).length, report.facts!.length),
      recall_top1: pct((report.recall as { want: number; top: number }[]).filter((r) => r.top === r.want).length, report.recall!.length),
      calls: stats.calls,
      errors: stats.errors.length,
      latency_ms: { p50: ms[Math.floor(ms.length / 2)], p90: ms[Math.floor(ms.length * 0.9)], max: ms.at(-1) },
      input_tokens: stats.tokens,
    };
    console.log('\nSummary', JSON.stringify(summary, null, 2));
    writeFileSync('jev-bench-report.json', JSON.stringify({ when: new Date().toISOString(), url: decisionsUrl({ baseUrl: BASE }), model: MODEL, summary, errors: stats.errors, report }, null, 2));
    expect(stats.errors).toEqual([]);
    // A wrong skip loses a move's outcome: it must not happen on the bench.
    expect(summary.wrong_skips).toBe(0);
  });
});
