import { useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import type { World } from '../../core/world';
import { amountWords } from '../../systems/economy/money';
import { PLAYER } from '../../systems/people/schema';
import { atHome, BED_WORDS, booksToHand, DAY, defaultRoutine, LEISURE, LEISURE_KINDS, LOCK_WORDS, pantryDays, readingOf, ROUTINE_WORDS, seasonWork, tidyWord } from '../../systems/life/engine';
import type { LeisureKind } from '../../systems/life/engine';
import { inbox, letterDaysWords, letterHere } from '../../systems/life/letters';
import { ageOf, partnerWords, playerRecord, upcomingEvents } from '../../systems/life/lives';
import { liveMoodlets, moodOf, moodWord, PLAYER_SUBJECT } from '../../systems/life/mood';
import type { LetterVia, RoutineKind, RoutineSlot, Tenure } from '../../systems/life/schema';
import { LETTER_VIAS, ROUTINE_KINDS, TENURES } from '../../systems/life/schema';
import { ageWords, hourWords, jobLine } from '../../systems/life/views';
import { EMPLOYERS, noticeBoard } from '../../systems/living/engine';
import { livingLines } from '../../systems/living/index';
import { isCarried } from '../../systems/inventory/rules';
import { Select, TextField } from '../creator/widgets';
import { Sheet } from '../Drawer';

type Tab = 'today' | 'home' | 'people' | 'letters' | 'town';
const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'home', label: 'Home and work' },
  { id: 'people', label: 'People' },
  { id: 'letters', label: 'Letters' },
  { id: 'town', label: 'Town' },
];

const TENURE_LABELS: Record<Tenure, string> = {
  own: 'I own it',
  rent: 'I rent it',
  lodging: 'A lodging',
  staying: 'Staying with someone',
};
const VIA_LABELS: Record<LetterVia, string> = {
  carrier: 'The carrier (slow, cheap)',
  rider: 'A hired rider (fast)',
  ship: 'By ship',
  hand: 'By a traveller’s hand',
};
const HOURS = Array.from({ length: 24 }, (_, h) => ({
  id: String(h),
  name: hourWords(h),
}));

type Run = (r: string | null) => void;
interface TabProps {
  app: EngineApp;
  world: Readonly<World>;
  run: Run;
}

function Today({ app, world, run }: TabProps) {
  const mood = moodOf(world, PLAYER_SUBJECT);
  const feelings = liveMoodlets(world, PLAYER_SUBJECT).sort((a, b) => Math.abs(b.weight * b.stacks) - Math.abs(a.weight * a.stacks));
  const [note, setNote] = useState<string | null>(null);
  const r = world.life.routine;
  const [slots, setSlots] = useState<RoutineSlot[]>(r.slots.length ? r.slots : defaultRoutine(world));
  const [kind, setKind] = useState<LeisureKind>('rest');
  const [hours, setHours] = useState('2');
  const books = booksToHand(world);
  const [book, setBook] = useState(books[0]?.id ?? '');
  const wait = (h: number, routine: boolean) => {
    const res = app.waitFor(h, routine);
    if (res.error) run(res.error);
    else {
      run(null);
      setNote(res.reason ? `Stopped early: ${res.reason}.` : null);
    }
  };
  const setSlot = (i: number, changes: Partial<RoutineSlot>) => setSlots(slots.map((s, j) => (j === i ? { ...s, ...changes } : s)));
  const dirty = JSON.stringify(slots) !== JSON.stringify(r.slots);
  return (
    <>
      <div class="iee-card" data-testid="iee-life-mood">
        <h3>Mood: {moodWord(mood)}</h3>
        {feelings.length === 0 ? (
          <p class="iee-muted">Nothing much weighing on you or lifting you.</p>
        ) : (
          <ul class="iee-market__memory">
            {feelings.map((m) => (
              <li key={m.key}>
                {m.weight >= 0 ? '+ ' : '− '}
                {m.label}
                {m.stacks > 1 ? ` ×${m.stacks}` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div class="iee-card" data-testid="iee-life-wait">
        <h3>Let time pass</h3>
        <p class="iee-muted">Waiting stops if you get hungry, thirsty, cold or hurt, or if something happens.</p>
        <div class="iee-talk__chips">
          <button type="button" class="iee-chip" onClick={() => wait(1, false)} data-testid="iee-life-wait-1">
            An hour
          </button>
          <button type="button" class="iee-chip" onClick={() => wait(8, false)} data-testid="iee-life-wait-8">
            8 hours
          </button>
          <button type="button" class="iee-chip" disabled={!r.on} onClick={() => wait(24, true)} data-testid="iee-life-day">
            A day of routine
          </button>
          <button type="button" class="iee-chip" disabled={!r.on} onClick={() => wait(24 * 7, true)} data-testid="iee-life-week">
            A week of routine
          </button>
        </div>
        {note && (
          <p class="iee-hud__warning" data-testid="iee-life-wait-note">
            {note}
          </p>
        )}
      </div>
      <div class="iee-card" data-testid="iee-life-leisure">
        <h3>Time for yourself</h3>
        <Select
          label="What"
          value={kind}
          options={LEISURE_KINDS.map((k) => ({
            id: k,
            name: `${LEISURE[k].label}${LEISURE[k].home ? ' (at home)' : ''}`,
          }))}
          onChange={(v) => setKind(v as LeisureKind)}
          testid="iee-life-leisure-kind"
        />
        {kind === 'read' &&
          (books.length === 0 ? (
            <p class="iee-muted">You have nothing to read with you.</p>
          ) : (
            <Select
              label="Book"
              value={book}
              options={books.map((b) => {
                const rd = readingOf(world, b);
                return {
                  id: b.id,
                  name: `${b.name}${rd.finished ? ' (finished)' : rd.done > 0 ? ` (${Math.round((rd.done / Math.max(0.1, rd.hours)) * 100)}% read)` : ''}`,
                };
              })}
              onChange={setBook}
              testid="iee-life-book"
            />
          ))}
        <Select
          label="For"
          value={hours}
          options={['1', '2', '3', '4'].map((h) => ({
            id: h,
            name: `${h} hour${h === '1' ? '' : 's'}`,
          }))}
          onChange={setHours}
          testid="iee-life-leisure-hours"
        />
        <button type="button" class="iee-btn" onClick={() => run(app.spend(kind, Number(hours), kind === 'read' ? book || null : null))} data-testid="iee-life-leisure-go">
          Spend the time
        </button>
      </div>
      <div class="iee-card" data-testid="iee-life-routine">
        <h3>Daily routine</h3>
        <p class="iee-muted">{r.on ? 'Your days follow this when you let time pass.' : 'Off: set it up to let days pass on their own.'}</p>
        {slots.map((s, i) => (
          <div class="iee-life__slot" key={i}>
            <Select label="From" value={String(Math.floor(s.from))} options={HOURS} onChange={(v) => setSlot(i, { from: Number(v) })} />
            <Select label="To" value={String(Math.floor(s.to) % 24)} options={HOURS} onChange={(v) => setSlot(i, { to: Number(v) })} />
            <Select
              label="Doing"
              value={s.kind}
              options={ROUTINE_KINDS.map((k) => ({
                id: k,
                name: ROUTINE_WORDS[k],
              }))}
              onChange={(v) => setSlot(i, { kind: v as RoutineKind })}
            />
            <button type="button" class="iee-chip" onClick={() => setSlots(slots.filter((_, j) => j !== i))} aria-label="Remove">
              ✕
            </button>
          </div>
        ))}
        <div class="iee-talk__chips">
          <button type="button" class="iee-chip" disabled={slots.length >= 12} onClick={() => setSlots([...slots, { from: 12, to: 13, kind: 'rest', jobId: null, label: '' }])}>
            Add a slot
          </button>
          <button type="button" class="iee-chip" onClick={() => setSlots(defaultRoutine(world))} data-testid="iee-life-routine-suggest">
            Suggest one
          </button>
        </div>
        <div class="iee-talk__chips">
          <button type="button" class="iee-btn" disabled={slots.length === 0 || (!dirty && r.on)} onClick={() => run(app.setRoutine(slots, true))} data-testid="iee-life-routine-save">
            Keep this routine
          </button>
          {r.on && (
            <button type="button" class="iee-btn" onClick={() => run(app.setRoutine(r.slots, false))} data-testid="iee-life-routine-off">
              Turn it off
            </button>
          )}
        </div>
      </div>
    </>
  );
}

function HomeWork({ app, world, run }: TabProps) {
  const h = world.life.home;
  const [tenure, setTenure] = useState<Tenure>('rent');
  const here = atHome(world);
  const food = Object.values(world.items).filter((i) => i.food && isCarried(world, i));
  const jobs = Object.values(world.life.jobs);
  return (
    <>
      <div class="iee-card" data-testid="iee-life-home">
        <h3>Home</h3>
        {h ? (
          <>
            <p>
              {h.name}
              <span class="iee-muted">
                {' '}
                · {TENURE_LABELS[h.tenure].toLowerCase()}
                {here ? ' · you are here' : ''}
              </span>
            </p>
            <p class="iee-muted">
              {tidyWord(h.tidy)}; sleeping on {BED_WORDS[h.bed]}; {LOCK_WORDS[h.lock]}
              {h.hearth ? '; a hearth' : ''}.
            </p>
            <p data-testid="iee-life-pantry">Pantry: {pantryDays(h) >= 1 ? `about ${Math.round(pantryDays(h))} days of food` : 'nearly bare'}.</p>
            {here && (
              <div class="iee-talk__chips">
                <button type="button" class="iee-chip" onClick={() => run(app.eatFromPantry())} data-testid="iee-life-eat">
                  Eat from the pantry
                </button>
                {food.map((f) => (
                  <button type="button" class="iee-chip" key={f.id} onClick={() => run(app.storeFood(f.id))} data-testid="iee-life-store">
                    Put away {f.name}
                  </button>
                ))}
              </div>
            )}
            <button type="button" class="iee-btn" onClick={() => run(app.leaveHome())} data-testid="iee-life-leave">
              Give up this home
            </button>
          </>
        ) : (
          <>
            <p class="iee-muted">No home on record. Make the place where you are your home once the story has settled it.</p>
            <Select label="How" value={tenure} options={TENURES.map((t) => ({ id: t, name: TENURE_LABELS[t] }))} onChange={(v) => setTenure(v as Tenure)} testid="iee-life-tenure" />
            <button type="button" class="iee-btn" onClick={() => run(app.liveHere(tenure))} data-testid="iee-life-live-here">
              Live here
            </button>
          </>
        )}
      </div>
      <div class="iee-card" data-testid="iee-life-jobs">
        <h3>Work</h3>
        {jobs.length === 0 && <p class="iee-muted">No work. Look at the notice board in town, or take work in the story.</p>}
        {jobs.map((j) => (
          <div key={j.id} class="iee-life__job" data-testid="iee-life-job">
            <p>{j.status === 'employed' ? jobLine(world, j) : `${j.title} for ${j.employer.name} (${j.status === 'quit' ? 'you left' : 'let go'})`}</p>
            {j.status === 'employed' && (
              <p class="iee-muted">
                {j.shifts} shifts worked{j.missed ? `, ${j.missed} missed` : ''}; paid {amountWords(world, j.wageSg)} a day.
              </p>
            )}
            {j.status === 'employed' && (
              <div class="iee-talk__chips">
                <button type="button" class="iee-chip" disabled={j.readySg <= 0.005} onClick={() => run(app.collectPay(j.id))} data-testid="iee-life-collect">
                  Collect wages
                </button>
                <button type="button" class="iee-chip" onClick={() => run(app.quitJob(j.id))} data-testid="iee-life-quit">
                  Quit
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function People({ app, world, run }: TabProps) {
  const now = world.clock.seconds;
  const r = playerRecord(world);
  const goals = Object.values(world.life.ambitions).filter((a) => a.subject === PLAYER);
  const [goal, setGoal] = useState('');
  const others = Object.values(world.life.records).filter((x) => x.subject !== PLAYER && world.npcs[x.subject]?.nameKnown);
  const heirOptions = [{ id: '', name: 'Nobody named' }, ...r.children.map((c) => ({ id: `c:${c.name}`, name: c.name })), ...(r.partner ? [{ id: `p:${r.partner.name}`, name: r.partner.name }] : [])];
  const heirValue = world.life.heir ? (r.children.some((c) => c.name === world.life.heir!.name) ? `c:${world.life.heir.name}` : `p:${world.life.heir.name}`) : '';
  const pickHeir = (v: string) => {
    if (!v) return run(app.setHeir(null));
    const name = v.slice(2);
    const npcId = v.startsWith('c:') ? (r.children.find((c) => c.name === name)?.npcId ?? null) : (r.partner?.npcId ?? null);
    run(app.setHeir({ npcId, name }));
  };
  return (
    <>
      <div class="iee-card" data-testid="iee-life-family">
        <h3>Family</h3>
        {partnerWords(r) ? <p>{partnerWords(r)}</p> : <p class="iee-muted">No partner.</p>}
        {r.children.map((c) => (
          <p key={c.name}>
            {c.name}, {ageWords(ageOf({ born: c.born }, now))}
            {c.traits.length ? <span class="iee-muted"> ({c.traits.join(', ')})</span> : null}
          </p>
        ))}
        {r.pregnancy?.known && <p>With child, due in about {Math.max(1, Math.round((r.pregnancy.due - now) / (7 * DAY)))} weeks.</p>}
        <Select label="Heir" value={heirValue} options={heirOptions} onChange={pickHeir} testid="iee-life-heir" />
      </div>
      <div class="iee-card" data-testid="iee-life-goals">
        <h3>What you want from life</h3>
        {goals.map((a) => (
          <div key={a.id} class="iee-life__goal">
            <p>
              {a.text}
              <span class="iee-muted"> · {a.status === 'open' ? `${Math.round(a.progress * 100)}% of the way` : a.status}</span>
            </p>
            {a.status === 'open' && (
              <div class="iee-talk__chips">
                <button type="button" class="iee-chip" onClick={() => run(app.setAmbitionStatus(a.id, 'achieved'))}>
                  Done
                </button>
                <button type="button" class="iee-chip" onClick={() => run(app.setAmbitionStatus(a.id, 'abandoned'))}>
                  Let it go
                </button>
              </div>
            )}
          </div>
        ))}
        <TextField label="A new goal" value={goal} onChange={setGoal} placeholder="Own a house by the sea" max={200} testid="iee-life-goal" />
        <button
          type="button"
          class="iee-btn"
          disabled={!goal.trim()}
          onClick={() => {
            const e = app.addAmbition(goal);
            run(e);
            if (!e) setGoal('');
          }}
          data-testid="iee-life-goal-add"
        >
          Set my heart on it
        </button>
      </div>
      <div class="iee-card" data-testid="iee-life-events">
        <h3>Coming up</h3>
        {upcomingEvents(world, 60).length === 0 && <p class="iee-muted">No weddings or funerals you know of.</p>}
        {upcomingEvents(world, 60).map((e) => (
          <div key={e.id}>
            <p>
              {e.text} <span class="iee-muted">· in {Math.max(0, Math.round((e.when - now) / DAY))} days</span>
            </p>
            {e.attendable && (
              <button type="button" class="iee-chip" disabled={e.attended} onClick={() => run(app.attend(e.id))} data-testid="iee-life-attend">
                {e.attended ? 'You mean to go' : 'I will go'}
              </button>
            )}
          </div>
        ))}
      </div>
      {others.length > 0 && (
        <div class="iee-card" data-testid="iee-life-others">
          <h3>Other people’s lives</h3>
          {others.slice(0, 20).map((x) => {
            const n = world.npcs[x.subject]!;
            const parts = [ageWords(ageOf(x, now)), partnerWords(x), x.children.length ? `${x.children.length} child${x.children.length > 1 ? 'ren' : ''}` : ''].filter(Boolean);
            const m = moodOf(world, x.subject);
            return (
              <p key={x.subject}>
                {n.name}
                <span class="iee-muted">
                  {' '}
                  · {parts.join('; ') || 'little known'}
                  {Math.abs(m) >= 5 ? `; seems ${moodWord(m)}` : ''}
                </span>
              </p>
            );
          })}
        </div>
      )}
    </>
  );
}

function Letters({ app, world, run }: TabProps) {
  const now = world.clock.seconds;
  const mail = inbox(world);
  const people = Object.values(world.npcs).filter((n) => n.status === 'alive' && n.nameKnown && !world.scene.present.includes(n.id));
  const [to, setTo] = useState(people[0]?.id ?? '');
  const [text, setText] = useState('');
  const [via, setVia] = useState<LetterVia>('carrier');
  const sent = Object.values(world.life.letters)
    .filter((l) => !l.toPlayer)
    .sort((a, b) => b.sentAt - a.sentAt)
    .slice(0, 12);
  const read = Object.values(world.life.letters)
    .filter((l) => l.toPlayer && l.state === 'read')
    .sort((a, b) => b.arriveAt - a.arriveAt)
    .slice(0, 8);
  return (
    <>
      <div class="iee-card" data-testid="iee-life-inbox">
        <h3>Letters for you</h3>
        {mail.length === 0 && <p class="iee-muted">Nothing has come.</p>}
        {mail.map((l) => (
          <div key={l.id} data-testid="iee-life-letter">
            <p>
              From {l.from.name}
              {!letterHere(world, l) && <span class="iee-muted"> · waiting at {l.toPlaceId ? (world.places[l.toPlaceId]?.name ?? 'home') : 'home'}</span>}
            </p>
            <button type="button" class="iee-chip" disabled={!letterHere(world, l)} onClick={() => run(app.readLetter(l.id))} data-testid="iee-life-read-letter">
              Open it
            </button>
          </div>
        ))}
        {read.map((l) => (
          <details key={l.id}>
            <summary>From {l.from.name} (read)</summary>
            <p>{l.text}</p>
          </details>
        ))}
      </div>
      <div class="iee-card" data-testid="iee-life-write">
        <h3>Write a letter</h3>
        {people.length === 0 ? (
          <p class="iee-muted">You know nobody far away to write to.</p>
        ) : (
          <>
            <Select label="To" value={to} options={people.map((n) => ({ id: n.id, name: n.name }))} onChange={setTo} testid="iee-life-letter-to" />
            <TextField label="Letter" value={text} onChange={setText} multiline max={1500} testid="iee-life-letter-text" />
            <Select label="Send by" value={via} options={LETTER_VIAS.map((v) => ({ id: v, name: VIA_LABELS[v] }))} onChange={(v) => setVia(v as LetterVia)} testid="iee-life-letter-via" />
            <button
              type="button"
              class="iee-btn"
              disabled={!to || !text.trim()}
              onClick={() => {
                const e = app.sendLetter(to, text, via);
                run(e);
                if (!e) setText('');
              }}
              data-testid="iee-life-letter-send"
            >
              Send it
            </button>
          </>
        )}
      </div>
      {sent.length > 0 && (
        <div class="iee-card" data-testid="iee-life-sent">
          <h3>Sent</h3>
          {sent.map((l) => (
            <p key={l.id}>
              To {l.to.name}
              <span class="iee-muted"> · {l.state === 'travelling' ? `on its way, ${letterDaysWords(l, now)}` : l.answered ? 'answered' : 'delivered, as far as you know'}</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

function Town({ app, world, run }: TabProps) {
  const board = noticeBoard(world, seasonWork(world), { employer: EMPLOYERS });
  const lines = livingLines(world).filter((l) => !l.startsWith('['));
  return (
    <>
      <div class="iee-card" data-testid="iee-life-town">
        <h3>Around here</h3>
        {lines.length === 0 ? (
          <p class="iee-muted">Nothing much to note.</p>
        ) : (
          <ul class="iee-market__memory">
            {lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        )}
      </div>
      <div class="iee-card" data-testid="iee-life-board">
        <h3>Notice board</h3>
        {board.length === 0 ? (
          <p class="iee-muted">There is no notice board here.</p>
        ) : (
          <>
            {board.map((n, i) => (
              <div key={i} data-testid="iee-life-notice">
                <p>{n.text}</p>
                {n.job && (
                  <button
                    type="button"
                    class="iee-chip"
                    onClick={() => run(app.takeBoardJob(n.job!))}
                    disabled={Object.values(world.life.jobs).some((j) => j.status === 'employed' && j.title === n.job!.title)}
                    data-testid="iee-life-take-job"
                  >
                    Take this work
                  </button>
                )}
              </div>
            ))}
            <button type="button" class="iee-btn" onClick={() => run(app.readBoard())} data-testid="iee-life-read-board">
              Stop and read it (5 minutes)
            </button>
          </>
        )}
      </div>
    </>
  );
}

export function LifeSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  const [tab, setTab] = useState<Tab>('today');
  const [error, setError] = useState<string | null>(null);
  if (!world) {
    return (
      <Sheet title="Life">
        <p class="iee-muted">No world loaded.</p>
      </Sheet>
    );
  }
  const run: Run = (r) => setError(r);
  const props = { app, world, run };
  return (
    <Sheet title="Life">
      <div class="iee-talk__chips" role="tablist">
        {TABS.map((t) => (
          <button type="button" key={t.id} role="tab" aria-selected={tab === t.id} class={`iee-chip${tab === t.id ? ' is-on' : ''}`} onClick={() => setTab(t.id)} data-testid={`iee-life-tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      {error && <p class="iee-hud__warning">{error}</p>}
      {tab === 'today' && <Today {...props} />}
      {tab === 'home' && <HomeWork {...props} />}
      {tab === 'people' && <People {...props} />}
      {tab === 'letters' && <Letters {...props} />}
      {tab === 'town' && <Town {...props} />}
    </Sheet>
  );
}
