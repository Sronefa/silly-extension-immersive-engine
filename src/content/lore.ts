import world from "../../packs/fantasy/lore/aerth/00-world.json";
import history from "../../packs/fantasy/lore/aerth/10-history.json";
import geography from "../../packs/fantasy/lore/aerth/20-geography.json";
import realmsEldmark from "../../packs/fantasy/lore/aerth/30-realms-eldmark.json";
import realmsSouthEast from "../../packs/fantasy/lore/aerth/31-realms-south-east.json";
import races from "../../packs/fantasy/lore/aerth/40-races.json";
import gods from "../../packs/fantasy/lore/aerth/50-gods.json";
import orders from "../../packs/fantasy/lore/aerth/60-orders.json";
import tensions from "../../packs/fantasy/lore/aerth/70-tensions.json";
import places from "../../packs/fantasy/lore/aerth/80-places.json";
import cultures from "../../packs/fantasy/lore/aerth/90-cultures.json";

/**
 * Aerth's world lorebook (agreed world bible, Dec 2026: https://claude.ai/artifact/FsjNoXHB1s9EuwSY2ESy3p).
 *
 * Each entry has three layers: `belief` (what common folk say), `scholars` (what educated people and books know) and
 * `truth` (the hidden truth). The narrator gets belief + scholars, labelled, when the entry's keys come up; `truth`
 * never goes into a prompt here: it is for engine checks and for later, once the character has learned it.
 * `echo` names the real place a region echoes (for us and the atlas build, never sent: real names must not leak).
 */
export interface AerthEntry {
  id: string;
  kind:
    | "world"
    | "event"
    | "place"
    | "realm"
    | "race"
    | "god"
    | "order"
    | "tension"
    | "culture"
    | "custom"
    | "language"
    | "mystery";
  name: string;
  keys: string[];
  belief: string;
  scholars?: string;
  truth?: string;
  echo?: string;
  links?: string[];
  constant?: boolean;
  order?: number;
}

const FILES = [
  world,
  history,
  geography,
  realmsEldmark,
  realmsSouthEast,
  races,
  gods,
  orders,
  tensions,
  places,
  cultures,
] as { entries: AerthEntry[] }[];

export const AERTH_LORE: AerthEntry[] = FILES.flatMap((f) => f.entries);

/** One entry as the narrator reads it: short labelled facts, the hidden truth left out. */
export function loreText(e: AerthEntry): string {
  const lines = [`[${e.name}: ${e.belief}]`];
  if (e.scholars) lines.push(`[${e.name}, as scholars know it: ${e.scholars}]`);
  return lines.join("\n");
}

export interface CompiledLore {
  comment: string;
  keys: string[];
  content: string;
  constant?: boolean;
  order: number;
}

export const AERTH_ENTRIES: CompiledLore[] = AERTH_LORE.map((e) => ({
  comment: `Aerth · ${e.name}`,
  keys: e.keys,
  content: loreText(e),
  ...(e.constant ? { constant: true } : {}),
  order: e.order ?? 100,
}));
