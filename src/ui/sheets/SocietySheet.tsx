import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { amountWords, cashWord, conditionWord, dueWords, purse, purseWorth, stackLabel } from '../../systems/economy';
import { newsReached } from '../../systems/law/engine';
import { LAW } from '../../systems/law/packs';
import { statusWords } from '../../systems/law';
import { standingWord } from '../../systems/factions/engine';
import { calendarFor } from '../../systems/time';
import { formatDate } from '../../systems/time/calendar';
import { Sheet } from '../Drawer';

type Tab = 'money' | 'law' | 'factions' | 'news';
const TABS: { id: Tab; label: string }[] = [
  { id: 'money', label: 'Money' },
  { id: 'law', label: 'Law' },
  { id: 'factions', label: 'Factions' },
  { id: 'news', label: 'News' },
];

const DAY = 86400;
const when = (world: Readonly<World>, at: number) => {
  const d = Math.round((world.clock.seconds - at) / DAY);
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
};

function Money({ app, world, run }: { app: EngineApp; world: Readonly<World>; run: (r: string | null) => void }) {
  const coins = purse(world);
  const debts = Object.values(world.economy.debts).filter((d) => d.state !== 'paid' && d.state !== 'forgiven');
  const props = Object.values(world.economy.property);
  const dues = Object.values(world.economy.dues);
  return (
    <>
      <div class="iee-card" data-testid="iee-society-purse">
        <h3>Purse</h3>
        <p class="iee-big">{amountWords(world, purseWorth(world))}</p>
        <ul class="iee-market__purse">
          {coins.map((c) => (
            <li key={c.item.id}>
              <span>{stackLabel(world, c)}</span>
              <span class="iee-muted">{c.how === 'face' ? 'good here' : c.why}</span>
            </li>
          ))}
          {coins.length === 0 && <li class="iee-muted">No coin on you.</li>}
        </ul>
      </div>
      <div class="iee-card" data-testid="iee-society-debts">
        <h3>Debts</h3>
        {debts.length === 0 && <p class="iee-muted">You owe nothing and no one owes you.</p>}
        {debts.map((d) => (
          <div key={d.id} class={`iee-sub${d.state === 'collectors' || d.state === 'court' ? ' iee-card--alert' : ''}`} data-testid="iee-debt">
            <p>
              {d.owing ? `You owe ${d.creditor.name}` : `${d.creditor.name} owes you`} {amountWords(world, d.owed)}, {dueWords(world, d.dueAt)}
              {d.state === 'collectors' ? '; collectors are after you' : d.state === 'court' ? '; taken to court' : d.state === 'late' ? '; late' : ''}.
            </p>
            {d.collateral && <p class="iee-muted">Pledged: {d.collateral}</p>}
            {d.owing && d.creditor.npcId && world.scene.present.includes(d.creditor.npcId) && (
              <button type="button" class="iee-btn" onClick={() => run(app.repay(d.id))} data-testid="iee-debt-repay">
                Repay
              </button>
            )}
          </div>
        ))}
        {dues.map((d) => (
          <p key={d.id} class="iee-muted">
            {d.what}: {amountWords(world, d.sg)} to {d.payee.name} every {d.everyDays} days, next {dueWords(world, d.next)}.
          </p>
        ))}
      </div>
      <div class="iee-card" data-testid="iee-society-property">
        <h3>Property</h3>
        {props.length === 0 && <p class="iee-muted">You own no property.</p>}
        {props.map((p) => (
          <div key={p.id} class="iee-sub" data-testid="iee-property">
            <p>
              <strong>{p.name}</strong> ({p.kind}{p.placeId && world.places[p.placeId] ? `, ${world.places[p.placeId]!.name}` : ''}), {conditionWord(p.condition)}.
            </p>
            <p class="iee-muted">
              Till: {p.till < 0 ? `in debt, ${amountWords(world, -p.till)} owed` : cashWord(p.till)}
              {p.staff.length > 0 ? `; staff: ${p.staff.map((s) => `${s.name} (${s.role}${s.unpaid > 0 ? `, unpaid ${s.unpaid} days` : ''})`).join(', ')}` : ''}.
            </p>
            {p.ledger.slice(-2).map((l, i) => (
              <p key={i} class="iee-muted">
                {when(world, l.at)}: {l.text}
              </p>
            ))}
            {p.till > 0.1 && (
              <button type="button" class="iee-btn" onClick={() => run(app.collectTill(p.id))} data-testid="iee-property-collect">
                Take the till
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function Law({ world }: { world: Readonly<World> }) {
  const cu = world.law.custody;
  const notices = Object.values(world.law.notices).filter((n) => n.active && n.culprit === 'player' && n.seen);
  const juris = Object.values(world.law.jurisdictions);
  return (
    <>
      <div class={`iee-card${cu ? ' iee-card--alert' : ''}`} data-testid="iee-society-status">
        <h3>Standing before the law</h3>
        <p>You are {statusWords(world)}.</p>
        {cu && (
          <p data-testid="iee-custody">
            {cu.stage === 'held' ? 'Held, awaiting trial' : cu.stage === 'trial' ? 'On trial' : cu.stage === 'prison' ? 'In prison' : 'Condemned to die'}
            {cu.stage !== 'trial' ? `, ${dueWords(world, cu.until).replace('due', 'until')}` : ''}.
          </p>
        )}
        {world.law.arrest && <p class="iee-hud__warning">The watch is coming for you.</p>}
      </div>
      {notices.length > 0 && (
        <div class="iee-card iee-card--alert" data-testid="iee-society-notices">
          <h3>Wanted</h3>
          {notices.map((n) => (
            <p key={n.id}>
              In {world.law.jurisdictions[n.jurisdiction]?.name ?? 'a realm'}: "{n.description}", a bounty of {amountWords(world, n.bounty)}.
            </p>
          ))}
        </div>
      )}
      {juris.map((j) => (
        <div class="iee-card" key={j.id} data-testid="iee-jurisdiction">
          <h3>{j.name}</h3>
          <p>{j.heat >= 50 ? 'The watch is hunting you.' : j.heat >= 25 ? 'The watch is looking for you.' : j.heat >= 5 ? 'The watch has heard of you.' : 'The watch pays you no mind.'}</p>
          {j.exiledUntil && j.exiledUntil > world.clock.seconds && <p class="iee-hud__warning">You are banished from here.</p>}
          {j.known.length > 0 && <p class="iee-muted">Known to be against the law here: {j.known.map((o) => LAW.offenses[o]?.name ?? o).join(', ')}.</p>}
          {j.quirks.length > 0 && <p class="iee-muted">Local customs: {j.quirks.join('; ')}.</p>}
        </div>
      ))}
      {world.law.verdicts.length > 0 && (
        <div class="iee-card">
          <h3>Verdicts</h3>
          {world.law.verdicts.slice(-5).reverse().map((v, i) => (
            <p key={i}>
              {when(world, v.at)}, {world.law.jurisdictions[v.jurisdiction]?.name ?? ''}: {v.guilty ? `guilty; ${v.sentence}` : 'not guilty'}.
            </p>
          ))}
        </div>
      )}
    </>
  );
}

function Factions({ world }: { world: Readonly<World> }) {
  const known = Object.values(world.factions.list).filter((f) => f.known !== 'none' || world.factions.standing[f.id]);
  if (known.length === 0) return <p class="iee-muted">You know of no factions yet.</p>;
  return (
    <>
      {known.map((f) => {
        const s = world.factions.standing[f.id];
        const wars = Object.entries(f.relations)
          .filter(([, r]) => r.war)
          .map(([id]) => world.factions.list[id]?.name)
          .filter(Boolean);
        return (
          <div class="iee-card" key={f.id} data-testid="iee-faction">
            <h3>{f.name}</h3>
            <p>
              {f.fallen ? 'Fallen. ' : ''}
              {f.kind}
              {f.leader.name ? `, led by ${f.leader.name}` : ''}
              {f.known === 'rumour' ? ' (by rumour)' : ''}.
            </p>
            {s && <p>{s.member ? `You are ${s.rank ? `a ${s.rank}` : 'a member'}${s.levied ? ', pressed into the levy' : ''}.` : `They are ${standingWord(s.standing)} to you.`}</p>}
            {s && s.duties.length > 0 && <p class="iee-muted">Duties: {s.duties.join('; ')}.</p>}
            {wars.length > 0 && <p class="iee-hud__warning">At war with {wars.join(', ')}.</p>}
            {f.plans.filter((p) => p.open).map((p) => (
              <p key={p.id} class="iee-muted">
                {p.text}
              </p>
            ))}
          </div>
        );
      })}
    </>
  );
}

function News({ world }: { world: Readonly<World> }) {
  const cal = calendarFor(world);
  const heard = world.news.items.filter((n) => newsReached(world, n.origin, n.at)).reverse();
  if (heard.length === 0) return <p class="iee-muted">No news has reached you.</p>;
  return (
    <ul class="iee-market__list" data-testid="iee-news">
      {heard.slice(0, 30).map((n) => (
        <li key={n.id}>
          <span>{n.text}</span>
          <span class="iee-muted">{formatDate(n.at, cal)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Money, the law, factions and news (W3): words first, menus for the few things you do here. */
export function SocietySheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [tab, setTab] = useState<Tab>('money');
  const [error, setError] = useState<string | null>(null);
  if (!world) return <Sheet title="Society">No world loaded.</Sheet>;
  return (
    <Sheet title="Money and law">
      <div class="iee-talk__chips" role="tablist">
        {TABS.map((t) => (
          <button type="button" role="tab" key={t.id} class={`iee-chip${tab === t.id ? ' is-on' : ''}`} aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`iee-society-tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'money' && <Money app={app} world={world} run={setError} />}
      {tab === 'law' && <Law world={world} />}
      {tab === 'factions' && <Factions world={world} />}
      {tab === 'news' && <News world={world} />}
      {error && <p class="iee-hud__warning">{error}</p>}
    </Sheet>
  );
}
