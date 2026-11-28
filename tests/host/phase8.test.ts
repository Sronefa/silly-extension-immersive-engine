// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { DIRECTOR_MARKER } from '../../src/ai/director';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';

type D = Record<string, unknown>;

const mug = { name: 'The Crooked Mug', kind: 'inn', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A low inn by the east road.' };
const mira = { name: 'Mira', knownAs: '', nameKnown: true, description: 'a red-haired barmaid', secret: '' };
const brother = { title: "Mira's missing brother", goal: 'Find Tobin, who never came back from the north road', origin: 'request', giver: 'Mira', deadlineDays: 10, deadlineText: 'the search parties stop', reward: 'a room all winter' };

const DELTAS: Record<string, D> = {
  open: { activity: 'talk', minutes: 5, location: mug, present: [mira], tension: 'calm' },
  ask: { activity: 'talk', minutes: 10, present: [mira], threads: [brother], tensions: [{ text: 'the men Tobin rode with were seen with smugglers', who: 'the smugglers', theme: 'crime', strength: 2 }] },
  sleep: { activity: 'sleep', minutes: 720, present: [] },
  breakfast: { activity: 'meal', minutes: 30, present: [mira], threads: [{ title: "Mira's missing brother", fact: 'A letter from Tobin came from Velmar', lead: 'Ask at the Velmar caravan yard' }] },
  found: { activity: 'talk', minutes: 20, present: [mira], threads: [{ title: "Mira's missing brother", status: 'done', epilogue: 'Tobin came home thin but alive.' }] },
};

function setup() {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  const calls = { director: 0, prompts: [] as string[] };
  host.responder = (req) => {
    if (req.prompt.startsWith(EXTRACTION_MARKER)) {
      const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
      return JSON.stringify(DELTAS[keys[keys.length - 1] ?? ''] ?? {});
    }
    if (req.prompt.startsWith(DECIDER_MARKER)) return JSON.stringify({ kind: 'none' });
    if (req.prompt.startsWith(DIRECTOR_MARKER)) {
      calls.director++;
      calls.prompts.push(req.prompt);
      const thread = /- (thread:[^:\s]+):/.exec(req.prompt)?.[1] ?? 'none';
      return JSON.stringify({
        events: [
          { text: 'A carter from the north road stops at the Mug with news of a caravan that never arrived.', causes: [thread], chain: ['the caravan Tobin rode with is overdue', 'carters talk at inns'], kind: 'event', theme: 'mystery', darkness: 0.2, plausibility: 0.9, coincidence: false, signs: [], inDays: 0 },
          { text: 'A meteor strikes the inn.', causes: ['the sky'], chain: [], kind: 'event', theme: 'danger', darkness: 0.9, plausibility: 0.9 },
        ],
      });
    }
    return '{}';
  };
  return { host, calls };
}

async function turn(host: FakeHost, app: EngineApp, player: string, reply: string): Promise<string> {
  host.send(player);
  await host.interceptor!([], 8192, () => {}, 'normal');
  const state = host.prompts.get('state')?.text ?? '';
  host.receive(reply);
  host.emit('generation-ended');
  await app.idle();
  return state;
}

describe('Phase 8 exit: a thread taken up, the director pushing it through the world, and a light closing', () => {
  it('opens a thread, lets a grounded event through (and refuses one with no cause), replays it on a swipe back, and closes it into the chronicle', async () => {
    const { host, calls } = setup();
    host.openChat('c-story');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    host.receive('The Crooked Mug is warm and smoky. Mira wipes the counter. ⟦d:open⟧');
    await app.idle();

    // Mira asks: a thread opens with her as the giver, a deadline in words, and a tension for the director.
    await turn(host, app, 'What troubles you, Mira?', '"My brother Tobin never came back from the north road. Find him, and you have a room all winter." ⟦d:ask⟧');
    let w = app.world.value!;
    const t = Object.values(w.threads.list)[0]!;
    expect(t).toMatchObject({ title: "Mira's missing brother", status: 'active' });
    expect(t.giver?.name).toBe('Mira');
    expect(w.director.pressures[0]).toMatchObject({ theme: 'crime' });
    expect(app.promptText()).toMatch(/Thread "Mira's missing brother": Find Tobin.*deadline in (9|10) days \(the search parties stop\)/);
    expect(calls.director).toBe(0); // not due yet

    // The player wants things to happen; the night passes and the director weighs the world once.
    expect(app.setDirector({ frequency: 1 })).toBeNull();
    await turn(host, app, 'I sleep until morning.', 'You sleep deeply under the eaves. ⟦d:sleep⟧');
    expect(calls.director).toBe(1);
    expect(calls.prompts[0]).toMatch(/thread:th-mira-s-missing-brother/);
    expect(calls.prompts[0]).toMatch(/the men Tobin rode with were seen with smugglers/);
    w = app.world.value!;
    const beat = w.director.beats.find((b) => b.kind === 'event')!;
    expect(beat.text).toMatch(/A carter from the north road/);
    expect(beat.cause).toEqual(["Ari is working on \"Mira's missing brother\": Find Tobin, who never came back from the north road", 'the caravan Tobin rode with is overdue', 'carters talk at inns']);
    expect(w.director.log.some((l) => l.kind === 'refused' && l.text === 'A meteor strikes the inn.')).toBe(true);

    // A new swipe is a new night: the director looks again. Swiping back replays the first choice from the cache.
    const sleepId = host.getChat().length - 1;
    const first = host.getChat()[sleepId]!.text;
    await host.regenerate(sleepId);
    host.finishSwipe(sleepId, 'You sleep fitfully; the wind rattles the shutters. ⟦d:sleep⟧');
    host.emit('generation-ended');
    await app.idle();
    expect(calls.director).toBe(2);
    host.swipe(sleepId, first);
    await app.idle();
    expect(calls.director).toBe(2);
    expect(app.world.value!.director.beats.find((b) => b.kind === 'event')).toEqual(beat);

    // The narrator is told the event with the next reply, once.
    const told = await turn(host, app, 'I go down for breakfast.', 'A mud-spattered carter is talking loudly at the counter. ⟦d:breakfast⟧');
    expect(told).toMatch(/\[Director: let this happen in this reply, grounded in what came before: A carter from the north road/);
    w = app.world.value!;
    expect(w.director.beats.find((b) => b.id === beat.id)!.told).toBe(true);
    expect(app.promptText()).not.toMatch(/A carter from the north road/);
    expect(w.threads.list[t.id]!.leads[0]!.text).toBe('Ask at the Velmar caravan yard');

    // Own notes on the thread.
    expect(app.threadNote(t.id, 'Velmar first, then the north road.')).toBeNull();
    expect(app.world.value!.threads.list[t.id]!.notes).toBe('Velmar first, then the north road.');

    // It ends: a light closing, told once, then kept in the chronicle.
    await turn(host, app, 'I bring Tobin home.', 'Mira runs into her brother\'s arms. ⟦d:found⟧');
    w = app.world.value!;
    expect(w.threads.list[t.id]).toMatchObject({ status: 'done', epilogue: 'Tobin came home thin but alive.' });
    expect(app.promptText()).toMatch(/Thread closed \(done\), touch on it lightly/);
    await turn(host, app, 'I raise a cup.', 'The common room cheers. ⟦d:none⟧');
    expect(app.promptText()).not.toMatch(/Thread closed/);
    expect(app.world.value!.threads.list[t.id]!.status).toBe('done');
  });
});
