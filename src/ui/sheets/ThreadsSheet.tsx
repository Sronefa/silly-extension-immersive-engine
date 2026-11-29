import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import type { DirectorConfig, Preset, Theme } from '../../systems/director';
import { PRESET_CONFIG, PRESETS, THEMES } from '../../systems/director';
import type { Thread } from '../../systems/threads';
import { activeThreads, closedThreads, deadlineWords, STATUS_WORDS } from '../../systems/threads';
import { calendarFor } from '../../systems/time';
import { formatDate } from '../../systems/time/calendar';
import { TextField, WordSlider } from '../creator/widgets';
import { Sheet } from '../Drawer';

type Tab = 'active' | 'chronicle' | 'director';
const TABS: { id: Tab; label: string }[] = [
  { id: 'active', label: 'Under way' },
  { id: 'chronicle', label: 'Chronicle' },
  { id: 'director', label: 'Director' },
];

const PRESET_WORDS: Record<Preset, { name: string; about: string }> = {
  chronicler: { name: 'Chronicler', about: 'Realistic and unhurried; quiet days are common.' },
  saga: { name: 'Saga', about: 'Arcs build and pay off; a little more happens.' },
  cruel: { name: 'Cruel', about: 'The world is hard and rarely warns you.' },
  wild: { name: 'Wild', about: 'Lively and surprising, still with causes.' },
};

const freqWord = (v: number) => (v < 0.2 ? 'rare' : v < 0.45 ? 'now and then' : v < 0.7 ? 'often' : 'all the time');
const darkWord = (v: number) => (v < 0.25 ? 'gentle' : v < 0.5 ? 'grounded' : v < 0.75 ? 'harsh' : 'grim');
const themeWord = (v: number | undefined) => (v === 0 ? 'never' : v !== undefined && v > 1 ? 'more' : 'as it comes');

function people(world: Readonly<World>, t: Thread): string {
  const names = t.stakeholders.filter((s) => !t.giver || s.name !== t.giver.name).map((s) => {
    const n = s.npcId ? world.npcs[s.npcId] : undefined;
    const name = n ? (n.nameKnown ? n.name : n.knownAs || n.name) : s.name;
    return s.interest ? `${name} (${s.interest})` : name;
  });
  return names.join(', ');
}

function ThreadCard({ app, world, t, run }: { app: EngineApp; world: Readonly<World>; t: Thread; run: (r: string | null) => void }) {
  const [notes, setNotes] = useState(t.notes);
  const due = t.deadline !== null && t.deadline - world.clock.seconds < 2 * 86400;
  return (
    <div class={`iee-card${due ? ' iee-card--alert' : ''}`} data-testid="iee-thread">
      <h3>{t.title}</h3>
      <p>{t.goal}</p>
      {t.giver && <p class="iee-muted">Asked by {t.giver.name}.</p>}
      {t.deadline !== null && <p class={due ? 'iee-hud__warning' : ''} data-testid="iee-thread-deadline">Deadline: {deadlineWords(world, t)}.</p>}
      {t.reward && <p class="iee-muted">Agreed: {t.reward}.</p>}
      {t.facts.length > 0 && (
        <>
          <h4>What you know</h4>
          <ul class="iee-market__memory">
            {t.facts.map((f, i) => (
              <li key={i}>{f.text}</li>
            ))}
          </ul>
        </>
      )}
      {t.leads.length > 0 && (
        <>
          <h4>Leads</h4>
          <ul class="iee-thread__leads" data-testid="iee-thread-leads">
            {t.leads.map((l) => (
              <li key={l.id} class={l.done ? 'is-done' : ''}>
                {l.done ? '✓ ' : '• '}
                {l.text}
                {l.placeId && world.places[l.placeId]?.nameKnown ? <span class="iee-muted"> ({world.places[l.placeId]!.name})</span> : null}
              </li>
            ))}
          </ul>
        </>
      )}
      {people(world, t) && <p class="iee-muted">People: {people(world, t)}.</p>}
      {t.rivals.length > 0 && <p class="iee-muted">Also after it: {t.rivals.join(', ')}.</p>}
      {t.progress.length > 0 && <p class="iee-muted">Last: {t.progress[t.progress.length - 1]!.text}</p>}
      <details class="iee-thread__notes">
        <summary>Your notes</summary>
        <TextField label="Notes" value={notes} onChange={setNotes} multiline max={2000} testid="iee-thread-notes" />
        <button type="button" class="iee-btn" disabled={notes === t.notes} onClick={() => run(app.threadNote(t.id, notes))} data-testid="iee-thread-notes-save">
          Keep notes
        </button>
      </details>
      <button type="button" class="iee-btn" onClick={() => run(app.dropThread(t.id))} data-testid="iee-thread-drop">
        Let it go
      </button>
    </div>
  );
}

function Active({ app, world, run }: { app: EngineApp; world: Readonly<World>; run: (r: string | null) => void }) {
  const list = activeThreads(world);
  if (list.length === 0) return <p class="iee-muted">Nothing under way. Threads appear when you take something up in the story.</p>;
  return (
    <>
      {list.map((t) => (
        <ThreadCard key={`${t.id}:${t.notes.length}`} app={app} world={world} t={t} run={run} />
      ))}
    </>
  );
}

function Chronicle({ app, world, run }: { app: EngineApp; world: Readonly<World>; run: (r: string | null) => void }) {
  const cal = calendarFor(world);
  const list = closedThreads(world);
  if (list.length === 0) return <p class="iee-muted">The chronicle is empty so far.</p>;
  return (
    <>
      {list.map((t) => (
        <div class="iee-card" key={t.id} data-testid="iee-chronicle">
          <h3>
            {t.title} <span class="iee-muted">· {STATUS_WORDS[t.status]}</span>
          </h3>
          <p class="iee-muted">
            {formatDate(t.openedAt, cal)} to {formatDate(t.closedAt ?? t.openedAt, cal)}
          </p>
          {t.epilogue && <p data-testid="iee-chronicle-epilogue">{t.epilogue}</p>}
          {t.changes.length > 0 && (
            <ul class="iee-market__memory" data-testid="iee-chronicle-changes">
              {t.changes.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
          {t.status !== 'done' && (
            <button type="button" class="iee-btn" onClick={() => run(app.dropThread(t.id))} data-testid="iee-thread-reopen">
              Take it up again
            </button>
          )}
        </div>
      ))}
    </>
  );
}

function DirectorTab({ app, world, run }: { app: EngineApp; world: Readonly<World>; run: (r: string | null) => void }) {
  const c = world.director.config;
  const [draft, setDraft] = useState<DirectorConfig>(c);
  const [never, setNever] = useState(c.neverTouch.join(', '));
  const set = (changes: Partial<DirectorConfig>) => setDraft({ ...draft, ...changes });
  const save = () => {
    const list = never
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 20);
    run(app.setDirector({ ...draft, neverTouch: list }));
  };
  const cycle = (t: Theme) => {
    const v = draft.themes[t];
    const next = v === undefined || v === 1 ? 2 : v > 1 ? 0 : 1;
    set({ themes: { ...draft.themes, [t]: next } });
  };
  const dirty = JSON.stringify({ ...draft, neverTouch: never }) !== JSON.stringify({ ...c, neverTouch: c.neverTouch.join(', ') });
  return (
    <>
      <div class="iee-card" data-testid="iee-director">
        <h3>How the story is pushed</h3>
        <div class="iee-talk__chips" role="radiogroup">
          {PRESETS.map((p) => (
            <button
              type="button"
              role="radio"
              key={p}
              aria-checked={draft.preset === p}
              class={`iee-chip${draft.preset === p ? ' is-on' : ''}`}
              onClick={() => setDraft({ ...draft, preset: p, ...PRESET_CONFIG[p] })}
              data-testid={`iee-director-preset-${p}`}
            >
              {PRESET_WORDS[p].name}
            </button>
          ))}
        </div>
        <p class="iee-muted">{PRESET_WORDS[draft.preset].about}</p>
        <WordSlider label="Things happen" value={Math.round(draft.frequency * 100)} word={freqWord(draft.frequency)} onChange={(v) => set({ frequency: v / 100 })} testid="iee-director-frequency" />
        <WordSlider label="Darkness" value={Math.round(draft.darkness * 100)} word={darkWord(draft.darkness)} onChange={(v) => set({ darkness: v / 100 })} testid="iee-director-darkness" />
        <label class="iee-check">
          <input type="checkbox" checked={draft.followGoals} onChange={(e) => set({ followGoals: (e.target as HTMLInputElement).checked })} data-testid="iee-director-goals" />
          Follow my goals and threads first
        </label>
      </div>
      <div class="iee-card">
        <h3>Themes</h3>
        <p class="iee-muted">Tap to cycle: as it comes, more, never.</p>
        <div class="iee-talk__chips">
          {THEMES.map((t) => (
            <button type="button" key={t} class={`iee-chip${draft.themes[t] === 0 ? ' is-off' : draft.themes[t] !== undefined && draft.themes[t]! > 1 ? ' is-on' : ''}`} onClick={() => cycle(t)} data-testid={`iee-director-theme-${t}`}>
              {t}: {themeWord(draft.themes[t])}
            </button>
          ))}
        </div>
      </div>
      <div class="iee-card">
        <TextField label="Never bring in (comma separated)" value={never} onChange={setNever} max={600} testid="iee-director-never" />
        <TextField label="Your wish for the story" value={draft.direction} onChange={(v) => set({ direction: v })} multiline max={600} placeholder="A slow-burn intrigue at court; my brother should come back one day." testid="iee-director-direction" />
        <p class="iee-muted">
          Lucky breaks left: {world.director.budget === 0 ? 'none for now' : world.director.budget === 1 ? 'one' : world.director.budget}. They come back slowly and stay rare.
        </p>
        <button type="button" class="iee-btn" disabled={!dirty} onClick={save} data-testid="iee-director-save">
          Keep these settings
        </button>
      </div>
    </>
  );
}

/** Threads (W4): what is under way, the chronicle of what closed, and how the director pushes the story. */
export function ThreadsSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [tab, setTab] = useState<Tab>('active');
  const [error, setError] = useState<string | null>(null);
  if (!world) return <Sheet title="Threads">No world loaded.</Sheet>;
  return (
    <Sheet title="Threads">
      <div class="iee-talk__chips" role="tablist">
        {TABS.map((t) => (
          <button type="button" role="tab" key={t.id} class={`iee-chip${tab === t.id ? ' is-on' : ''}`} aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`iee-threads-tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'active' && <Active app={app} world={world} run={setError} />}
      {tab === 'chronicle' && <Chronicle app={app} world={world} run={setError} />}
      {tab === 'director' && <DirectorTab app={app} world={world} run={setError} />}
      {error && <p class="iee-hud__warning">{error}</p>}
    </Sheet>
  );
}
