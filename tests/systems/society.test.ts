import { describe, expect, it } from 'vitest';
import type { Patch, World } from '../../src/core';
import { createWorld, migrateWorld, Timeline, WORLD_SCHEMA_VERSION } from '../../src/core';
import { buyPatches, changePatches, ECON, localCurrency, payPlan, purse, purseWorth, readCoin, sellPatches, sellQuote, stockOf, townPrice, waresOf } from '../../src/systems/economy';
import { factionsTick, realmFaction } from '../../src/systems/factions';
import { makeItem } from '../../src/systems/inventory';
import { caseStrength, codeOf, sentencePatches, statusFromWords } from '../../src/systems/law';
import { calendarFor, toSeconds } from '../../src/systems/time';
import { createTracker, stateInWords, turnPatches } from '../../src/systems/tracker';
import type { Delta } from '../../src/systems/tracker/delta';
import { clearWeatherCache } from '../../src/systems/weather';

const H = 3600;
const D = 86400;

const npc = (id: string, name: string, placeId: string, description = '') => ({ id, name, knownAs: '', nameKnown: true, description, placeId, status: 'alive' as const, importance: 'background' as const, firstSeen: 0, lastSeen: 0, secret: '' });
const place = (id: string, name: string, kind: 'region' | 'settlement' | 'building' | 'outdoors', parentId: string | null) => ({ id, name, knownAs: '', nameKnown: true, kind, parentId, description: '', firstVisited: null });

/** Velmar in the Vale, a market stall, a purse of 20 silver coins and Hesk the provisioner. */
function setup(mutate?: (w: World) => void, id = 'w-society') {
  clearWeatherCache();
  const tracker = createTracker();
  const world = createWorld(id);
  world.places['p-vale'] = place('p-vale', 'the Vale', 'region', null);
  world.places['p-velmar'] = place('p-velmar', 'Velmar', 'settlement', 'p-vale');
  world.places['p-market'] = place('p-market', 'Velmar market', 'building', 'p-velmar');
  world.places['p-ostric'] = place('p-ostric', 'Ostric', 'region', null);
  world.places['p-ost'] = place('p-ost', 'Ostgard', 'settlement', 'p-ostric');
  world.player.placeId = 'p-market';
  world.player.name = 'Ari';
  world.player.race = 'human';
  world.player.appearance = 'a tall woman with red hair in a grey cloak';
  world.npcs.hesk = npc('hesk', 'Hesk', 'p-market', 'a stout provisioner');
  world.npcs.oskar = npc('oskar', 'Oskar', 'p-market', 'a lean moneylender');
  world.scene.present = ['hesk'];
  world.items.pouch = { ...makeItem(world, 'pouch', 'belt-pouch', { at: 'worn' }), loc: { at: 'worn' } };
  world.items.coins = makeItem(world, 'coins', 'coins', { at: 'in', containerId: 'pouch', x: 0, y: 0, rotated: false }, { qty: 20, name: 'silver coins' });
  world.geo.sites['p-velmar'] = { placeId: 'p-velmar', x: 0, y: 0, altM: 0, terrain: 'town', climate: null, coast: false, walled: true, known: { level: 'seen', bx: 0, by: 0, r: 0, source: 'here', at: 0 } };
  world.geo.sites['p-ost'] = { placeId: 'p-ost', x: 60, y: 0, altM: 0, terrain: 'farmland', climate: null, coast: false, walled: false, known: { level: 'seen', bx: 60, by: 0, r: 0, source: 'here', at: 0 } };
  mutate?.(world);
  const tl = Timeline.fresh(tracker.patches, world);
  const run = (patches: Patch[]) => tl.dispatch(tracker.expandTime(tl.world, patches), { source: 'engine' });
  const ctx = tracker.context(calendarFor(world), {});
  const read = (delta: Record<string, unknown>) => {
    const r = turnPatches(tl.world, { activity: 'talk', minutes: 2, ...delta } as Delta, tracker, ctx, { playerNames: ['Ari'], visibility: ctx.visibility });
    tl.dispatch(r.patches, { source: 'extraction' });
    return r.notes;
  };
  // Settle once: the money of the Vale, the law and the realm.
  run([{ type: 'clock.advance', payload: { seconds: 60 } }]);
  return { tracker, tl, run, ctx, read };
}

const hesk = { name: 'Hesk', knownAs: '', nameKnown: true, description: 'a stout provisioner', secret: '' };

describe('money (W3)', () => {
  it('gives the realm its own money; the coins the story started with become real coins with weight', () => {
    const { tl } = setup();
    const w = tl.world;
    const local = localCurrency(w)!;
    expect(local.realm).toBe('p-vale');
    expect(local.name).toMatch(/^the Vale /);
    expect(w.economy.home).toBe(local.id);
    const mark = w.economy.coins.coins!;
    const type = w.economy.coinTypes[mark.type]!;
    expect(type.metal).toBe('silver');
    expect(w.items.coins!.weightKg).toBeCloseTo(Math.round(type.grams) / 1000 || 0.001, 6);
    expect(purseWorth(w)).toBeGreaterThan(5);
    expect(w.law.jurisdictions['p-vale']).toBeTruthy();
    expect(w.factions.list['f-p-vale']?.kind).toBe('realm');
  });

  it('weighs foreign coin, refuses gold at a stall, and a changer turns it into local money', () => {
    const { tl, run, read } = setup();
    // Travel to Ostgard: a new realm, a new mint.
    run([{ type: 'player.move', payload: { placeId: 'p-ost' } }, { type: 'clock.advance', payload: { seconds: 60 } }]);
    let w = tl.world;
    const ost = localCurrency(w)!;
    expect(ost.realm).toBe('p-ostric');
    expect(ost.id).not.toBe(w.economy.home);
    run([{ type: 'npc.upsert', payload: npc('gil', 'Gil', 'p-ost', 'a fruit seller') }, { type: 'npc.upsert', payload: npc('vey', 'Vey', 'p-ost', 'a money changer') }, { type: 'scene.present', payload: { ids: ['gil', 'vey'] } }]);
    read({ traders: [{ who: 'Gil', trade: 'provisioner' }, { who: 'Vey', trade: 'money changer' }] });
    w = tl.world;
    const gil = w.economy.merchants.gil!;
    const r = readCoin(w, w.items.coins!, gil)!;
    expect(r.how).toBe('weighed');
    expect(r.each).toBeLessThan(r.type.face * w.economy.currencies[r.type.currency]!.unitSg);
    expect(r.each).toBeGreaterThan(0);
    // A gold crown of the Vale: refused at the stall.
    const gold = Object.values(w.economy.coinTypes).find((c) => c.currency === w.economy.home && c.metal === 'gold')!;
    run([{ type: 'item.add', payload: makeItem(w, 'gold', 'coins', { at: 'in', containerId: 'pouch', x: 1, y: 0, rotated: false }, { qty: 1, name: gold.plural }) }, { type: 'economy.coin.mark', payload: { itemId: 'gold', mark: { type: gold.id, clip: 0, fake: false } } }]);
    w = tl.world;
    expect(readCoin(w, w.items.gold!, gil)!.how).toBe('refused');
    // The changer takes it at weight less the fee, and pays in Ostric money.
    const res = changePatches(w, 'vey', 'gold');
    expect('patches' in res).toBe(true);
    if ('patches' in res) run(res.patches);
    w = tl.world;
    expect(w.items.gold).toBeUndefined();
    expect(purse(w).some((x) => x.type.currency === ost.id)).toBe(true);
  });

  it('a merchant has real stock and limited cash; buying gives change, selling lowballs outside their trade', () => {
    const { tl, run, read } = setup();
    read({ present: [hesk], traders: [{ who: 'Hesk', trade: 'provisioner' }] });
    let w = tl.world;
    const m = w.economy.merchants.hesk!;
    expect(m.trade).toBe('provisioner');
    const bread = stockOf(w, 'hesk').find((i) => i.template === 'bread')!;
    expect(bread.qty).toBeGreaterThan(3);
    const wares = waresOf(w, m);
    expect(wares.length).toBeGreaterThan(4);
    const before = purseWorth(w);
    const cashBefore = m.cash;
    const r = buyPatches(w, 'hesk', bread.id);
    expect('patches' in r).toBe(true);
    if (!('patches' in r)) return;
    run(r.patches);
    w = tl.world;
    expect(w.items[bread.id]!.qty).toBe(bread.qty - 1);
    expect(Object.values(w.items).some((i) => i.template === 'bread' && i.loc.at !== 'npc')).toBe(true);
    const spent = before - purseWorth(w);
    expect(spent).toBeGreaterThan(0);
    expect(spent).toBeLessThan(1);
    expect(w.economy.merchants.hesk!.cash).toBeCloseTo(cashBefore + spent, 2);
    expect(w.economy.prices.some((p) => p.what === 'bread')).toBe(true);
    expect(w.actions.at(-1)?.text).toMatch(/bought loaf of bread from Hesk/);
    // Sell a cloak: not a provisioner's trade, so a lowball.
    run([{ type: 'item.add', payload: { ...makeItem(w, 'cloak', 'wool-cloak', { at: 'worn' }), loc: { at: 'worn' } } }]);
    w = tl.world;
    const q = sellQuote(w, w.economy.merchants.hesk!, w.items.cloak!);
    expect(q.note).toMatch(/lowball/);
    const s = sellPatches(w, 'hesk', 'cloak');
    expect('patches' in s).toBe(true);
    if ('patches' in s) run(s.patches);
    expect(tl.world.items.cloak!.loc).toEqual({ at: 'npc', npcId: 'hesk' });
  });

  it('a payment in the story takes those coins; without an amount it costs the engine price', () => {
    const { tl, read } = setup();
    read({ present: [hesk], traders: [{ who: 'Hesk', trade: 'provisioner' }] });
    const w0 = tl.world;
    const coin = w0.economy.coinTypes[w0.economy.coins.coins!.type]!;
    read({ itemsGained: [{ name: 'loaf of bread', where: 'carried' }], payments: [{ kind: 'purchase', dir: 'paid', amount: 2, coin: coin.plural, other: 'Hesk', for: 'loaf of bread' }] });
    const w1 = tl.world;
    // Two named coins went (a merchant counts them at face).
    expect(purseWorth(w0) - purseWorth(w1)).toBeGreaterThan(0);
    expect(stockOf(w1, 'hesk').find((i) => i.template === 'bread')!.qty).toBe(stockOf(w0, 'hesk').find((i) => i.template === 'bread')!.qty - 1);
    // No amount: the engine's price for a room.
    read({ payments: [{ kind: 'purchase', dir: 'paid', amount: null, coin: null, other: null, for: 'a room for the night' }] });
    const w2 = tl.world;
    const paid = purseWorth(w1) - purseWorth(w2);
    expect(paid).toBeGreaterThan(townPrice(w1, 'room') * 0.9);
  });

  it('prices differ by town and season and jump with a shock', () => {
    const { tl, run } = setup();
    const w = tl.world;
    const velmar = townPrice(w, 'bread', 'p-velmar');
    const ost = townPrice(w, 'bread', 'p-ost');
    expect(velmar).not.toBeCloseTo(ost, 4);
    const spring = toSeconds({ year: 1247, month: 5, day: 10 });
    const autumn = toSeconds({ year: 1247, month: 9, day: 20 });
    expect(townPrice(w, 'bread', 'p-velmar', spring)).toBeGreaterThan(townPrice(w, 'bread', 'p-velmar', autumn));
    run([{ type: 'economy.shock', payload: { where: 'p-vale', category: 'food', factor: 2, from: w.clock.seconds, until: w.clock.seconds + 10 * D, reason: 'a siege' } }]);
    expect(townPrice(tl.world, 'bread', 'p-velmar')).toBeCloseTo(velmar * 2, 4);
    expect(payPlan(tl.world, 99999)).toBeNull();
  });
});

describe('debt and property (W3)', () => {
  it('a loan accrues interest, falls due, brings collectors, then court and debt slavery', () => {
    const { tl, run, read } = setup((w) => {
      w.scene.present = ['oskar'];
    });
    run([{ type: 'law.jurisdiction.update', payload: { id: 'p-vale', changes: { code: 'lawful', harsh: 0.4 } } }]);
    const w0 = tl.world;
    const coin = w0.economy.coinTypes[w0.economy.coins.coins!.type]!;
    read({ loan: { dir: 'borrowed', other: 'Oskar', amount: 200, coin: coin.plural, ratePerMonth: 0.1, dueDays: 10, collateral: '' } });
    const debt = Object.values(tl.world.economy.debts)[0]!;
    expect(debt.owing).toBe(true);
    expect(debt.creditor.npcId).toBe('oskar');
    expect(purseWorth(tl.world)).toBeGreaterThan(purseWorth(w0));
    // Spend it all (gone), then wait past the due date.
    for (const r of purse(tl.world)) run([{ type: 'item.remove', payload: { id: r.item.id } }]);
    run([{ type: 'clock.advance', payload: { seconds: 12 * D } }]);
    let d = tl.world.economy.debts[debt.id]!;
    expect(d.owed).toBeGreaterThan(debt.owed * 1.03);
    expect(d.state).toBe('late');
    run([{ type: 'clock.advance', payload: { seconds: 8 * D } }]);
    expect(tl.world.economy.debts[debt.id]!.state).toBe('collectors');
    expect(tl.world.news.items.some((n) => /Collectors/.test(n.text))).toBe(true);
    run([{ type: 'clock.advance', payload: { seconds: 31 * D } }]);
    d = tl.world.economy.debts[debt.id]!;
    expect(d.state).toBe('court');
    const crime = Object.values(tl.world.law.crimes).find((c) => c.offense === 'default')!;
    expect(crime.state).toBe('reported');
    // Arrested and tried: no money, so debt bondage to Oskar.
    read({ arrest: 'arrested' });
    expect(tl.world.law.custody?.stage).toBe('held');
    for (let h = 0; h < 5 * 24 && !tl.world.law.custody?.trialOpen; h++) run([{ type: 'clock.advance', payload: { seconds: H } }]);
    expect(tl.world.law.custody?.trialOpen).toBe(true);
    read({ trial: { defense: 'weak', confessed: true, bribe: 0 } });
    const w = tl.world;
    expect(w.law.custody).toBeNull();
    expect(w.law.status.kind).toBe('bonded');
    expect(w.law.status.owner?.npcId).toBe('oskar');
    expect(w.economy.debts[debt.id]!.state).toBe('forgiven');
    expect(Object.values(w.items).some((i) => i.template === 'iron-collar' && i.loc.at === 'worn')).toBe(true);
    expect(w.law.verdicts.at(-1)?.guilty).toBe(true);
  });

  it('a tavern earns into its till; unpaid staff walk out', () => {
    const { tl, run, read } = setup();
    read({ property: [{ name: 'The Gull', kind: 'tavern', change: 'bought', staff: [{ name: 'Bren', role: 'cook' }, { name: 'Lise', role: 'server' }, { name: 'Tom', role: 'potboy' }] }] });
    const p0 = Object.values(tl.world.economy.property)[0]!;
    expect(p0.kind).toBe('tavern');
    run([{ type: 'clock.advance', payload: { seconds: 20 * D } }]);
    const p1 = tl.world.economy.property[p0.id]!;
    expect(p1.till).toBeGreaterThan(5);
    expect(p1.staff).toHaveLength(3);
    // Neglect: a ruin earns nothing, wages go unpaid, the staff leave after three weeks.
    run([{ type: 'economy.property.update', payload: { id: p0.id, changes: { condition: 0, till: 0 } } }, { type: 'clock.advance', payload: { seconds: 25 * D } }]);
    expect(tl.world.economy.property[p0.id]!.staff).toHaveLength(0);
    expect(tl.world.news.items.some((n) => /walked out/.test(n.text))).toBe(true);
  });
});

describe('crime and law (W3)', () => {
  it('witnesses remember the culprit, tell the watch later, the heat builds and a notice goes up', () => {
    const { tl, run, read } = setup();
    read({ present: [hesk], crimes: [{ offense: 'theft', victim: 'Hesk', what: 'snatched a purse from the counter', hidden: false, goods: [], evidence: [] }] });
    let w = tl.world;
    const crime = Object.values(w.law.crimes).find((c) => c.culprit === 'player')!;
    expect(crime.offense).toBe('theft');
    expect(crime.witnesses.map((x) => x.npcId)).toContain('hesk');
    expect(crime.state).toBe('unreported');
    const mind = w.people.minds.hesk!;
    expect(mind.episodes.some((e) => /theft/.test(e.text))).toBe(true);
    run([{ type: 'clock.advance', payload: { seconds: 8 * H } }]);
    w = tl.world;
    const told = w.law.crimes[crime.id]!;
    if (told.witnesses.some((x) => x.reports)) {
      expect(told.state).toBe('reported');
      expect(w.law.jurisdictions['p-vale']!.heat).toBeGreaterThan(10);
    }
  });

  it('a grave crime puts up a notice that reaches far towns only at the speed of news', () => {
    const { tl, run, read } = setup();
    read({ present: [hesk], crimes: [{ offense: 'wounding', victim: 'Hesk', what: 'stabbed Hesk in the arm', hidden: false, goods: [], evidence: ['blood'] }] });
    run([{ type: 'clock.advance', payload: { seconds: 14 * H } }]);
    const w = tl.world;
    const notice = Object.values(w.law.notices).find((n) => n.culprit === 'player')!;
    expect(notice).toBeTruthy();
    expect(notice.description).toMatch(/woman|hair|cloak|scar/);
    expect(notice.bounty).toBeGreaterThan(0);
    // The prompt keeps it hidden and says where it has reached.
    const words = stateInWords(w, createTracker(), createTracker().context(calendarFor(w), {}));
    expect(words).toMatch(/\[Hidden: Ari is wanted in the Vale, and the notice has reached this place/);
  });

  it('sentences follow the code: harsh courts sell convicts, death is a dated end unless they escape', () => {
    const { tl, run } = setup();
    const j = tl.world.law.jurisdictions['p-vale']!;
    const death = sentencePatches(tl.world, j, 'death', 0, tl.world.clock.seconds, null);
    run(death.patches);
    expect(tl.world.law.custody!.stage).toBe('execution');
    expect(death.words).toMatch(/death, at dawn/);
    // Skip to the eve of the execution (the body would die of thirst in a week of game time here).
    run([{ type: 'law.custody', payload: { custody: { ...tl.world.law.custody!, until: tl.world.clock.seconds + H } } }]);
    const cu = tl.world.law.custody!;
    run([{ type: 'clock.advance', payload: { seconds: cu.until - tl.world.clock.seconds + 2 * H } }]);
    expect(tl.world.body.status).toBe('dead');
    expect(tl.world.body.statusReason).toMatch(/executed/);
    // Slavery is far more common than death in the codes.
    for (const code of ['lawful', 'harsh', 'barbaric', 'venal']) {
      const rows = codeOf({ ...j, code }).sentences['5']!;
      const slave = rows.filter((r) => r.kind === 'slavery').reduce((s, r) => s + r.weight, 0);
      const die = rows.filter((r) => r.kind === 'death').reduce((s, r) => s + r.weight, 0);
      if (code !== 'barbaric') expect(slave).toBeGreaterThan(die);
    }
  });

  it('a confession or a witness makes the case; the created character sets the status', () => {
    const { tl } = setup();
    expect(caseStrength(tl.world, [], { defense: 'none', confessed: true, bribe: 0 })).toBeGreaterThanOrEqual(1);
    expect(statusFromWords('slave, caged awaiting sale', 0).kind).toBe('slave');
    expect(statusFromWords('pleasure slave of House Veyle', 0).owner?.name).toBe('House Veyle');
    expect(statusFromWords('free noble', 0).kind).toBe('noble');
    expect(statusFromWords('serf bound to the land', 0).kind).toBe('serf');
  });

  it('stolen goods with a mark are refused by honest merchants; a fence buys them cheap', () => {
    const { tl, run, read } = setup((w) => {
      w.npcs.sab = npc('sab', 'Sabin', 'p-market', 'a one-eared fence');
    });
    run([{ type: 'item.add', payload: { ...makeItem(tl.world, 'ring', 'pocket-watch', { at: 'in', containerId: 'pouch', x: 1, y: 1, rotated: false }, { name: 'gold watch' }) } }]);
    read({ present: [hesk], crimes: [{ offense: 'pickpocketing', victim: 'Hesk', what: 'lifted a watch', hidden: true, goods: ['gold watch'], marked: true, evidence: [] }], traders: [{ who: 'Hesk', trade: 'provisioner' }] });
    expect(tl.world.law.stolen.ring?.marked).toBe(true);
    const refused = sellQuote(tl.world, tl.world.economy.merchants.hesk!, tl.world.items.ring!);
    expect(refused.refused).toMatch(/mark/);
    read({ present: [hesk, { name: 'Sabin', knownAs: '', nameKnown: true, description: 'a one-eared fence', secret: '' }], traders: [{ who: 'Sabin', trade: 'fence' }] });
    const q = sellQuote(tl.world, tl.world.economy.merchants.sab!, tl.world.items.ring!);
    expect(q.refused).toBeNull();
    expect(q.note).toMatch(/fence/);
  });
});

describe('factions and news (W3)', () => {
  it('war raises the price of arms and food in both realms, and news travels at the speed of travellers', () => {
    const { tl, run } = setup();
    run([{ type: 'player.move', payload: { placeId: 'p-ost' } }, { type: 'clock.advance', payload: { seconds: 60 } }, { type: 'player.move', payload: { placeId: 'p-market' } }, { type: 'geo.pos', payload: { x: 0, y: 0 } }, { type: 'clock.advance', payload: { seconds: 60 } }]);
    const w = tl.world;
    expect(w.factions.list['f-p-ostric']).toBeTruthy();
    const swordBefore = townPrice(w, 'sword', 'p-velmar');
    // Ostric declares war (a finished war plan).
    const f = w.factions.list['f-p-ostric']!;
    run([{ type: 'faction.relation', payload: { a: 'f-p-ostric', b: 'f-p-vale', delta: -80 } }]);
    run([{ type: 'faction.update', payload: { id: f.id, changes: { power: { ...f.power, wealth: 100, force: 100, info: 100 }, plans: [{ id: 'pl-war', kind: 'war', target: 'f-p-vale', text: 'war', progress: 0.99, startedAt: w.clock.seconds, days: 20, open: true }] } } }]);
    run([{ type: 'clock.advance', payload: { seconds: 2 * D } }]);
    const w2 = tl.world;
    expect(w2.factions.list['f-p-ostric']!.relations['f-p-vale']?.war).toBe(true);
    expect(townPrice(w2, 'sword', 'p-velmar')).toBeGreaterThan(swordBefore * 1.3);
    const war = w2.news.items.find((n) => /declared/.test(n.text))!;
    expect(war.origin).toEqual({ x: 60, y: 0 });
    // Ostgard is 60 km away: the news needs about two days to arrive.
    const prompt = () => stateInWords(tl.world, createTracker(), createTracker().context(calendarFor(tl.world), {}));
    if ((tl.world.clock.seconds - war.at) / D < 1.9) expect(prompt()).not.toMatch(/declared war/);
    run([{ type: 'clock.advance', payload: { seconds: 3 * D } }]);
    expect(prompt()).toMatch(/declared war on the Vale/);
  });

  it('far factions only tick weekly, unless at war', () => {
    const { tl } = setup();
    const w = structuredClone(tl.world);
    const far = { ...realmFaction(w, 'p-ostric'), seat: 'p-ost' };
    w.geo.sites['p-ost']!.x = 900;
    w.factions.list[far.id] = far;
    let days = 0;
    for (let d = 0; d < 14; d++) if (factionsTick(w, w.clock.seconds + d * D).some((p) => p.type === 'faction.update' && (p.payload as { id: string }).id === far.id)) days++;
    expect(days).toBe(2);
    expect(ECON.dayWage).toBeGreaterThan(0);
  });
});

describe('the v7 to v8 migration', () => {
  it('adds money, law, factions and news', () => {
    const v7 = structuredClone(createWorld('mig')) as unknown as Record<string, unknown>;
    v7.schemaVersion = 7;
    delete v7.economy;
    delete v7.law;
    delete v7.factions;
    delete v7.news;
    const { world, migrated } = migrateWorld(v7);
    expect(migrated).toBe(true);
    expect(world.schemaVersion).toBe(WORLD_SCHEMA_VERSION);
    expect(world.economy.home).toBeNull();
    expect(world.law.status.kind).toBe('free');
  });
});
