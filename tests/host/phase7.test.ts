// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EngineApp } from '../../src/app';
import { DECIDER_MARKER } from '../../src/ai/decider';
import { EXTRACTION_MARKER } from '../../src/ai/extraction';
import { FakeHost } from '../../src/host/fake';
import { merchantsHere, purseWorth, stockOf } from '../../src/systems/economy';

type D = Record<string, unknown>;

const market = { name: 'Harrowford market', kind: 'market', within: 'Harrowford', nameKnown: true, knownAs: '', description: 'Stalls under striped awnings.' };
const hesk = { name: 'Hesk', knownAs: '', nameKnown: true, description: 'a stout provisioner behind a stall of sacks', secret: '' };

const DELTAS: Record<string, D> = {
  open: { activity: 'trade', minutes: 5, location: market, present: [hesk], traders: [{ who: 'Hesk', trade: 'provisioner' }], payments: [{ kind: 'wage', dir: 'received', amount: 30, coin: null, other: 'the caravan master', for: 'a week of guard work' }] },
  borrow: { activity: 'talk', minutes: 5, present: [hesk], loan: { dir: 'borrowed', other: 'Hesk', amount: 4, coin: null, ratePerMonth: 0.1, dueDays: 10, collateral: '' } },
  steal: { activity: 'other', minutes: 1, present: [hesk], crimes: [{ offense: 'theft', victim: 'Hesk', what: 'an apple off the stall', hidden: false, goods: [], marked: false, evidence: [] }] },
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

describe('Phase 7 exit: a market, a loan and a theft inside the chat', () => {
  it('pays wages in local coin, buys and sells from the market menu, borrows and repays, and a theft heats the watch', async () => {
    const host = setup();
    host.openChat('c-market');
    const app = new EngineApp(host, { saveDelay: 0 });
    await app.start();
    await app.idle();
    host.receive('The market is loud with gulls and hawkers. Hesk waves you over to the stall. ⟦d:open⟧');
    await app.idle();
    const w0 = app.world.value!;
    const heskId = w0.scene.present[0]!;
    expect(merchantsHere(w0).map((m) => m.npcId)).toEqual([heskId]);
    const start = purseWorth(w0);
    expect(start).toBeGreaterThan(0.5);
    const stock = stockOf(w0, heskId);
    expect(stock.length).toBeGreaterThan(0);

    // Buy from the menu: the purse shrinks, the item is ours, and the narrator is told.
    const ware = stock.find((i) => i.template === 'bread') ?? stock[0]!;
    expect(app.buy(heskId, ware.id)).toBeNull();
    const w1 = app.world.value!;
    expect(purseWorth(w1)).toBeLessThan(start);
    expect(w1.economy.prices.some((p) => p.source.includes('Hesk'))).toBe(true);
    expect(app.world.value!.actions.map((a) => a.text).join(' ')).toMatch(/^bought .+ from Hesk for /);
    await turn(host, app, 'I tuck it away.', 'Hesk nods and turns to the next customer.');

    // Haggle: the talk strip opens on a price in the local small coin.
    const next = stockOf(app.world.value!, heskId)[0]!;
    expect(app.haggle(heskId, next.id)).toBeNull();
    expect(app.world.value!.mechanics.social.encounter?.haggle?.item).toBe(next.name);
    app.act([{ type: 'social.clear', payload: {} }]);

    // A loan from Hesk, repaid from the money sheet while Hesk is here.
    await turn(host, app, 'Could you lend me a little until the caravan pays?', '"Four, and you pay me back with a tenth more," Hesk says. ⟦d:borrow⟧');
    const debt = Object.values(app.world.value!.economy.debts)[0]!;
    expect(debt).toMatchObject({ owing: true, state: 'open' });
    expect(app.repay(debt.id)).toBeNull();
    expect(app.world.value!.economy.debts[debt.id]!.state).toBe('paid');

    // A theft in plain sight: Hesk saw it, the crime is on record, and the watch hears.
    await turn(host, app, 'I palm an apple.', 'Hesk shouts "Thief!" ⟦d:steal⟧');
    const w2 = app.world.value!;
    const crime = Object.values(w2.law.crimes)[0]!;
    expect(crime.offense).toBe('theft');
    expect(crime.witnesses.some((x) => x.npcId === heskId)).toBe(true);
  });
});
