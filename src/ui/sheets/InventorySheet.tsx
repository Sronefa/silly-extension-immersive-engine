import { useRef, useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { Patch } from '../../core/patch';
import type { World } from '../../core/world';
import { capabilities, formatMass } from '../../systems/body';
import type { ActionResult, Item, Slot } from '../../systems/inventory';
import {
  access,
  consumeAction,
  contents,
  dropAction,
  encumbrance,
  footprint,
  held,
  holdAction,
  isCarried,
  isHere,
  pickUpAction,
  restraints,
  starterKit,
  storeAction,
  storeAnywhere,
  takeOffAction,
  totalWeight,
  upkeepOptions,
  gearWords,
  wearAction,
  worn,
  wornOn,
} from '../../systems/inventory';
import { capitalize } from '../../systems/tracker';
import { Sheet } from '../Drawer';

/**
 * Inventory: a paper doll with per-garment slots, both hands, a grid per container and what lies here.
 * Tap an item for its actions; long-press (or Move) picks it up, then tap a free cell to place it. Bound
 * hands behind the back lock this screen entirely: you cannot reach your things.
 */

const DOLL_LEFT: { label: string; slots: Slot[] }[] = [
  { label: 'Head', slots: ['head', 'eyes', 'mouth'] },
  { label: 'Neck', slots: ['neck'] },
  { label: 'Shoulders', slots: ['shoulders', 'back'] },
  { label: 'Torso', slots: ['chest', 'torso'] },
  { label: 'Arms', slots: ['arms', 'wrists'] },
  { label: 'Hands', slots: ['hands'] },
];
const DOLL_RIGHT: { label: string; slots: Slot[] }[] = [
  { label: 'Waist', slots: ['waist'] },
  { label: 'Belt', slots: ['belt'] },
  { label: 'Hip', slots: ['hip'] },
  { label: 'Hips', slots: ['hips'] },
  { label: 'Legs', slots: ['legs', 'ankles'] },
  { label: 'Feet', slots: ['feet'] },
];

const GLYPH: Record<string, string> = {
  garment: '👕', container: '🎒', weapon: '🗡️', tool: '🔧', food: '🍞', drink: '💧', restraint: '⛓️', valuable: '🪙', misc: '📦',
};

function short(name: string, max = 12): string {
  return name.length <= max ? name : `${name.slice(0, max - 1)}…`;
}

function overlays(i: Item): string {
  return [i.state.wet > 40 && 'is-wet', i.state.bloody && 'is-bloody', i.state.torn && 'is-torn', i.state.broken && 'is-broken'].filter(Boolean).join(' ');
}

function ItemIcon({ item }: { item: Item }) {
  return (
    <span class={`iee-icon ${overlays(item)}`} aria-hidden="true">
      {GLYPH[item.kind] ?? '📦'}
    </span>
  );
}

export function InventorySheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [sel, setSel] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; rotated: boolean } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  if (!world) return <Sheet title="Inventory">No world loaded.</Sheet>;

  const blocked = access(world).inventory;
  if (blocked) {
    const r = restraints(world);
    return (
      <Sheet title="Inventory">
        <section class="iee-card iee-card--alert" data-testid="iee-inv-blocked">
          <p class="iee-big">{blocked}</p>
          {r.items.length > 0 && <p class="iee-muted">Bound with {r.items.map((i) => i.name).join(', ')}.</p>}
          <p>You can still feel what you wear: {worn(world).filter((i) => !i.restraint).map((i) => i.name).join(', ') || 'nothing'}.</p>
        </section>
      </Sheet>
    );
  }

  const run = (r: ActionResult) => {
    if (!r.ok) {
      setMessage(r.reason);
      return false;
    }
    const err = app.act(r.patches);
    setMessage(err);
    return !err;
  };
  const selected = sel ? world.items[sel] : undefined;
  const mover = moving ? world.items[moving.id] : undefined;
  const containers = Object.values(world.items).filter((i) => i.container && (isCarried(world, i) || isHere(world, i)) && (!mover || i.id !== mover.id));
  const here = Object.values(world.items).filter((i) => i.loc.at === 'place' && i.loc.placeId === world.player.placeId);
  const load = encumbrance(world);
  const cap = capabilities(world.body);

  const placeAt = (containerId: string, x: number, y: number) => {
    if (!mover || !moving) return;
    if (run(storeAction(world, mover, containerId, x, y, moving.rotated))) {
      setMoving(null);
      setSel(null);
    }
  };

  return (
    <Sheet title="Inventory">
      {Object.keys(world.items).length === 0 && (
        <section class="iee-card">
          <p>You have nothing tracked yet. Belongings appear as the story gives them to you.</p>
          <button type="button" class="iee-btn" onClick={() => run({ ok: true, patches: starterKit(world) as Patch[] })} data-testid="iee-inv-starter">
            Start with ordinary clothes
          </button>
        </section>
      )}
      {message && (
        <p class="iee-error" role="alert" data-testid="iee-inv-message">
          {message}
        </p>
      )}
      {mover && moving && (
        <div class="iee-moving" data-testid="iee-inv-moving">
          <span>
            Moving <strong>{mover.name}</strong>: tap a free cell.
          </span>
          <button type="button" class="iee-btn" onClick={() => setMoving({ ...moving, rotated: !moving.rotated })} data-testid="iee-inv-rotate">
            Rotate
          </button>
          <button type="button" class="iee-btn" onClick={() => setMoving(null)}>
            Cancel
          </button>
        </div>
      )}

      <section class="iee-card iee-doll" data-testid="iee-doll">
        <div class="iee-doll__col">
          {DOLL_LEFT.map((g) => (
            <SlotButton key={g.label} world={world} group={g} active={slot === g.label} onTap={() => setSlot(slot === g.label ? null : g.label)} />
          ))}
        </div>
        <Figure world={world} />
        <div class="iee-doll__col">
          {DOLL_RIGHT.map((g) => (
            <SlotButton key={g.label} world={world} group={g} active={slot === g.label} onTap={() => setSlot(slot === g.label ? null : g.label)} />
          ))}
        </div>
      </section>
      {slot && (
        <section class="iee-card" data-testid="iee-slot-panel">
          <h3>{slot}</h3>
          {(() => {
            const g = [...DOLL_LEFT, ...DOLL_RIGHT].find((x) => x.label === slot)!;
            const list = [...new Set(g.slots.flatMap((s) => wornOn(world, s)))];
            return list.length === 0 ? (
              <p class="iee-muted">Nothing worn here.</p>
            ) : (
              list.map((i) => (
                <button key={i.id} type="button" class="iee-listbtn" onClick={() => setSel(i.id)} data-testid="iee-slot-item">
                  <ItemIcon item={i} /> {i.name} <span class="iee-muted">· {i.garment?.layer ?? 'restraint'}</span>
                </button>
              ))
            );
          })()}
        </section>
      )}

      <section class="iee-card">
        <h3>Hands</h3>
        <div class="iee-hands">
          {(['left', 'right'] as const).map((h) => {
            const it = held(world).find((i) => i.loc.at === 'hand' && (i.loc.hand === h || i.loc.hand === 'both'));
            return (
              <button key={h} type="button" class={`iee-hand${it && sel === it.id ? ' is-sel' : ''}`} onClick={() => it && setSel(it.id)} data-testid={`iee-hand-${h}`}>
                <span class="iee-muted">{capitalize(h)}</span>
                {it ? (
                  <span>
                    <ItemIcon item={it} /> {short(it.name, 16)}
                  </span>
                ) : (
                  <span class="iee-muted">empty</span>
                )}
              </button>
            );
          })}
        </div>
        <p class="iee-muted">
          {capitalize(load.word)}
          {app.settings.value.tracker.numbers ? ` · ${formatMass(load.kg)} of ${formatMass(cap.carryKg)}` : ''}
        </p>
      </section>

      {containers.map((c) => (
        <section key={c.id} class="iee-card" data-testid="iee-container">
          <h3>
            {c.name}
            {isHere(world, c) ? ' (here)' : ''}
          </h3>
          {c.container!.grid ? (
            <Grid world={world} container={c} sel={sel} mover={mover && moving ? { item: mover, rotated: moving.rotated } : null} onItem={setSel} onCell={placeAt} onLongPress={(id) => setMoving({ id, rotated: false })} />
          ) : (
            <ul class="iee-list">
              {contents(world, c.id).map((i) => (
                <li key={i.id}>
                  <button type="button" class="iee-linkbtn" onClick={() => setSel(i.id)}>
                    {i.name}
                  </button>
                </li>
              ))}
              {mover && (
                <li>
                  <button type="button" class="iee-btn" onClick={() => run(storeAnywhere(world, mover, c.id)) && setMoving(null)}>
                    Put {mover.name} here
                  </button>
                </li>
              )}
            </ul>
          )}
        </section>
      ))}

      <section class="iee-card" data-testid="iee-here">
        <h3>Lying here</h3>
        {here.length === 0 ? (
          <p class="iee-muted">Nothing.</p>
        ) : (
          here.map((i) => (
            <button key={i.id} type="button" class={`iee-listbtn${sel === i.id ? ' is-sel' : ''}`} onClick={() => setSel(i.id)} data-testid="iee-here-item">
              <ItemIcon item={i} /> {i.qty > 1 ? `${i.qty} ` : ''}
              {i.name}
            </button>
          ))
        )}
      </section>

      {selected && (
        <ItemPanel
          world={world}
          item={selected}
          onClose={() => setSel(null)}
          onMove={() => {
            setMoving({ id: selected.id, rotated: selected.loc.at === 'in' ? selected.loc.rotated : false });
            setSel(null);
          }}
          run={(r) => {
            if (run(r)) setSel(null);
          }}
        />
      )}
    </Sheet>
  );
}

function SlotButton({ world, group, active, onTap }: { world: World; group: { label: string; slots: Slot[] }; active: boolean; onTap: () => void }) {
  const list = [...new Set(group.slots.flatMap((s) => wornOn(world, s)))];
  const outer = list[list.length - 1];
  return (
    <button type="button" class={`iee-slot${active ? ' is-sel' : ''}${outer?.restraint ? ' is-bound' : ''}`} onClick={onTap} data-testid={`iee-slot-${group.label.toLowerCase()}`}>
      <span class="iee-slot__label">{group.label}</span>
      <span class="iee-slot__item">{outer ? short(outer.name) : '-'}</span>
      {list.length > 1 && <span class="iee-slot__more">+{list.length - 1}</span>}
    </button>
  );
}

/** Placeholder A-pose figure until the image studio draws the real one (Phase 4). Worn areas are shaded. */
function Figure({ world }: { world: World }) {
  const on = (s: Slot) => wornOn(world, s).some((i) => !i.restraint);
  const bound = (s: Slot) => wornOn(world, s).some((i) => i.restraint);
  const fill = (s: Slot) => (bound(s) ? 'var(--iee-err)' : on(s) ? 'color-mix(in srgb, var(--iee-accent) 55%, transparent)' : 'none');
  return (
    <svg class="iee-figure" viewBox="0 0 100 220" role="img" aria-label="You">
      <g stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
        <circle cx="50" cy="20" r="13" fill={fill('head')} />
        <path d="M44 34h12v8H44z" fill={fill('neck')} />
        <path d="M32 44h36l4 52H28z" fill={fill('torso')} />
        <path d="M32 46L14 104l7 3 17-50M68 46l18 58-7 3-17-50" fill={fill('arms')} />
        <path d="M12 104h10v12H12zM78 104h10v12H78z" fill={fill('hands')} />
        <path d="M28 96h44v12H28z" fill={fill('waist')} />
        <path d="M30 108h18l-2 92h-12zM52 108h18l-4 92H54z" fill={fill('legs')} />
        <path d="M30 200h17v10H24zM53 200h17l6 10H53z" fill={fill('feet')} />
      </g>
    </svg>
  );
}

function Grid({
  world,
  container,
  sel,
  mover,
  onItem,
  onCell,
  onLongPress,
}: {
  world: World;
  container: Item;
  sel: string | null;
  mover: { item: Item; rotated: boolean } | null;
  onItem: (id: string) => void;
  onCell: (containerId: string, x: number, y: number) => void;
  onLongPress: (id: string) => void;
}) {
  const [w, h] = container.container!.grid!;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const inside = contents(world, container.id).filter((i) => i.loc.at === 'in' && i.loc.x !== null && (!mover || i.id !== mover.item.id));
  const cells = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells.push({ x, y });
  const down = (id: string) => {
    pressed.current = false;
    timer.current = setTimeout(() => {
      pressed.current = true;
      onLongPress(id);
    }, 450);
  };
  const up = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <div class="iee-grid-wrap">
      <div class="iee-grid" style={{ gridTemplateColumns: `repeat(${w}, var(--iee-cell))`, gridTemplateRows: `repeat(${h}, var(--iee-cell))` }} data-testid={`iee-grid-${container.id}`}>
        {cells.map((c) => (
          <button
            key={`${c.x}-${c.y}`}
            type="button"
            class={`iee-cell${mover ? ' is-target' : ''}`}
            style={{ gridColumn: c.x + 1, gridRow: c.y + 1 }}
            onClick={() => mover && onCell(container.id, c.x, c.y)}
            aria-label={mover ? `Place at column ${c.x + 1}, row ${c.y + 1}` : `Empty cell`}
            tabIndex={mover ? 0 : -1}
            data-testid={`iee-cell-${container.id}-${c.x}-${c.y}`}
          />
        ))}
        {inside.map((i) => {
          const loc = i.loc as { x: number; y: number; rotated: boolean };
          const [iw, ih] = footprint(i, loc.rotated);
          return (
            <button
              key={i.id}
              type="button"
              class={`iee-gitem ${overlays(i)}${sel === i.id ? ' is-sel' : ''}`}
              style={{ gridColumn: `${loc.x + 1} / span ${iw}`, gridRow: `${loc.y + 1} / span ${ih}`, pointerEvents: mover ? 'none' : 'auto' }}
              onPointerDown={() => down(i.id)}
              onPointerUp={up}
              onPointerLeave={up}
              onClick={() => {
                if (!pressed.current) onItem(i.id);
              }}
              onContextMenu={(e) => e.preventDefault()}
              data-testid={`iee-item-${i.id}`}
              title={i.name}
            >
              <ItemIcon item={i} />
              {(iw > 1 || ih > 1) && <span class="iee-gitem__name">{short(i.name, iw * 5)}</span>}
              {i.qty > 1 && <span class="iee-gitem__qty">{i.qty}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ItemPanel({ world, item, onClose, onMove, run }: { world: World; item: Item; onClose: () => void; onMove: () => void; run: (r: ActionResult) => void }) {
  const isWorn = item.loc.at === 'worn';
  const inHand = item.loc.at === 'hand';
  const here = isHere(world, item) && item.loc.at === 'place';
  const state = [item.state.wet > 40 && 'wet', item.state.bloody && 'bloodied', item.state.torn && 'torn', item.state.broken && 'broken', ...(item.gear ? gearWords(item.gear) : [])].filter(Boolean);
  const upkeep = upkeepOptions(world, item);
  return (
    <div class="iee-itempanel" role="dialog" aria-label={item.name} data-testid="iee-item-panel">
      <header>
        <ItemIcon item={item} />
        <strong>
          {item.qty > 1 ? `${item.qty} ` : ''}
          {item.name}
        </strong>
        <button type="button" class="iee-btn iee-btn--icon" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      <p class="iee-muted">
        {formatMass(totalWeight(world, item))}
        {state.length > 0 ? ` · ${state.join(', ')}` : ''}
        {item.uses !== null ? ` · ${item.uses === 0 ? 'empty' : `${item.uses} use${item.uses === 1 ? '' : 's'} left`}` : ''}
        {item.restraint?.locked ? ' · locked' : ''}
      </p>
      {item.description && <p>{item.description}</p>}
      <div class="iee-row">
        {(item.garment || item.restraint) && !isWorn && (
          <button type="button" class="iee-btn" onClick={() => run(wearAction(world, item))} data-testid="iee-act-wear">
            Wear
          </button>
        )}
        {isWorn && (
          <button type="button" class="iee-btn" onClick={() => run(takeOffAction(world, item))} data-testid="iee-act-takeoff">
            Take off
          </button>
        )}
        {!isWorn && !inHand && (
          <>
            <button type="button" class="iee-btn" onClick={() => run(holdAction(world, item, 'right'))} data-testid="iee-act-hold">
              Hold (right)
            </button>
            <button type="button" class="iee-btn" onClick={() => run(holdAction(world, item, 'left'))}>
              Hold (left)
            </button>
          </>
        )}
        {item.food && (
          <button type="button" class="iee-btn" onClick={() => run(consumeAction(world, item))} data-testid="iee-act-consume">
            {item.kind === 'drink' ? 'Drink' : 'Eat'}
          </button>
        )}
        {upkeep.map((u) => (
          <button type="button" class="iee-btn" key={u.id} onClick={() => run(u.result)} title={u.result.ok ? undefined : u.result.reason} data-testid={`iee-act-${u.id}`}>
            {u.label}
          </button>
        ))}
        {!isWorn && (
          <button type="button" class="iee-btn" onClick={onMove} data-testid="iee-act-move">
            Move
          </button>
        )}
        {here ? (
          <button type="button" class="iee-btn" onClick={() => run(pickUpAction(world, item))} data-testid="iee-act-pickup">
            Pick up
          </button>
        ) : (
          <button type="button" class="iee-btn" onClick={() => run(dropAction(world, item))} data-testid="iee-act-drop">
            Put down
          </button>
        )}
      </div>
    </div>
  );
}
