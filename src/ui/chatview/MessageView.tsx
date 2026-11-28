import type { World } from '../../core/world';
import { needViews, statusWords } from '../../systems/body';
import { findNpc } from '../../systems/tracker/delta';
import { npcLabel } from '../../systems/tracker/views';
import type { Segment } from './parse';
import { inlineRuns } from './parse';

/**
 * One chat message drawn the chat-view way: narrator prose without a bubble, a bubble per spoken line with the
 * speaker's emotion portrait (a silhouette until the image studio makes one, with a red dot), the player's
 * bubbles on the right. Unknown names show as the player knows them.
 */

export interface Speaker {
  label: string;
  npcId: string | null;
  isPlayer: boolean;
  /** Hue for the silhouette, stable per person. */
  hue: number;
  /** Portrait image for this emotion, when the image studio has made one (Phase 4). */
  portrait: string | null;
  /** Shown under the player's face: their state (hurt, drunk, exhausted). */
  state: string;
}

function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

function playerState(world: Readonly<World>): string {
  const status = statusWords(world).sort((a, b) => b.urgency - a.urgency)[0];
  if (status) return status.word.toLowerCase();
  const need = needViews(world)
    .filter((n) => n.urgency >= 40)
    .sort((a, b) => b.urgency - a.urgency)[0];
  if (need) return need.word;
  if (world.body.wounds.some((w) => w.severity >= 2)) return 'hurt';
  return '';
}

/** Who a tagged name is, as the player sees them. */
export function resolveSpeaker(world: Readonly<World> | null, name: string, playerNames: readonly string[]): Speaker {
  const n = name.trim();
  if (world && playerNames.some((p) => p && p.toLowerCase() === n.toLowerCase())) {
    return { label: world.player.name || n, npcId: null, isPlayer: true, hue: 210, portrait: null, state: playerState(world) };
  }
  const npc = world ? findNpc(world, n, n) : undefined;
  if (npc) return { label: npcLabel(npc), npcId: npc.id, isPlayer: false, hue: hueOf(npc.id), portrait: null, state: '' };
  return { label: n || 'Someone', npcId: null, isPlayer: false, hue: hueOf(n.toLowerCase()), portrait: null, state: '' };
}

function Silhouette({ hue }: { hue: number }) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" style={{ '--iee-hue': String(hue) } as Record<string, string>}>
      <rect width="40" height="40" rx="9" class="iee-cv-face__bg" />
      <circle cx="20" cy="15" r="7.5" class="iee-cv-face__fg" />
      <path d="M6 40c1.5-9 7-14 14-14s12.5 5 14 14Z" class="iee-cv-face__fg" />
    </svg>
  );
}

function Runs({ text }: { text: string }) {
  return (
    <>
      {inlineRuns(text).map((r, i) => (r.strong ? <strong key={i}>{r.text}</strong> : r.em ? <em key={i}>{r.text}</em> : <span key={i}>{r.text}</span>))}
    </>
  );
}

export interface MessageViewProps {
  segments: Segment[];
  resolve: (name: string) => Speaker;
  emotionOf: (npcId: string) => string;
  onFace: (npcId: string) => void;
  /** The current face image of a subject ('player' or an NPC id) for an emotion, from the album. */
  faceOf?: (subject: string, emotion: string) => string | null;
  raw: boolean;
  onToggleRaw: () => void;
}

export function MessageView({ segments, resolve, emotionOf, onFace, faceOf, raw, onToggleRaw }: MessageViewProps) {
  return (
    <div class="iee-cv-body">
      <button type="button" class="iee-cv-raw" onClick={onToggleRaw} aria-pressed={raw} title="Show what the LLM wrote" data-testid="iee-cv-raw">
        {raw ? 'view' : 'raw'}
      </button>
      {!raw &&
        segments.map((s, i) => {
          if (s.kind === 'narration')
            return (
              <p key={i} class="iee-cv-narr">
                <Runs text={s.text} />
              </p>
            );
          if (s.kind === 'action')
            return (
              <p key={i} class="iee-cv-act">
                <em>{s.text}</em>
              </p>
            );
          const who = resolve(s.speaker);
          const emotion = s.emotion || (who.npcId ? emotionOf(who.npcId) : '');
          const subject = who.isPlayer ? 'player' : who.npcId;
          const face = who.portrait ?? (subject && faceOf ? faceOf(subject, emotion) : null);
          return (
            <div key={i} class={`iee-cv-line iee-cv-line--${s.mode}${who.isPlayer ? ' is-player' : ''}`} data-testid="iee-cv-line" data-speaker={who.label}>
              <button
                type="button"
                class="iee-cv-face"
                onClick={() => who.npcId && onFace(who.npcId)}
                aria-label={`${who.label}${emotion ? `, ${emotion}` : ''}`}
                disabled={!who.npcId}
              >
                {face ? <img src={face} alt="" /> : <Silhouette hue={who.hue} />}
                {!face && who.npcId && <span class="iee-cv-face__dot" title="Portrait not made yet" />}
              </button>
              <div class="iee-cv-bubble">
                <span class="iee-cv-who">
                  {who.label}
                  {emotion && <span class="iee-cv-emo"> · {emotion}</span>}
                  {who.isPlayer && who.state && <span class="iee-cv-emo"> · {who.state}</span>}
                </span>
                <span class="iee-cv-text">
                  <Runs text={s.text} />
                </span>
              </div>
            </div>
          );
        })}
    </div>
  );
}
