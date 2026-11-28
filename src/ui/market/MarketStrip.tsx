import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { amountWords, isCoinItem, localCurrency, merchantsHere, priceKey, priceMemory, purse, purseWorth, sellQuote, stackLabel, waresOf } from '../../systems/economy';
import type { Merchant, Ware } from '../../systems/economy';
import { isCarried, items } from '../../systems/inventory/rules';
import { npcLabel } from '../../systems/tracker/views';

const DAY = 86400;

function ago(world: Readonly<World>, at: number): string {
  const d = Math.round((world.clock.seconds - at) / DAY);
  return d < 1 ? 'today' : d === 1 ? 'yesterday' : d < 14 ? `${d} days ago` : d < 60 ? `${Math.round(d / 7)} weeks ago` : `${Math.round(d / 30)} months ago`;
}

/** The ware card: what your eye tells of it, what you paid elsewhere, and Buy / Haggle (or Pay the agreed price). */
function WareCard({ app, world, m, w, run }: { app: EngineApp; world: Readonly<World>; m: Merchant; w: Ware; run: (r: string | null) => void }) {
  const memory = priceMemory(world, priceKey(w.item)).slice(0, 3);
  const enc = world.mechanics.social.encounter;
  const local = localCurrency(world);
  const deal = enc?.npcId === m.npcId && enc.haggle && enc.haggle.item === w.item.name ? enc.haggle : null;
  return (
    <div class="iee-card iee-market__card" data-testid="iee-ware-card">
      <p class="iee-big">{w.item.name}</p>
      {w.item.description && <p class="iee-muted">{w.item.description}</p>}
      <p data-testid="iee-ware-ask">
        Asks {w.askWords}. <span class="iee-muted">Your eye: {w.worth}.</span>
      </p>
      {memory.length > 0 && (
        <ul class="iee-market__memory" data-testid="iee-ware-memory">
          {memory.map((p) => (
            <li key={p.placeId}>
              {world.places[p.placeId]?.name ?? 'elsewhere'}: {amountWords(world, p.sg)} ({p.source}, {ago(world, p.at)}){p.stale ? ', long ago' : ''}
            </li>
          ))}
        </ul>
      )}
      <div class="iee-talk__chips">
        {deal?.deal != null && local ? (
          <button type="button" class="iee-btn" onClick={() => run(app.buy(m.npcId, w.item.id, deal.deal! * local.unitSg))} data-testid="iee-ware-pay-deal">
            Pay the agreed {amountWords(world, deal.deal * local.unitSg)}
          </button>
        ) : (
          <button type="button" class="iee-btn" onClick={() => run(app.buy(m.npcId, w.item.id))} data-testid="iee-ware-buy">
            Buy
          </button>
        )}
        {!deal && (
          <button type="button" class="iee-btn" onClick={() => run(app.haggle(m.npcId, w.item.id))} data-testid="iee-ware-haggle">
            Haggle
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The market strip: a slim purse line on top while a merchant is in the scene. Tap it for the merchant's wares,
 * what they would pay for your things, and (at a money changer) changing coin. Words, not numbers: prices are in the
 * local coins, worth is what your appraisal eye tells you.
 */
export function MarketStrip({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [who, setWho] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!world || !app.settings.value.enabled) return null;
  const here = merchantsHere(world);
  if (here.length === 0) return null;
  const m = here.find((x) => x.npcId === who) ?? here[0]!;
  const name = world.npcs[m.npcId] ? npcLabel(world.npcs[m.npcId]!) : 'the merchant';
  const run = (r: string | null) => {
    setError(r);
    if (!r) setPicked(null);
  };
  const wares = m.changer || m.lender ? [] : waresOf(world, m);
  const pick = wares.find((w) => w.item.id === picked);
  const mine = items(world).filter((i) => isCarried(world, i) && !isCoinItem(i) && !items(world).some((x) => x.loc.at === 'in' && x.loc.containerId === i.id));
  const coins = purse(world, m);
  const local = localCurrency(world);
  return (
    <details class="iee-talk iee-market" data-testid="iee-market">
      <summary>
        <span class="iee-talk__who">{name}</span>
        <span class="iee-talk__words" data-testid="iee-market-purse">
          Purse: {amountWords(world, purseWorth(world, m))}
        </span>
      </summary>
      <div class="iee-talk__body">
        {here.length > 1 && (
          <div class="iee-talk__chips" role="group" aria-label="Merchant">
            {here.map((x) => (
              <button type="button" key={x.npcId} class={`iee-chip${x.npcId === m.npcId ? ' is-on' : ''}`} aria-pressed={x.npcId === m.npcId} onClick={() => (setWho(x.npcId), setPicked(null))}>
                {world.npcs[x.npcId]?.name ?? x.trade}
              </button>
            ))}
          </div>
        )}
        <ul class="iee-market__purse" data-testid="iee-market-coins">
          {coins.map((c) => (
            <li key={c.item.id}>
              <span>{stackLabel(world, c)}</span>
              <span class="iee-muted">{c.how === 'face' ? 'good here' : c.why}</span>
              {m.changer && c.each > 0 && c.type.currency !== local?.id && (
                <button type="button" class="iee-btn" onClick={() => run(app.changeMoney(m.npcId, c.item.id))} data-testid="iee-market-change">
                  Change
                </button>
              )}
            </li>
          ))}
          {coins.length === 0 && <li class="iee-muted">No coin on you.</li>}
        </ul>
        {wares.length > 0 && (
          <details class="iee-travel__options" open data-testid="iee-market-wares">
            <summary>{world.npcs[m.npcId]?.name ?? 'Their'}'s wares</summary>
            <ul class="iee-market__list">
              {wares.map((w) => (
                <li key={w.item.id}>
                  <button type="button" class={`iee-market__ware${picked === w.item.id ? ' is-on' : ''}`} onClick={() => setPicked(picked === w.item.id ? null : w.item.id)} data-testid="iee-ware">
                    <span>
                      {w.item.name}
                      {w.item.qty > 1 ? ` (${w.item.qty})` : ''}
                    </span>
                    <span class="iee-muted">{w.askWords}</span>
                  </button>
                </li>
              ))}
            </ul>
            {pick && <WareCard app={app} world={world} m={m} w={pick} run={run} />}
          </details>
        )}
        {!m.changer && !m.lender && (
          <details class="iee-travel__options" data-testid="iee-market-sell">
            <summary>Sell</summary>
            <ul class="iee-market__list">
              {mine.map((i) => {
                const q = sellQuote(world, m, i);
                return (
                  <li key={i.id}>
                    <span>{i.name}</span>
                    <span class="iee-muted">{q.refused ?? `${amountWords(world, q.offer)}${q.note ? `, ${q.note}` : ''}${q.cashLimited ? ', all they have' : ''}`}</span>
                    {!q.refused && (
                      <button type="button" class="iee-btn" onClick={() => run(app.sell(m.npcId, i.id))} data-testid="iee-market-sell-item">
                        Sell
                      </button>
                    )}
                  </li>
                );
              })}
              {mine.length === 0 && <li class="iee-muted">Nothing to sell.</li>}
            </ul>
          </details>
        )}
        {error && (
          <p class="iee-hud__warning" data-testid="iee-market-error">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
