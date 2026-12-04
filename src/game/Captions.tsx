import { signal } from '@preact/signals';
import { useEffect, useRef } from 'preact/hooks';

/** One line of a caption: narration (no speaker) or someone speaking. */
export interface CaptionLine {
  speaker: string | null;
  text: string;
}

/** The narrator's latest words as captions over the game, growing while they stream in. */
export interface GameCaption {
  /** Changes for each new reply, so a new caption opens folded and fresh. */
  key: number;
  lines: CaptionLine[];
  streaming: boolean;
  /** Short replies the player might give, ready above the composer (look ahead). */
  chips?: string[];
}

/** Where captions come from (the chat). */
export interface GameStory {
  watch(onChange: (c: GameCaption | null) => void): () => void;
}

export const caption = signal<GameCaption | null>(null);
/** Expanded: the whole reply in a scroll box. Folded: the last lines only. */
const expanded = signal(false);
/** Hidden by a tap or after it was read; a new reply shows again. */
const hiddenKey = signal<number | null>(null);

/** Seconds to leave a finished caption up: a reading pace of about 4 words a second, between 6 and 30. */
export function readingSeconds(lines: readonly CaptionLine[]): number {
  const words = lines.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0);
  return Math.max(6, Math.min(30, words / 4 + 2));
}

/** Show a caption that is not from the chat (the opening line). */
export function showCaption(lines: CaptionLine[]): void {
  caption.value = { key: -Date.now(), lines, streaming: false };
}

export function Captions({ hold }: { hold: boolean }) {
  const c = caption.value;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    expanded.value = false;
  }, [c?.key]);
  useEffect(() => {
    // Keep the newest words in view while the reply streams.
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  useEffect(() => {
    if (!c || c.streaming || hold || expanded.value) return;
    const t = setTimeout(() => (hiddenKey.value = c.key), readingSeconds(c.lines) * 1000);
    return () => clearTimeout(t);
  }, [c?.key, c?.streaming, hold, expanded.value]);
  if (!c || hiddenKey.value === c.key) {
    return c && c.lines.length > 0 ? (
      <button type="button" class="iee-game__recap" onClick={() => (hiddenKey.value = null)} aria-label="Show the last words again" data-testid="iee-game-recap">
        ❝
      </button>
    ) : null;
  }
  const lines = expanded.value ? c.lines : c.lines.slice(-3);
  return (
    <div
      class={`iee-game__caption ${expanded.value ? 'is-open' : ''} ${c.chips?.length ? 'has-chips' : ''}`}
      ref={box}
      onClick={() => {
        if (expanded.value || c.lines.length <= 3) {
          if (!c.streaming) hiddenKey.value = c.key;
          expanded.value = false;
        } else expanded.value = true;
      }}
      data-testid="iee-game-caption"
      data-streaming={c.streaming ? '1' : '0'}
    >
      {lines.length === 0 && <span class="iee-game__dots">…</span>}
      {lines.map((l, i) => (
        <p key={i} class={l.speaker ? 'is-speech' : 'is-narration'}>
          {l.speaker && <b>{l.speaker}: </b>}
          {l.text}
        </p>
      ))}
      {c.streaming && lines.length > 0 && <span class="iee-game__dots">…</span>}
      {!expanded.value && c.lines.length > 3 && <span class="iee-game__more">tap for all</span>}
    </div>
  );
}
