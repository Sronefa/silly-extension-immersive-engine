// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';

type D = Record<string, unknown>;

const inn = { name: 'The Crooked Mug', kind: 'inn', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'A low inn by the north road.' };

const DELTAS: Record<string, D> = {
  open: { activity: 'talk', minutes: 5, location: inn },
  told: { activity: 'talk', minutes: 3, geography: [{ place: 'Velmar', from: null, direction: 'e', km: 30, by: 'road', walled: true, howKnown: 'told', teller: 'the innkeeper' }] },
  leave: { activity: 'walk', minutes: 5, travel: { setOff: 'Velmar' } },
  // The narrator claims hours went by; during a journey the engine owns the clock.
  walked: { activity: 'walk', minutes: 300 },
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
    return '{}';
  };
  return host;
}

async function turn(host: FakeHost, app: EngineApp, player: string, reply: string): Promise<string> {
  host.send(player);
  await host.interceptor!([], 8192, () => {}, 'normal');
  const outcome = host.prompts.get('outcome')?.text ?? '';
  host.receive(reply);
  host.emit('generation-ended');
  await app.idle();
  return outcome;
}

describe('Phase 6 exit: journeys walk in engine beats inside the chat', () => {
  it('a told place becomes a journey; each turn is one beat the narrator must follow, and a swipe keeps it', async () => {
    const host = setup();
    host.openChat('c-travel');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    host.receive('Rain drums on the shutters of the inn. ⟦d:open⟧');
    await app.idle();
    await turn(host, app, 'Where is Velmar?', '"A day east along the road," the innkeeper says. ⟦d:told⟧');
    const w0 = app.world.value!;
    const vel = Object.values(w0.geo.sites).find((s) => w0.places[s.placeId]?.name === 'Velmar')!;
    expect(vel.known.level).toBe('told');

    await turn(host, app, 'Then I set off for Velmar.', 'You shoulder your pack and step out onto the road. ⟦d:leave⟧');
    expect(app.world.value!.travel.journey).toMatchObject({ to: vel.placeId });

    // Mild weather: a live rain front could stop the beat early (seed-dependent).
    app.act([{ type: 'travel.set', payload: { beat: 60 } }, { type: 'weather.set', payload: { mode: 'mild' } }]);
    expect(app.world.value!.weather.mode).toBe('mild');
    const before = app.world.value!.clock.seconds;
    const o = await turn(host, app, 'I walk on.', 'The road winds east through wet fields. ⟦d:walked⟧');
    expect(o).toMatch(/\[Travel, already decided by the engine/);
    expect(o).toMatch(/about 60 minutes/);
    const w1 = app.world.value!;
    // The beat set the clock (one hour), not the narrator's five hours.
    expect(w1.clock.seconds - before).toBe(3600);
    const km = w1.travel.journey!.km;
    expect(km).toBeGreaterThan(2);

    // Swipe the reply: the same stretch is told again and the state lands the same.
    const replyId = host.getChat().length - 1;
    await host.regenerate(replyId);
    expect(host.prompts.get('outcome')?.text).toBe(o);
    host.finishSwipe(replyId, 'Mud sucks at your boots. ⟦d:walked⟧');
    host.emit('generation-ended');
    await app.idle();
    expect(app.world.value!.clock.seconds - before).toBe(3600);
    expect(app.world.value!.travel.journey!.km).toBeCloseTo(km, 6);

    // Asking to stop gives no beat.
    const stop = await turn(host, app, 'Let us stop here and rest a moment.', 'You sit on a milestone. ⟦d:none⟧');
    expect(stop).not.toMatch(/\[Travel/);
  });
});
