// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { DIRECTOR_MARKER } from '../../src/ai/director';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';
import { defaultRoutine } from '../../src/systems/life/engine';
import { moodOf } from '../../src/systems/life/mood';

type D = Record<string, unknown>;

const mug = { name: 'The Crooked Mug', kind: 'inn', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A low inn by the east road.' };
const mira = { name: 'Mira', knownAs: '', nameKnown: true, description: 'a red-haired barmaid', secret: '' };
const tobin = { name: 'Tobin', knownAs: '', nameKnown: true, description: 'Mira’s brother, a carter', secret: '' };

const DELTAS: Record<string, D> = {
  open: { activity: 'talk', minutes: 5, location: mug, present: [mira, tobin], tension: 'calm' },
  settle: {
    activity: 'talk',
    minutes: 15,
    present: [mira],
    home: { event: 'moved in', place: 'The Crooked Mug', tenure: 'lodging', bed: 1, lock: 1, hearth: false },
    job: { event: 'hired', title: 'serving girl', employer: 'Mira', place: 'The Crooked Mug', days: 'every day', hours: '8 to 16', wage: null, coin: null, per: 'day' },
    moodlets: [{ who: 'player', feeling: 'glad to have a roof and work', strength: 2, hours: 48 }],
    ambitions: [{ who: 'player', wants: 'to save enough for a cottage', kind: 'home', status: 'open' }],
  },
};

function setup() {
  const host = new FakeHost();
  host.names = { user: 'Ari', character: 'Narrator' };
  host.responder = (req) => {
    if (req.prompt.startsWith(EXTRACTION_MARKER)) {
      const keys = [...req.prompt.matchAll(/⟦d:([^⟧]+)⟧/g)].map((m) => m[1]!);
      return JSON.stringify(DELTAS[keys[keys.length - 1] ?? ''] ?? {});
    }
    if (req.prompt.startsWith(DECIDER_MARKER)) return JSON.stringify({ kind: 'none' });
    if (req.prompt.startsWith(DIRECTOR_MARKER)) return JSON.stringify({ events: [] });
    return '{}';
  };
  return host;
}

async function turn(host: FakeHost, app: EngineApp, player: string, reply: string): Promise<void> {
  host.send(player);
  await host.interceptor!([], 8192, () => {}, 'normal');
  host.receive(reply);
  host.emit('generation-ended');
  await app.idle();
}

describe('Phase 9 exit: an everyday life that runs on its own', () => {
  it('takes a lodging and work from the story, lives a routine week, writes a letter that travels, and keeps it all on a swipe', async () => {
    const host = setup();
    host.openChat('c-life');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    host.receive('The Crooked Mug is warm and smoky. Mira and her brother Tobin argue by the hearth. ⟦d:open⟧');
    await app.idle();

    // The story settles a lodging, a job, a feeling and a life goal.
    await turn(host, app, 'Could I lodge and work here?', 'Mira nods. "A cot upstairs, and you serve from eight." Tobin heads off up the north road. ⟦d:settle⟧');
    let w = app.world.value!;
    expect(w.life.home).toMatchObject({ name: 'The Crooked Mug', tenure: 'lodging' });
    const job = Object.values(w.life.jobs)[0]!;
    expect(job).toMatchObject({ title: 'serving girl', status: 'employed', from: 8, to: 16 });
    expect(job.wageSg).toBeGreaterThan(0);
    expect(moodOf(w, 'player')).toBeGreaterThan(0);
    const goal = Object.values(w.life.ambitions).find((a) => a.subject === 'player')!;
    expect(goal.text).toMatch(/cottage/);
    expect(goal.threadId && w.threads.list[goal.threadId]).toBeTruthy();
    expect(app.promptText()).toMatch(/Works as serving girl for Mira/);
    expect(app.promptText()).toMatch(/Home \(a lodging\): The Crooked Mug/);

    // A routine built around the shift; a week passes on its own.
    expect(app.setRoutine(defaultRoutine(w), true)).toBeNull();
    expect(app.storeFood('nothing')).toBe('That is not food.');
    expect(app.world.value!.life.routine.on).toBe(true);

    // A letter to Tobin, who is away now.
    const tobinId = Object.values(w.npcs).find((n) => n.name === 'Tobin')!.id;
    expect(app.sendLetter(tobinId, 'Dear Tobin, I have work at the Mug now. Write when you reach Velmar.', 'carrier')).toBeNull();
    w = app.world.value!;
    const letter = Object.values(w.life.letters)[0]!;
    expect(letter).toMatchObject({ state: 'travelling', toPlayer: false });
    expect(letter.arriveAt).toBeGreaterThan(w.clock.seconds); // he was last seen here, so a carrier takes half a day

    const start = w.clock.seconds;
    const res = app.waitFor(24 * 7, true);
    expect(res.error).toBeNull();
    // The pantry of a lodging starts bare, so hunger ends the week early: a wait never starves you.
    expect(res.reason).toMatch(/hungry/);
    w = app.world.value!;
    expect(w.clock.seconds - start).toBe(res.seconds);
    expect(res.seconds).toBeGreaterThan(86400);
    const after = w.life.jobs[job.id]!;
    expect(after.shifts).toBeGreaterThan(0);
    expect(after.owedSg + after.readySg).toBeGreaterThan(0);
    expect(w.body.status).not.toBe('dead');
    if (res.seconds >= 86400) expect(w.life.letters[letter.id]!.state).not.toBe('travelling');

    // The wait is anchored to the latest reply: a swipe-back keeps it.
    const lastId = host.getChat().length - 1;
    const clock = w.clock.seconds;
    host.swipe(lastId, host.getChat()[lastId]!.text);
    await app.idle();
    expect(app.world.value!.clock.seconds).toBe(clock);
    expect(app.world.value!.life.jobs[job.id]!.shifts).toBe(after.shifts);

    // Leaving the lodging and the job.
    expect(app.quitJob(job.id)).toBeNull();
    expect(app.leaveHome()).toBeNull();
    expect(app.world.value!.life.home).toBeNull();
    expect(app.world.value!.life.jobs[job.id]!.status).toBe('quit');
  });
});
