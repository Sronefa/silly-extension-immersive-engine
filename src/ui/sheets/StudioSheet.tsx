import { useEffect, useState } from 'preact/hooks';
import type { EngineApp } from '../../app';
import { readFile } from '../../media/image';
import { EMOTIONS } from '../../media/prompts';
import type { Asset, MediaKind } from '../../media/store';
import { npcLabel } from '../../systems/tracker/views';
import { Sheet } from '../Drawer';

/**
 * The image studio: pick a subject (you, a person you met, an item you carry), then make their portrait, an
 * emotion, the A-pose for the paper doll or an icon, with SillyTavern's image generation or by copying the
 * prompt into any tool and uploading the result. The album keeps every picture; tap one to make it current.
 */

function Thumb({ app, asset }: { app: EngineApp; asset: Asset }) {
  const [url, setUrl] = useState<string | null>(app.media.urlOf(asset.id));
  useEffect(() => {
    if (!url) void app.media.fetch(asset.id).then(setUrl);
  }, [asset.id]);
  return url ? <img src={url} alt={asset.title} loading="lazy" /> : <span class="iee-thumb__empty" />;
}

const KIND_LABEL: Record<MediaKind, string> = { portrait: 'Portrait', emotion: 'Emotion', apose: 'A-pose', icon: 'Icon', scene: 'Scene' };

export function StudioSheet({ app }: { app: EngineApp }) {
  const world = app.world.value;
  void app.media.version.value;
  const studio = app.studio;
  const [subject, setSubject] = useState('player');
  const [kind, setKind] = useState<MediaKind>('portrait');
  const [emotion, setEmotion] = useState('happy');
  const [note, setNote] = useState<string | null>(null);
  if (!world) return <Sheet title="Pictures">No world loaded.</Sheet>;

  const people = Object.values(world.npcs).filter((n) => n.importance !== 'background');
  const missing = new Set(studio.missing());
  const items = [...new Set(Object.values(world.items).map((i) => i.template))].slice(0, 40);
  const isItem = subject.startsWith('item:');
  const kinds: MediaKind[] = isItem ? ['icon'] : subject === 'player' ? ['portrait', 'emotion', 'apose'] : ['portrait', 'emotion'];
  const k = kinds.includes(kind) ? kind : kinds[0]!;
  const p = studio.promptFor(subject, k === 'icon' ? 'icon' : k === 'scene' ? 'full' : k, k === 'emotion' ? emotion : '');
  const canPaint = app.host.images.available() && app.settings.value.images.mode !== 'off';
  const cur = app.media.current(subject);
  const album = app.media.list(subject);
  const busy = studio.busy.value;

  const paint = async () => {
    setNote(null);
    try {
      await studio.generate(subject, k, k === 'emotion' ? emotion : '');
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };
  const copy = async () => {
    if (!p) return;
    try {
      await navigator.clipboard.writeText(`${p.prompt}\n\nNegative: ${p.negative}`);
      setNote('Prompt copied.');
    } catch {
      setNote('Copy is blocked here; select the prompt below.');
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      await studio.upload(subject, k, await readFile(file), k === 'emotion' ? emotion : '');
      setNote('Saved to the album.');
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet title="Pictures">
      <div class="iee-chips" role="group" aria-label="Who" data-testid="iee-studio-subjects">
        <button type="button" class={`iee-chip${subject === 'player' ? ' is-on' : ''}`} onClick={() => setSubject('player')} data-id="player">
          You{studio.portraitOutdated() ? ' (outdated)' : ''}
        </button>
        {people.map((n) => (
          <button key={n.id} type="button" class={`iee-chip${subject === n.id ? ' is-on' : ''}`} onClick={() => setSubject(n.id)} data-id={n.id}>
            {npcLabel(n)}
            {missing.has(n.id) && <span class="iee-reddot" aria-label="no portrait yet" />}
          </button>
        ))}
      </div>
      {items.length > 0 && (
        <details class="iee-card">
          <summary>Item icons</summary>
          <div class="iee-chips">
            {items.map((t) => (
              <button key={t} type="button" class={`iee-chip${subject === `item:${t}` ? ' is-on' : ''}`} onClick={() => setSubject(`item:${t}`)}>
                {t.replace(/-/g, ' ')}
              </button>
            ))}
          </div>
        </details>
      )}
      <div class="iee-chips" role="group" aria-label="What" data-testid="iee-studio-kinds">
        {kinds.map((x) => (
          <button key={x} type="button" class={`iee-chip${x === k ? ' is-on' : ''}`} onClick={() => setKind(x)} data-id={x}>
            {KIND_LABEL[x]}
          </button>
        ))}
      </div>
      {k === 'emotion' && (
        <div class="iee-chips" role="group" aria-label="Emotion">
          {EMOTIONS.map((e) => (
            <button key={e} type="button" class={`iee-chip${e === emotion ? ' is-on' : ''}`} onClick={() => setEmotion(e)}>
              {e}
              {cur.emotions[e] ? ' ✓' : ''}
            </button>
          ))}
        </div>
      )}
      <section class="iee-card" data-testid="iee-studio-current">
        {(() => {
          const id = k === 'emotion' ? cur.emotions[emotion] : k === 'apose' ? cur.apose : k === 'icon' ? cur.icon : cur.portrait;
          const url = app.media.urlOf(id);
          return url ? <img class={`iee-portrait__img${k === 'apose' ? ' is-tall' : ''}`} src={url} alt="" /> : <p class="iee-muted">Nothing made yet.</p>;
        })()}
        <div class="iee-row iee-wrap">
          {canPaint && (
            <button type="button" class="iee-btn iee-btn--primary" disabled={!!busy || !p} onClick={() => void paint()} data-testid="iee-studio-paint">
              {busy ? `${busy}…` : 'Paint'}
            </button>
          )}
          <button type="button" class="iee-btn" disabled={!p} onClick={() => void copy()}>
            Copy the prompt
          </button>
          <label class="iee-btn">
            Upload
            <input type="file" accept="image/*" class="iee-hidden" onChange={(e) => void upload((e.target as HTMLInputElement).files?.[0])} />
          </label>
        </div>
        {!canPaint && <p class="iee-muted">Picture making is off or not set up in SillyTavern; copy the prompt and upload the result.</p>}
        {(note || studio.lastError.value) && <p class="iee-muted" role="status">{note || studio.lastError.value}</p>}
        {p && (
          <details>
            <summary>Prompt</summary>
            <p class="iee-mono">{p.prompt}</p>
          </details>
        )}
      </section>
      {album.length > 0 && (
        <section class="iee-card">
          <h3>Album</h3>
          <div class="iee-album" data-testid="iee-studio-album">
            {album.map((a) => (
              <figure key={a.id} class="iee-thumb">
                <button type="button" onClick={() => void app.media.makeCurrent(a.id)} title="Use this one">
                  <Thumb app={app} asset={a} />
                </button>
                <figcaption>
                  {KIND_LABEL[a.kind]}
                  {a.emotion ? ` · ${a.emotion}` : ''}
                  <button type="button" class="iee-linkbtn" aria-label="Delete" onClick={() => void app.media.remove(a.id)}>
                    ✕
                  </button>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
      <section class="iee-card">
        <h3>When to paint</h3>
        <div class="iee-chips">
          {(
            [
              ['auto', 'By itself'],
              ['dot', 'When I ask (red dots)'],
              ['off', 'Never'],
            ] as const
          ).map(([id, name]) => (
            <button key={id} type="button" class={`iee-chip${app.settings.value.images.mode === id ? ' is-on' : ''}`} onClick={() => app.updateSettings((s) => ({ ...s, images: { ...s.images, mode: id } }))}>
              {name}
            </button>
          ))}
        </div>
        <label class="iee-check">
          <input type="checkbox" checked={app.settings.value.images.removeBackground} onChange={(e) => app.updateSettings((s) => ({ ...s, images: { ...s.images, removeBackground: (e.target as HTMLInputElement).checked } }))} />
          Cut the background out of the A-pose
        </label>
      </section>
    </Sheet>
  );
}
