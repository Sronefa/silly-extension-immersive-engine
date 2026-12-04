import { signal } from '@preact/signals';
import type { ActionSpec, Card } from '../systems/combat';
import { STANCES } from '../systems/combat';
import type { Vec2 } from './iso';
import type { MapFight } from './fight';

/**
 * G6 fight screen on the iso map (the approved combat mockup v2, carried over): the map stays full screen, a
 * collapsible top panel shows the fight clock, who is next and the last lines; tap yourself for your own moves,
 * a foe for strikes with odds in words, a companion for shouted orders, the ground to move. No bottom menu.
 */

export type FightPop = { kind: 'self' | 'foe' | 'ally'; id: string; x: number; y: number } | { kind: 'floor'; id: ''; x: number; y: number; to: Vec2 };

export const fightSig = signal<MapFight | null>(null);
/** Bumped when the fight's view changes (the fight's own version, copied each frame). */
export const fightVer = signal(0);
export const fightPop = signal<FightPop | null>(null);
export const fightOpen = signal(true);
const aim = signal<string | null>(null);
export const floaters = signal<{ id: number; text: string; x: number; y: number; tone: 'hit' | 'miss' | 'info' }[]>([]);
let floaterId = 0;

export function floatText(text: string, x: number, y: number, tone: 'hit' | 'miss' | 'info'): void {
  const id = ++floaterId;
  floaters.value = [...floaters.value.slice(-5), { id, text, x, y, tone }];
  setTimeout(() => (floaters.value = floaters.value.filter((f) => f.id !== id)), 1700);
}

/** A short word over someone's head for a log line. */
export function floatWord(kind: string, text: string): { word: string; tone: 'hit' | 'miss' | 'info' } | null {
  if (kind === 'hit' || kind === 'shot' || kind === 'free') {
    const m = /\(([^)]+)\)/.exec(text);
    return { word: m ? m[1]! : 'hit', tone: 'hit' };
  }
  if (kind === 'miss') return { word: /parr/.test(text) ? 'parried' : /block/.test(text) ? 'blocked' : /dodge/.test(text) ? 'dodged' : /bind/.test(text) ? 'bound' : 'miss', tone: 'miss' };
  if (kind === 'fall') return { word: 'falls', tone: 'hit' };
  if (kind === 'status') {
    const m = /: (\w+)/.exec(text);
    return m ? { word: m[1]!, tone: 'info' } : null;
  }
  if (kind === 'shove' && /knocks/.test(text)) return { word: 'knocked down', tone: 'hit' };
  if (kind === 'feint' && /draws/.test(text)) return { word: 'fooled', tone: 'info' };
  if (kind === 'disarm' && /tears/.test(text)) return { word: 'disarmed', tone: 'hit' };
  if (kind === 'opening') return { word: 'opening!', tone: 'info' };
  return null;
}

/** The collapsible top panel: clock, next up, your body in words, the last lines. */
export function FightPanel() {
  const f = fightSig.value;
  void fightVer.value;
  const c = f?.combat;
  if (!f || !c) return null;
  const me = f.view('player');
  const hurt = me?.parts.filter((p) => p.word !== 'fine') ?? [];
  const q = f.queue();
  return (
    <div class="iee-fight" data-testid="iee-fight" data-phase={f.phase}>
      <button type="button" class="iee-fight__bar" onClick={() => (fightOpen.value = !fightOpen.value)} data-testid="iee-fight-bar">
        <b>⚔ {Math.round(c.t)} s</b>
        <span class="iee-fight__next">
          Next: {q.map((x, i) => (
            <span key={x.id} class={x.id === 'player' ? 'is-me' : ''}>
              {i > 0 ? ' · ' : ''}
              {x.name}
            </span>
          ))}
        </span>
        <span aria-hidden="true">{fightOpen.value ? '▴' : '▾'}</span>
      </button>
      {fightOpen.value && (
        <div class="iee-fight__body">
          {me && (
            <p class="iee-fight__me" data-testid="iee-fight-me">
              You: {me.status === 'fighting' ? me.mood : me.status}, {me.pain}
              {hurt.length > 0 ? ` · ${hurt.map((p) => `${p.label} ${p.word}`).join(', ')}` : ''}
            </p>
          )}
          <ol class="iee-fight__log" data-testid="iee-fight-log">
            {f.lines(4).map((l, i) => (
              <li key={`${i}:${l}`}>{l}</li>
            ))}
          </ol>
        </div>
      )}
      {f.phase === 'yours' && (
        <div class="iee-fight__yours" data-testid="iee-fight-yours">
          Your moment: tap a foe, yourself or the ground
        </div>
      )}
    </div>
  );
}

function Odds({ f, spec }: { f: MapFight; spec: ActionSpec }) {
  const o = f.odds(spec);
  if (!o) return null;
  return (
    <small>
      {o.odds} · {o.seconds} s{o.notes.length ? ` · ${o.notes.join(', ')}` : ''}
    </small>
  );
}

/** The popover for whatever was tapped in a fight. */
export function FightPopover({ cards = [], onSay }: { cards?: Card[]; onSay?: (text: string) => void }) {
  const f = fightSig.value;
  const pop = fightPop.value;
  void fightVer.value;
  if (!f || !pop || !f.combat) return null;
  const yours = f.phase === 'yours';
  const close = () => (fightPop.value = null);
  const doIt = (spec: ActionSpec) => {
    const why = f.playerAct(spec);
    if (why) floatText(why, pop.x, pop.y - 20, 'info');
    close();
  };
  const vw = globalThis.innerWidth || 400;
  const left = Math.min(Math.max(pop.x - 140, 8), vw - 288);
  const top = Math.max(64, Math.min(pop.y + 18, (globalThis.innerHeight || 800) - 330));
  const style = { left: `${left}px`, top: `${top}px` };
  const btn = (label: string, spec: ActionSpec, id: string, odds = false) => (
    <button type="button" class="iee-fight__act" disabled={!yours} onClick={() => doIt(spec)} data-testid={`iee-fight-${id}`} key={id}>
      <span>{label}</span>
      {odds && <Odds f={f} spec={spec} />}
    </button>
  );
  let body;
  if (pop.kind === 'floor') {
    const m = f.moveInfo(pop.to);
    body = (
      <>
        <header>Move</header>
        {!m && <p class="iee-fight__note">No way there.</p>}
        {m && (
          <p class="iee-fight__note">
            {m.meters} m, about {m.seconds} s{m.partial ? ' (as far as you get in one go)' : ''}
            {m.freeSwing ? `. Leaving ${m.freeSwing}'s reach gives them a free swing!` : ''}
          </p>
        )}
        {m && btn('Move here', { kind: 'move', to: pop.to }, 'move')}
      </>
    );
  } else if (pop.kind === 'self') {
    const kit = f.playerKit();
    body = (
      <>
        <header>You</header>
        <div class="iee-fight__chips" aria-label="Stance">
          {STANCES.map((s) => (
            <button type="button" key={s} class={`iee-fight__chip ${f.combat?.combatants.player?.stance === s ? 'is-on' : ''}`} disabled={!yours} onClick={() => doIt({ kind: 'stance', stance: s })} data-testid={`iee-fight-stance-${s}`}>
              {s}
            </button>
          ))}
        </div>
        {kit.prone && btn('Get up', { kind: 'stand' }, 'stand')}
        {kit.reloadable && !kit.loaded && btn(`Reload (${kit.ammo} left)`, { kind: 'reload' }, 'reload')}
        {btn('Catch your breath', { kind: 'wait' }, 'wait')}
        {btn('Press on your wounds', { kind: 'aid' }, 'aid')}
        {btn('Demand they yield', { kind: 'demand' }, 'demand')}
        {btn('Run for it', { kind: 'flee' }, 'flee')}
        {btn('Throw down your arms', { kind: 'surrender' }, 'surrender')}
      </>
    );
  } else if (pop.kind === 'ally') {
    const v = f.view(pop.id);
    const order = (plan: 'fight' | 'hold' | 'capture' | 'flee', words: string) => (
      <button
        type="button"
        class="iee-fight__chip"
        key={plan}
        onClick={() => {
          const why = f.order(plan);
          onSay?.(words);
          floatText(why ?? `“${words}”`, pop.x, pop.y - 30, 'info');
          close();
        }}
        data-testid={`iee-fight-order-${plan}`}
      >
        {words}
      </button>
    );
    body = (
      <>
        <header>{v?.name}</header>
        <p class="iee-fight__note">
          {v?.status === 'fighting' ? v.mood : v?.status}, {v?.pain}
          {f.lastOrder ? ` · last order: ${f.lastOrder}` : ''}
        </p>
        <p class="iee-fight__hint">Shout to them (orders are given by talking):</p>
        <div class="iee-fight__chips">
          {order('fight', 'At them!')}
          {order('hold', 'Hold back!')}
          {order('capture', 'Take them alive!')}
          {order('flee', 'Fall back!')}
        </div>
        {btn(`Tend ${v?.name ?? 'them'}`, { kind: 'aid', target: pop.id }, 'aid-ally')}
      </>
    );
  } else {
    const v = f.view(pop.id);
    const kit = f.playerKit();
    const parts = f.parts(pop.id);
    const hurt = v?.parts.filter((p) => p.word !== 'fine') ?? [];
    const part = aim.value && parts.some((p) => p.id === aim.value) ? aim.value : undefined;
    const t = pop.id;
    body = (
      <>
        <header>
          {v?.name} <small>{v?.weapon}</small>
        </header>
        <p class="iee-fight__note" data-testid="iee-fight-foe-words">
          {v?.status === 'fighting' ? v.mood : v?.status}, {v?.pain}
          {hurt.length ? ` · ${hurt.map((p) => `${p.label} ${p.word}`).join(', ')}` : ' · unhurt'}
        </p>
        <div class="iee-fight__chips" aria-label="Aim">
          <button type="button" class={`iee-fight__chip ${!part ? 'is-on' : ''}`} onClick={() => (aim.value = null)}>
            anywhere
          </button>
          {parts.map((p) => (
            <button type="button" key={p.id} class={`iee-fight__chip ${part === p.id ? 'is-on' : ''}`} onClick={() => (aim.value = p.id)} data-testid={`iee-fight-aim-${p.id}`}>
              {p.label}
            </button>
          ))}
        </div>
        {kit.ranged
          ? btn('Shoot', { kind: 'shoot', target: t, ...(part ? { part } : {}) }, 'shoot', true)
          : [
              btn('Quick strike', { kind: 'strike', target: t, power: 'quick', ...(part ? { part } : {}) }, 'quick', true),
              btn('Strike', { kind: 'strike', target: t, power: 'normal', ...(part ? { part } : {}) }, 'strike', true),
              btn('Power blow', { kind: 'strike', target: t, power: 'power', ...(part ? { part } : {}) }, 'power', true),
            ]}
        <div class="iee-fight__chips">
          {(['feint', 'shove', 'disarm', 'grapple'] as const).map((k) => (
            <button type="button" key={k} class="iee-fight__chip" disabled={!yours} onClick={() => doIt({ kind: k, target: t })} data-testid={`iee-fight-${k}`}>
              {k}
            </button>
          ))}
          <button type="button" class="iee-fight__chip" disabled={!yours} onClick={() => doIt({ kind: 'demand', target: t })}>
            make them yield
          </button>
        </div>
        {cards.length > 0 && (
          <div class="iee-fight__chips" aria-label="Your moves">
            {cards.map((cd) => (
              <button type="button" key={cd.id} class="iee-fight__chip is-move" disabled={!yours} onClick={() => doIt({ kind: cd.base === 'shoot' ? 'shoot' : cd.base, target: t, card: cd })}>
                {cd.name}
              </button>
            ))}
          </div>
        )}
      </>
    );
  }
  return (
    <div class="iee-game__ringscrim" onClick={close} data-testid="iee-fight-pop-scrim">
      <div class="iee-fight__pop" style={style} onClick={(e) => e.stopPropagation()} data-testid="iee-fight-pop" data-kind={pop.kind}>
        {body}
        {!yours && <p class="iee-fight__hint">Wait for your moment.</p>}
      </div>
    </div>
  );
}

export function Floaters() {
  return (
    <>
      {floaters.value.map((f) => (
        <div key={f.id} class={`iee-fight__float is-${f.tone}`} style={{ left: `${f.x}px`, top: `${f.y}px` }}>
          {f.text}
        </div>
      ))}
    </>
  );
}
