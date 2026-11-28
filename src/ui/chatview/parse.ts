/**
 * Split a reply into what the chat view draws: narration (plain prose, no bubble), spoken lines (a bubble per
 * line with the speaker's emotion portrait), thoughts, shouts, whispers and action lines.
 *
 * The narrator tags spoken lines as `[Name|emotion]` (optionally `[Name|emotion|think]`, `shout`, `whisper`).
 * Untagged dialogue falls back to the extraction's speaker list (who says the line that opens with these words),
 * then to a careful guess (exactly one known person named in the paragraph next to a speech verb).
 */

export type SpeechMode = 'say' | 'think' | 'shout' | 'whisper';

export type Segment =
  | { kind: 'narration'; text: string }
  | { kind: 'action'; text: string }
  | { kind: 'speech'; speaker: string; emotion: string; mode: SpeechMode; text: string; tagged: boolean };

export interface SpeakerHint {
  name: string;
  emotion: string;
  /** First words of the line. */
  opening: string;
}

export interface ParseOptions {
  /** From the extraction, when the reply had untagged dialogue. */
  speakers?: readonly SpeakerHint[];
  /** Names (and known-as labels) of the people present, for the careful guess. */
  present?: readonly string[];
  /** A player message: untagged prose is the player speaking, not narration. */
  player?: string;
}

const TAG = /\[([^[\]|\n]{1,60})\|([^[\]|\n]{0,40})(?:\|\s*(say|think|thought|shout|whisper)\s*)?\]\s*/gi;
const QUOTE_OPEN = '"“«„';
const QUOTE_CLOSE: Record<string, string> = { '"': '"', '“': '”', '«': '»', '„': '“' };
const SPEECH_VERB = /\b(say|says|said|ask|asks|asked|reply|replies|replied|whisper|whispers|whispered|shout|shouts|shouted|mutter|mutters|muttered|call|calls|called|answer|answers|answered|laugh|laughs|laughed|snap|snaps|snapped|murmur|murmurs|murmured|growl|growls|growled)\b/i;

function mode(raw: string | undefined): SpeechMode {
  const m = (raw ?? '').toLowerCase();
  if (m === 'think' || m === 'thought') return 'think';
  if (m === 'shout') return 'shout';
  if (m === 'whisper') return 'whisper';
  return 'say';
}

/** Split `"Hello." She smiles.` into the quoted words and what follows. */
function splitQuote(text: string): { quote: string; rest: string } {
  const t = text.trim();
  const open = t[0];
  if (!open || !QUOTE_OPEN.includes(open)) return { quote: t, rest: '' };
  const close = QUOTE_CLOSE[open] ?? '"';
  const end = t.indexOf(close, 1);
  if (end < 0) return { quote: t.slice(1), rest: '' };
  return { quote: t.slice(1, end).trim(), rest: t.slice(end + 1).trim() };
}

function pushNarration(out: Segment[], text: string, player?: string): void {
  const t = text.trim();
  if (!t) return;
  const action = /^\*([^*]+)\*$/.exec(t);
  if (action) {
    out.push({ kind: 'action', text: action[1]!.trim() });
    return;
  }
  if (player) {
    out.push({ kind: 'speech', speaker: player, emotion: '', mode: 'say', text: t.replace(/^["“](.*)["”]$/, '$1'), tagged: false });
    return;
  }
  out.push({ kind: 'narration', text: t });
}

function words(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Find quoted spans in an untagged paragraph and attribute them, or return null to keep it as narration. */
function attribute(line: string, options: ParseOptions): Segment[] | null {
  const spans: { start: number; end: number; quote: string }[] = [];
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (!QUOTE_OPEN.includes(ch)) continue;
    const close = QUOTE_CLOSE[ch] ?? '"';
    const end = line.indexOf(close, i + 1);
    if (end < 0) break;
    spans.push({ start: i, end: end + 1, quote: line.slice(i + 1, end).trim() });
    i = end;
  }
  if (spans.length === 0) return null;
  const speakers = options.speakers ?? [];
  const guess = (() => {
    if (!SPEECH_VERB.test(line)) return null;
    const named = (options.present ?? []).filter((n) => n.length >= 3 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(line));
    return named.length === 1 ? named[0]! : null;
  })();
  const out: Segment[] = [];
  let cursor = 0;
  let any = false;
  for (const s of spans) {
    const w = words(s.quote);
    const hint = speakers.find((h) => {
      const o = words(h.opening);
      return o.length >= 3 && (w.startsWith(o) || o.startsWith(w.slice(0, Math.max(3, o.length))));
    });
    const speaker = hint?.name ?? guess;
    if (!speaker) continue;
    pushNarration(out, line.slice(cursor, s.start));
    out.push({ kind: 'speech', speaker, emotion: hint?.emotion ?? '', mode: 'say', text: s.quote, tagged: false });
    cursor = s.end;
    any = true;
  }
  if (!any) return null;
  pushNarration(out, line.slice(cursor));
  return out;
}

export function parseMessage(text: string, options: ParseOptions = {}): Segment[] {
  const out: Segment[] = [];
  const lines = text.replace(/\r/g, '').split(/\n+/);
  for (const line of lines) {
    if (!line.trim()) continue;
    TAG.lastIndex = 0;
    const tags = [...line.matchAll(TAG)];
    if (tags.length === 0) {
      const attributed = options.player ? null : attribute(line, options);
      if (attributed) out.push(...attributed);
      else pushNarration(out, line, options.player);
      continue;
    }
    pushNarration(out, line.slice(0, tags[0]!.index), options.player);
    tags.forEach((m, i) => {
      const start = m.index! + m[0].length;
      const end = i + 1 < tags.length ? tags[i + 1]!.index! : line.length;
      const { quote, rest } = splitQuote(line.slice(start, end));
      if (quote) out.push({ kind: 'speech', speaker: m[1]!.trim(), emotion: m[2]!.trim(), mode: mode(m[3]), text: quote, tagged: true });
      pushNarration(out, rest);
    });
  }
  // Merge consecutive narration paragraphs? No: keep paragraphs as the narrator wrote them.
  return out;
}

/** The reply text without speaker tags (for exports and the "show raw" view's plain reading). */
export function stripTags(text: string): string {
  return text.replace(TAG, '');
}

/** Tiny safe formatter for narration: *italic*, **bold**, nothing else. Returns plain text runs for Preact. */
export function inlineRuns(text: string): { text: string; em?: boolean; strong?: boolean }[] {
  const out: { text: string; em?: boolean; strong?: boolean }[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    if (m[1]) out.push({ text: m[1], strong: true });
    else out.push({ text: m[2]!, em: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
