/** Text helpers for memory search: language-neutral words, a light stem, token estimates. */

const STOP = new Set(
  'a an the and or but of to in on at by for with from into onto over under is was were are be been being it its this that these those he she they them his her their him you your we our me my as so then than there here not no yes do did done has had have just very also only about after before while who whom which what when where why how all any some one two will would can could should into out up down off le la les un une des de du et ou est sont il elle ils elles en au aux pour par sur dans qui que quoi der die das ein eine und oder ist sind el los las y es son'.split(
    ' ',
  ),
);

/** Words of a text, lowercased, accents folded, short and common words dropped, lightly stemmed. Works for any script. */
export function words(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.push(raw.length > 5 ? raw.replace(/(ings|ing|edly|ed|es|s)$/, '') : raw.replace(/s$/, ''));
  }
  return out;
}

export function wordSet(text: string): Set<string> {
  return new Set(words(text));
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** About four characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Entity key: the name folded, so "Mara", "mara" and "Mára" meet. */
export function entityKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/^(the|a|an)\s+/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The first sentences of a text, up to `max` characters. */
export function firstSentences(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').replace(/[*_]/g, '').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max * 0.4 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** Small stable hash (FNV-1a) as 8 hex chars. */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
