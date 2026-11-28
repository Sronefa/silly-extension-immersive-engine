import { useEffect, useState } from 'preact/hooks';
import { applySuggestion, lookDetailsJob, suggestJob } from '../../ai/creator';
import type { EngineApp } from '../../app';
import { beginStory } from '../../begin';
import { readFile, shrinkImage } from '../../media/image';
import type { StepId } from '../../systems/creator';
import { appearanceText, budget, LOOKS, lookPrompt, problems, startOf, STEP_LABELS, STEPS } from '../../systems/creator';
import { Sheet } from '../Drawer';
import { closeSheet } from '../state';
import { AttributesStep, BackgroundStep, BodyStep, EsotericStep, GearStep, LookStep, MagicStep, MindStep, ModeStep, OriginStep, SkillsStep, StartStep, STEP_HELP } from './steps';
import { draft, edit, portrait, resetCreator, saveTemplate, step } from './store';
import { TextField } from './widgets';

/**
 * The character creator: thirteen steps, body first, one screen each, with a sticky budget bar (Balanced) and
 * an "AI suggests" button on every step that fills only that step from the player's idea. Ends in the review
 * with the portrait (made, regenerated, uploaded or copied out) and "Begin".
 */

const LOG = '[Immersive Engine]';

export function CreatorSheet({ app }: { app: EngineApp }) {
  const d = draft.value;
  const s = step.value;
  const b = budget(d);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const i = STEPS.indexOf(s);
  const go = (to: StepId) => {
    step.value = to;
    setError(null);
    document.querySelector('.iee-creator .iee-sheet__body')?.scrollTo?.({ top: 0 });
  };
  const ai = app.settings.value.tracker.extraction;

  const suggest = async () => {
    setBusy('suggest');
    setError(null);
    try {
      const out = await app.gateway.run(suggestJob(s, d.concept, d));
      edit((x) => applySuggestion(x, s, out));
    } catch (e) {
      setError(`The AI could not suggest: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const details = async () => {
    setBusy('details');
    try {
      const out = await app.gateway.run(lookDetailsJob(d));
      edit((x) => void (x.look.details = [...new Set([...x.look.details, ...out.details])].slice(0, 12)));
    } catch (e) {
      setError(`The AI could not add details: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div class="iee-creator">
      <Sheet
        title="New character"
        actions={
          <button type="button" class="iee-btn" onClick={resetCreator} data-testid="iee-cr-reset">
            Start over
          </button>
        }
      >
        <nav class="iee-steps" aria-label="Creator steps" data-testid="iee-cr-steps">
          {STEPS.map((id, n) => (
            <button key={id} type="button" class={`iee-step${id === s ? ' is-on' : ''}${n < i ? ' is-done' : ''}`} aria-current={id === s ? 'step' : undefined} onClick={() => go(id)} data-id={id}>
              {n + 1}. {STEP_LABELS[id]}
            </button>
          ))}
        </nav>
        {d.mode === 'balanced' && (
          <div class={`iee-budget${b.left < 0 ? ' is-over' : ''}`} data-testid="iee-cr-budget">
            {b.left >= 0 ? `${b.left} point${b.left === 1 ? '' : 's'} left` : `${-b.left} points over budget`}
          </div>
        )}
        <header class="iee-stephead">
          <h3>{STEP_LABELS[s]}</h3>
          <p class="iee-muted">{STEP_HELP[s]}</p>
          {ai && s !== 'review' && s !== 'mode' && (
            <button type="button" class="iee-btn" disabled={!!busy || !d.concept.trim()} title={d.concept.trim() ? '' : 'Write your idea in the first step'} onClick={() => void suggest()} data-testid="iee-cr-suggest">
              {busy === 'suggest' ? 'Thinking…' : 'AI suggests'}
            </button>
          )}
        </header>
        {error && (
          <p class="iee-error" role="alert">
            {error}
          </p>
        )}
        <div class="iee-stepbody" data-testid={`iee-cr-step-${s}`}>
          {s === 'mode' && <ModeStep d={d} />}
          {s === 'origin' && <OriginStep d={d} />}
          {s === 'body' && <BodyStep d={d} />}
          {s === 'look' && <LookStep d={d} busy={busy === 'details'} onDetails={() => void details()} />}
          {s === 'background' && <BackgroundStep d={d} />}
          {s === 'start' && <StartStep d={d} />}
          {s === 'attributes' && <AttributesStep d={d} />}
          {s === 'skills' && <SkillsStep d={d} />}
          {s === 'magic' && <MagicStep d={d} />}
          {s === 'mind' && <MindStep d={d} />}
          {s === 'esoteric' && <EsotericStep d={d} />}
          {s === 'gear' && <GearStep d={d} />}
          {s === 'review' && <ReviewStep app={app} />}
        </div>
        <footer class="iee-stepnav">
          <button type="button" class="iee-btn" disabled={i === 0} onClick={() => go(STEPS[i - 1]!)} data-testid="iee-cr-back">
            Back
          </button>
          {s !== 'review' && (
            <button type="button" class="iee-btn iee-btn--primary" onClick={() => go(STEPS[i + 1]!)} data-testid="iee-cr-next">
              Next: {STEP_LABELS[STEPS[i + 1]!]}
            </button>
          )}
        </footer>
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------

function ReviewStep({ app }: { app: EngineApp }) {
  const d = draft.value;
  const b = budget(d);
  const issues = problems(d);
  const p = portrait.value;
  const prompt = lookPrompt(d, 'portrait');
  const hasStory = app.host.getChat().length > 1;
  const [newChat, setNewChat] = useState(hasStory && app.host.canStartChat());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tname, setTname] = useState('');
  const canPaint = app.host.images.available() && app.settings.value.images.mode !== 'off';

  // A changed look unlocks a portrait made from the old one.
  useEffect(() => {
    if (p && p.locked && p.prompt !== prompt.prompt && p.source === 'generated') portrait.value = { ...p, locked: false };
  }, [prompt.prompt]);

  const paint = async () => {
    setBusy('paint');
    setError(null);
    try {
      const url = await app.host.images.generate({ prompt: prompt.prompt, negative: prompt.negative, width: prompt.width, height: prompt.height });
      portrait.value = { url, prompt: prompt.prompt, source: 'generated', locked: false };
    } catch (e) {
      setError(`No picture: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      const url = await shrinkImage(await readFile(file), 768);
      portrait.value = { url, prompt: prompt.prompt, source: 'uploaded', locked: true };
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${prompt.prompt}\n\nNegative: ${prompt.negative}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copy is blocked here; select the prompt below and copy it by hand.');
    }
  };
  const begin = async () => {
    setBusy('begin');
    setError(null);
    try {
      const result = await beginStory(app, d, { newChat, portrait: p && p.locked ? { url: p.url, prompt: p.prompt, source: p.source } : null, onStep: (t) => setBusy(`begin:${t}`) });
      if (result.notes.length > 0) console.info(LOG, 'Creator notes', result.notes);
      portrait.value = null;
      closeSheet();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(null);
    }
  };

  return (
    <>
      <TextField label="Name" value={d.name} max={80} onChange={(v) => edit((x) => void (x.name = v))} testid="iee-cr-name" />
      <section class="iee-card" data-testid="iee-cr-summary">
        <p>
          <strong>{d.name || 'Unnamed'}</strong>, {LOOKS.presets[d.preset]?.name ?? d.race}. {appearanceText(d)}
        </p>
        <p class="iee-muted">Starts: {startOf(d).name}.</p>
      </section>

      <section class="iee-card iee-portrait" data-testid="iee-cr-portrait">
        <h3>Portrait</h3>
        {p ? <img src={p.url} alt={`Portrait of ${d.name || 'your character'}`} class="iee-portrait__img" data-testid="iee-cr-portrait-img" /> : <p class="iee-muted">No portrait yet. You can also begin without one.</p>}
        <div class="iee-row iee-wrap">
          {canPaint && (
            <button type="button" class="iee-btn" disabled={!!busy} onClick={() => void paint()} data-testid="iee-cr-paint">
              {busy === 'paint' ? 'Painting…' : p ? 'Paint again' : 'Paint it'}
            </button>
          )}
          <button type="button" class="iee-btn" onClick={() => void copy()} data-testid="iee-cr-copy">
            {copied ? 'Copied' : 'Copy the prompt'}
          </button>
          <label class="iee-btn">
            Upload
            <input type="file" accept="image/*" class="iee-hidden" onChange={(e) => void upload((e.target as HTMLInputElement).files?.[0])} data-testid="iee-cr-upload" />
          </label>
          {p && (
            <label class="iee-check">
              <input type="checkbox" checked={p.locked} onChange={(e) => (portrait.value = { ...p, locked: (e.target as HTMLInputElement).checked })} data-testid="iee-cr-lock" />
              Lock this look
            </label>
          )}
        </div>
        {!canPaint && <p class="iee-muted">Picture making is off or not set up in SillyTavern. Copy the prompt into any image tool and upload the result.</p>}
        <details>
          <summary>Prompt</summary>
          <p class="iee-mono">{prompt.prompt}</p>
          <p class="iee-mono iee-muted">Negative: {prompt.negative}</p>
        </details>
      </section>

      {d.mode === 'balanced' && (
        <details class="iee-card" data-testid="iee-cr-costs">
          <summary>
            Points: {b.left} left (budget {b.total}, hard choices give points back)
          </summary>
          <ul class="iee-list">
            {b.lines.map((l, n) => (
              <li key={`${l.label}-${n}`} class="iee-row">
                <button type="button" class="iee-linkbtn iee-grow" onClick={() => (step.value = l.step)}>
                  {l.label}
                </button>
                <span>{l.cost > 0 ? l.cost : `+${-l.cost}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div class="iee-row">
        <input type="text" class="iee-input" placeholder="Save as…" value={tname} maxLength={60} onInput={(e) => setTname((e.target as HTMLInputElement).value)} />
        <button
          type="button"
          class="iee-btn"
          disabled={!(tname.trim() || d.name.trim())}
          onClick={() => {
            void saveTemplate(tname.trim() || d.name.trim());
            setTname('');
          }}
          data-testid="iee-cr-save"
        >
          Save character
        </button>
      </div>

      {issues.length > 0 && (
        <ul class="iee-error" data-testid="iee-cr-problems">
          {issues.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {error && (
        <p class="iee-error" role="alert">
          {error}
        </p>
      )}
      {app.host.canStartChat() && (
        <label class="iee-check">
          <input type="checkbox" checked={newChat} onChange={(e) => setNewChat((e.target as HTMLInputElement).checked)} data-testid="iee-cr-newchat" />
          Start a new chat for this story{hasStory ? ' (this chat already has one)' : ''}
        </label>
      )}
      {p && !p.locked && <p class="iee-muted">The portrait is kept only when it is locked.</p>}
      <button type="button" class="iee-btn iee-btn--primary iee-begin" disabled={issues.length > 0 || !!busy} onClick={() => void begin()} data-testid="iee-cr-begin">
        {busy?.startsWith('begin') ? `${busy.slice(6) || 'Starting'}…` : 'Begin the story'}
      </button>
    </>
  );
}
