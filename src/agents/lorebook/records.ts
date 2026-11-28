/**
 * Lorebook entry templates. Every entry the agent writes is plain text in a native SillyTavern lorebook,
 * laid out in named sections so the engine can read it back, gate which sections an automatic pass may
 * touch, and share place records with the map agent.
 */

export const ENTRY_TYPES = ['npc', 'place', 'faction', 'quest', 'event', 'world'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

/** Book name suffix per type; each chat gets one book per type (created when first needed). */
export const BOOK_SUFFIX: Record<EntryType, string> = { npc: 'NPCs', place: 'Places', faction: 'Factions', quest: 'Quests', event: 'Events', world: 'World' };

export const TYPE_LABEL: Record<EntryType, string> = { npc: 'NPC', place: 'Place', faction: 'Faction', quest: 'Quest', event: 'Event', world: 'World' };

/** Sections per entry type, in order. */
export const SECTIONS: Record<EntryType, string[]> = {
  npc: ['Identity', 'Personality', 'Background', 'Appearance', 'Current', 'Secrets'],
  // Layout and Built are the shared place record: the map agent honors Layout and writes back Built.
  place: ['Identity', 'Layout', 'Atmosphere', 'People', 'Secrets', 'Built'],
  faction: ['Identity', 'Goals', 'Members', 'Current', 'Secrets'],
  quest: ['Summary', 'Status', 'Leads'],
  event: ['When', 'What', 'Who', 'Consequences'],
  world: ['Facts'],
};

/**
 * Field risk gating: automatic passes may fill these sections while they are empty, but never rewrite them.
 * Only a manual order (the slash command) may change who someone is.
 */
export const FROZEN: Record<EntryType, string[]> = {
  npc: ['Identity', 'Personality', 'Background'],
  place: ['Identity'],
  faction: ['Identity'],
  quest: [],
  event: ['When', 'What', 'Who'],
  world: [],
};

/** Sections only the narrator may know; marked as such in the text. */
export const SECRET_SECTIONS = new Set(['Secrets']);

/** Max characters of one entry; longer sections are cut. */
export const MAX_ENTRY_CHARS = 1800;

export interface EntryRecord {
  type: EntryType;
  title: string;
  /** Other names ("the hooded woman"). */
  aliases: string[];
  /** In-world date of the last write, as text. */
  updated: string;
  sections: Record<string, string>;
}

const HEAD = /^\[(NPC|Place|Faction|Quest|Event|World)\]\s*(.+)$/;

function sectionTitle(name: string): string {
  return SECRET_SECTIONS.has(name) ? `${name} (narrator only; never reveal)` : name;
}

export function formatEntry(r: EntryRecord): string {
  const lines = [`[${TYPE_LABEL[r.type]}] ${r.title}`];
  if (r.aliases.length > 0) lines.push(`Also known as: ${r.aliases.join('; ')}`);
  if (r.updated) lines.push(`Updated: ${r.updated}`);
  for (const s of SECTIONS[r.type]) {
    const text = (r.sections[s] ?? '').trim();
    if (text) lines.push('', `## ${sectionTitle(s)}`, text);
  }
  let out = lines.join('\n');
  if (out.length > MAX_ENTRY_CHARS) out = `${out.slice(0, MAX_ENTRY_CHARS - 20).trimEnd()}\n[...]`;
  return out;
}

/** Read an entry written by `formatEntry` (or by hand in the same layout). Unknown text lands in the first section. */
export function parseEntry(content: string, fallbackType: EntryType = 'world', fallbackTitle = ''): EntryRecord {
  const lines = content.replace(/\r/g, '').split('\n');
  let type = fallbackType;
  let title = fallbackTitle;
  const aliases: string[] = [];
  let updated = '';
  const sections: Record<string, string> = {};
  let current: string | null = null;
  let seenHead = false;
  const loose: string[] = [];
  for (const line of lines) {
    const head = HEAD.exec(line.trim());
    if (head && current === null && !seenHead) {
      seenHead = true;
      type = (Object.entries(TYPE_LABEL).find(([, v]) => v === head[1])?.[0] as EntryType) ?? type;
      title = head[2]!.trim();
      continue;
    }
    const sec = /^##\s*(.+?)\s*(\(narrator only.*\))?$/.exec(line.trim());
    if (sec) {
      current = SECTIONS[type].find((s) => s.toLowerCase() === sec[1]!.toLowerCase()) ?? sec[1]!;
      sections[current] = '';
      continue;
    }
    if (current === null) {
      const al = /^Also known as:\s*(.*)$/i.exec(line);
      if (al) {
        aliases.push(...al[1]!.split(';').map((x) => x.trim()).filter(Boolean));
        continue;
      }
      const up = /^Updated:\s*(.*)$/i.exec(line);
      if (up) {
        updated = up[1]!.trim();
        continue;
      }
      if (line.trim()) loose.push(line);
      continue;
    }
    sections[current] = sections[current] ? `${sections[current]}\n${line}` : line;
  }
  for (const k of Object.keys(sections)) sections[k] = sections[k]!.trim();
  if (loose.length > 0) {
    const first = SECTIONS[type][0]!;
    sections[first] = [loose.join('\n'), sections[first]].filter(Boolean).join('\n');
  }
  return { type, title, aliases, updated, sections };
}

export interface SectionChange {
  name: string;
  text: string;
}

/**
 * Apply section changes with field risk gating. Automatic passes fill frozen sections only while empty and
 * only append to Secrets; a manual order may rewrite anything. Returns what was refused, for the log.
 */
export function applySections(r: EntryRecord, changes: readonly SectionChange[], manual: boolean): { record: EntryRecord; refused: string[] } {
  const out: EntryRecord = { ...r, sections: { ...r.sections } };
  const refused: string[] = [];
  for (const c of changes) {
    const name = SECTIONS[r.type].find((s) => s.toLowerCase() === c.name.trim().toLowerCase());
    const text = c.text.trim();
    if (!name || !text) continue;
    const old = out.sections[name]?.trim() ?? '';
    if (!manual && FROZEN[r.type].includes(name) && old) {
      if (old !== text) refused.push(`${r.title}: ${name} is frozen on automatic passes`);
      continue;
    }
    if (!manual && SECRET_SECTIONS.has(name) && old && !old.includes(text)) {
      out.sections[name] = `${old}\n${text}`;
      continue;
    }
    out.sections[name] = text;
  }
  return { record: out, refused };
}

/** The shared place record the map agent reads (G4): what the place is and what it must honor. */
export interface PlaceRecord {
  title: string;
  identity: string;
  layout: string;
  atmosphere: string;
  people: string;
  secrets: string;
  /** What the map agent built, written back by it. */
  built: string;
}

export function placeRecordOf(r: EntryRecord): PlaceRecord {
  const s = r.sections;
  return { title: r.title, identity: s.Identity ?? '', layout: s.Layout ?? '', atmosphere: s.Atmosphere ?? '', people: s.People ?? '', secrets: s.Secrets ?? '', built: s.Built ?? '' };
}
