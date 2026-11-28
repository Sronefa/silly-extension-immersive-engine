import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { Patch } from '../../core/patch';
import type { Npc, Place, World } from '../../core/world';
import { NPC_STATUSES, PLACE_KINDS } from '../../core/world';
import { calendarFor, daysInMonth, fromSeconds, toSeconds } from '../../systems/time';
import { valueOf } from '../../systems/tracker';
import { slug } from '../../systems/tracker/delta';
import { TENSION_SCALE } from '../../systems/world';
import { describe } from '../../systems/tracker';
import { Sheet } from '../Drawer';

/**
 * The manual edit panel: the exact truth, editable. Every save goes through typed patches as a "user"
 * correction, so it is logged, validated and survives swipes of the latest reply.
 */
export function EditPanel({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  if (!world) return <Sheet title="Edit state">No world loaded.</Sheet>;

  const save = (label: string, patches: Patch[]) => {
    try {
      app.correct(patches, 'user');
      setError(null);
      setSaved(label);
    } catch (e) {
      setSaved(null);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet title="Edit state">
      <p class="iee-muted">This is the exact truth, including what your character does not know. Changes are kept even if you swipe the last reply.</p>
      {error && (
        <p class="iee-error" data-testid="iee-edit-error">
          {error}
        </p>
      )}
      {saved && <p class="iee-ok">Saved: {saved}.</p>}
      <TimeEditor world={world} save={save} />
      <PlayerEditor world={world} save={save} />
      <PlaceEditor world={world} save={save} />
      <SceneEditor world={world} save={save} />
      <PeopleEditor world={world} save={save} />
    </Sheet>
  );
}

type Save = (label: string, patches: Patch[]) => void;

function Field({ label, children }: { label: string; children: preact.ComponentChildren }) {
  return (
    <label class="iee-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function TimeEditor({ world, save }: { world: World; save: Save }) {
  const cal = calendarFor(world);
  const now = fromSeconds(world.clock.seconds);
  const [d, setD] = useState({ year: now.year, month: now.month, day: now.day, time: `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}` });
  const [knowsTime, setKnowsTime] = useState(world.player.knowsTime);
  const [knowsDate, setKnowsDate] = useState(world.player.knowsDate);
  const apply = () => {
    const [h, m] = d.time.split(':').map(Number);
    const day = Math.min(d.day, daysInMonth(d.year, d.month));
    const seconds = toSeconds({ year: d.year, month: d.month, day, hour: h ?? 0, minute: m ?? 0 });
    const patches: Patch[] = [];
    if (seconds !== world.clock.seconds) patches.push({ type: 'clock.set', payload: { seconds } });
    if (knowsTime !== world.player.knowsTime || knowsDate !== world.player.knowsDate) patches.push({ type: 'player.set', payload: { knowsTime, knowsDate } });
    save('time', patches);
  };
  return (
    <details class="iee-card" open>
      <summary>Time</summary>
      <div class="iee-row">
        <Field label="Day">
          <input type="number" min={1} max={31} value={d.day} onInput={(e) => setD({ ...d, day: Number(e.currentTarget.value) })} data-testid="iee-edit-day" />
        </Field>
        <Field label="Month">
          <select value={d.month} onChange={(e) => setD({ ...d, month: Number(e.currentTarget.value) })}>
            {cal.months.map((m, i) => (
              <option key={m.name} value={i + 1}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Year">
          <input type="number" min={1} value={d.year} onInput={(e) => setD({ ...d, year: Number(e.currentTarget.value) })} />
        </Field>
        <Field label="Time">
          <input type="time" value={d.time} onInput={(e) => setD({ ...d, time: e.currentTarget.value })} data-testid="iee-edit-time" />
        </Field>
      </div>
      <label class="iee-check">
        <input type="checkbox" checked={knowsTime} onChange={(e) => setKnowsTime(e.currentTarget.checked)} /> Has a timepiece (sees the exact time)
      </label>
      <label class="iee-check">
        <input type="checkbox" checked={knowsDate} onChange={(e) => setKnowsDate(e.currentTarget.checked)} /> Knows the date
      </label>
      <button type="button" class="iee-btn iee-btn--primary" onClick={apply} data-testid="iee-save-time">
        Save time
      </button>
    </details>
  );
}

function PlayerEditor({ world, save }: { world: World; save: Save }) {
  const [p, setP] = useState({ name: world.player.name, race: world.player.race, appearance: world.player.appearance, activity: world.player.activity });
  return (
    <details class="iee-card">
      <summary>You</summary>
      <Field label="Name">
        <input value={p.name} onInput={(e) => setP({ ...p, name: e.currentTarget.value })} data-testid="iee-edit-player-name" />
      </Field>
      <Field label="Race">
        <input value={p.race} onInput={(e) => setP({ ...p, race: e.currentTarget.value })} />
      </Field>
      <Field label="Looks">
        <textarea rows={2} value={p.appearance} onInput={(e) => setP({ ...p, appearance: e.currentTarget.value })} />
      </Field>
      <Field label="Doing now">
        <input value={p.activity} onInput={(e) => setP({ ...p, activity: e.currentTarget.value })} />
      </Field>
      <button type="button" class="iee-btn iee-btn--primary" onClick={() => save('you', [{ type: 'player.set', payload: p }])} data-testid="iee-save-player">
        Save
      </button>
    </details>
  );
}

function placeOptions(world: World, skip?: string) {
  return Object.values(world.places)
    .filter((p) => p.id !== skip)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => (
      <option key={p.id} value={p.id}>
        {p.name}
      </option>
    ));
}

function PlaceEditor({ world, save }: { world: World; save: Save }) {
  const here = world.player.placeId ? world.places[world.player.placeId] : undefined;
  const [draft, setDraft] = useState<Place | null>(here ? { ...here } : null);
  const [newName, setNewName] = useState('');
  const move = (id: string) => save('location', [{ type: 'player.move', payload: { placeId: id || null } }]);
  const create = () => {
    const name = newName.trim();
    if (!name) return;
    let id = `p-${slug(name)}`;
    for (let i = 2; world.places[id]; i++) id = `p-${slug(name)}-${i}`;
    const place: Place = { id, name, knownAs: '', nameKnown: true, kind: 'other', parentId: here?.parentId ?? null, description: '', firstVisited: null };
    save(`new place ${name}`, [
      { type: 'place.upsert', payload: place },
      { type: 'player.move', payload: { placeId: id } },
    ]);
    setNewName('');
    setDraft(place);
  };
  return (
    <details class="iee-card">
      <summary>Place</summary>
      <Field label="You are in">
        <select value={world.player.placeId ?? ''} onChange={(e) => move(e.currentTarget.value)} data-testid="iee-edit-move">
          <option value="">(unknown)</option>
          {placeOptions(world)}
        </select>
      </Field>
      {draft && draft.id === world.player.placeId && (
        <div class="iee-sub">
          <Field label="True name">
            <input value={draft.name} onInput={(e) => setDraft({ ...draft, name: e.currentTarget.value })} />
          </Field>
          <label class="iee-check">
            <input type="checkbox" checked={draft.nameKnown} onChange={(e) => setDraft({ ...draft, nameKnown: e.currentTarget.checked })} /> You know its name
          </label>
          {!draft.nameKnown && (
            <Field label="You know it as">
              <input value={draft.knownAs} onInput={(e) => setDraft({ ...draft, knownAs: e.currentTarget.value })} />
            </Field>
          )}
          <div class="iee-row">
            <Field label="Kind">
              <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.currentTarget.value as Place['kind'] })}>
                {PLACE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Inside">
              <select value={draft.parentId ?? ''} onChange={(e) => setDraft({ ...draft, parentId: e.currentTarget.value || null })}>
                <option value="">(nothing)</option>
                {placeOptions(world, draft.id)}
              </select>
            </Field>
          </div>
          <Field label="Description">
            <textarea rows={2} value={draft.description} onInput={(e) => setDraft({ ...draft, description: e.currentTarget.value })} />
          </Field>
          <button
            type="button"
            class="iee-btn iee-btn--primary"
            onClick={() => {
              const { id, ...changes } = draft;
              save('place', [{ type: 'place.update', payload: { id, changes } }]);
            }}
          >
            Save place
          </button>
        </div>
      )}
      <div class="iee-row">
        <input placeholder="New place name" value={newName} onInput={(e) => setNewName(e.currentTarget.value)} data-testid="iee-new-place" />
        <button type="button" class="iee-btn" onClick={create} data-testid="iee-add-place">
          Add and move there
        </button>
      </div>
    </details>
  );
}

function SceneEditor({ world, save }: { world: World; save: Save }) {
  const [present, setPresent] = useState<string[]>(world.scene.present);
  const [mood, setMood] = useState(world.scene.mood);
  const [tension, setTension] = useState(describe(TENSION_SCALE, world.scene.tension));
  const people = Object.values(world.npcs).filter((n) => n.status !== 'dead');
  const apply = () => {
    const t = valueOf(TENSION_SCALE, tension) ?? world.scene.tension;
    save('scene', [
      { type: 'scene.present', payload: { ids: present } },
      { type: 'scene.set', payload: { mood, tension: t } },
    ]);
  };
  return (
    <details class="iee-card">
      <summary>Scene</summary>
      {people.length === 0 && <p class="iee-muted">No people tracked yet.</p>}
      {people.map((n) => (
        <label key={n.id} class="iee-check">
          <input
            type="checkbox"
            checked={present.includes(n.id)}
            onChange={(e) => setPresent(e.currentTarget.checked ? [...present, n.id] : present.filter((id) => id !== n.id))}
            data-testid={`iee-present-${n.id}`}
          />{' '}
          {n.name}
          {!n.nameKnown && n.knownAs ? ` ("${n.knownAs}")` : ''}
        </label>
      ))}
      <div class="iee-row">
        <Field label="Mood">
          <input value={mood} onInput={(e) => setMood(e.currentTarget.value)} />
        </Field>
        <Field label="Tension">
          <select value={tension} onChange={(e) => setTension(e.currentTarget.value)}>
            {TENSION_SCALE.bands.map((b) => (
              <option key={b.word} value={b.word}>
                {b.word}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <button type="button" class="iee-btn iee-btn--primary" onClick={apply} data-testid="iee-save-scene">
        Save scene
      </button>
    </details>
  );
}

function PeopleEditor({ world, save }: { world: World; save: Save }) {
  const [open, setOpen] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const people = Object.values(world.npcs).sort((a, b) => a.name.localeCompare(b.name));
  const add = () => {
    const name = newName.trim();
    if (!name) return;
    let id = `n-${slug(name)}`;
    for (let i = 2; world.npcs[id]; i++) id = `n-${slug(name)}-${i}`;
    const npc: Npc = {
      id, name, knownAs: '', nameKnown: true, description: '', placeId: world.player.placeId, status: 'alive', importance: 'background',
      firstSeen: world.clock.seconds, lastSeen: world.clock.seconds, secret: '',
    };
    save(`new person ${name}`, [
      { type: 'npc.upsert', payload: npc },
      { type: 'scene.present', payload: { ids: [...world.scene.present, id] } },
    ]);
    setNewName('');
  };
  return (
    <details class="iee-card">
      <summary>People ({people.length})</summary>
      {people.map((n) =>
        open === n.id ? (
          <NpcForm key={n.id} npc={n} save={save} close={() => setOpen(null)} />
        ) : (
          <button key={n.id} type="button" class="iee-listbtn" onClick={() => setOpen(n.id)} data-testid={`iee-npc-${n.id}`}>
            <strong>{n.name}</strong>
            <span class="iee-muted">
              {n.nameKnown ? '' : ` · known as "${n.knownAs}"`} · {n.status}
            </span>
          </button>
        ),
      )}
      <div class="iee-row">
        <input placeholder="Add a person (name)" value={newName} onInput={(e) => setNewName(e.currentTarget.value)} />
        <button type="button" class="iee-btn" onClick={add}>
          Add here
        </button>
      </div>
    </details>
  );
}

function NpcForm({ npc, save, close }: { npc: Npc; save: Save; close: () => void }) {
  const [d, setD] = useState({ ...npc });
  const { id, ...changes } = d;
  return (
    <div class="iee-sub">
      <Field label="True name">
        <input value={d.name} onInput={(e) => setD({ ...d, name: e.currentTarget.value })} data-testid="iee-npc-name" />
      </Field>
      <label class="iee-check">
        <input type="checkbox" checked={d.nameKnown} onChange={(e) => setD({ ...d, nameKnown: e.currentTarget.checked })} /> You know their name
      </label>
      <Field label="You know them as">
        <input value={d.knownAs} onInput={(e) => setD({ ...d, knownAs: e.currentTarget.value })} />
      </Field>
      <Field label="Looks">
        <textarea rows={2} value={d.description} onInput={(e) => setD({ ...d, description: e.currentTarget.value })} />
      </Field>
      <Field label="Secret (hidden from you)">
        <textarea rows={2} value={d.secret} onInput={(e) => setD({ ...d, secret: e.currentTarget.value })} />
      </Field>
      <div class="iee-row">
        <Field label="Status">
          <select value={d.status} onChange={(e) => setD({ ...d, status: e.currentTarget.value as Npc['status'] })}>
            {NPC_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Importance">
          <select value={d.importance} onChange={(e) => setD({ ...d, importance: e.currentTarget.value as Npc['importance'] })}>
            <option value="background">background</option>
            <option value="important">important</option>
          </select>
        </Field>
      </div>
      <div class="iee-row">
        <button
          type="button"
          class="iee-btn iee-btn--primary"
          onClick={() => {
            save(npc.name, [{ type: 'npc.update', payload: { id, changes } }]);
            close();
          }}
          data-testid="iee-npc-save"
        >
          Save
        </button>
        <button type="button" class="iee-btn" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          class="iee-btn iee-btn--danger"
          onClick={() => {
            save(`removed ${npc.name}`, [{ type: 'npc.remove', payload: { id } }]);
            close();
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}
