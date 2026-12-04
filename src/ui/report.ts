import type { EngineApp } from '../app';

/**
 * "This felt off" (next steps, phase F): one tap keeps what was on screen and what the engine knew, so a moment that
 * broke the spell can be looked at later: the last turn of the chat, the player's words about it, the engine's
 * state, what the game view saw (place, people, sounds) and a screenshot of the map. Reports stay on this device
 * (bulk storage) and download as one JSON file to share.
 */

export interface FeltOffReport {
  kind: 'immersive-engine-report';
  version: string;
  at: string;
  note: string;
  lastTurn: { name: string; isUser: boolean; text: string }[];
  backstage: string[];
  game: Record<string, unknown> | null;
  world: unknown;
  settings: unknown;
  screenshot: string | null;
}

const INDEX = 'reports:index';
const keyOf = (id: string) => `reports:${id}`;

/** The last turn: the player's last message and everything after it (or the last two messages). */
export function lastTurn(chat: readonly { name: string; isUser: boolean; isSystem: boolean; text: string }[]): FeltOffReport['lastTurn'] {
  const shown = chat.filter((m) => !m.isSystem);
  let from = -1;
  for (let i = shown.length - 1; i >= 0; i--) {
    if (shown[i]!.isUser) {
      from = i;
      break;
    }
  }
  const part = from >= 0 ? shown.slice(from) : shown.slice(-2);
  return part.slice(-4).map((m) => ({ name: m.name, isUser: m.isUser, text: m.text.slice(0, 6000) }));
}

/** A file name for a report made at this time. */
export function reportName(at: Date): string {
  return `immersive-report-${at.toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
}

export function buildReport(app: EngineApp, note: string, game: Record<string, unknown> | null, screenshot: string | null, at = new Date()): FeltOffReport {
  const version = (globalThis as { ImmersiveEngine?: { version?: string } }).ImmersiveEngine?.version ?? 'dev';
  return {
    kind: 'immersive-engine-report',
    version,
    at: at.toISOString(),
    note: note.trim().slice(0, 2000),
    lastTurn: lastTurn(app.host.getChat()),
    backstage: app.notes.value.slice(-20),
    game,
    world: app.world.value,
    settings: app.settings.value,
    screenshot,
  };
}

/** Keep a report on this device and hand it to the player as a file. Returns the file name. */
export async function saveReport(app: EngineApp, report: FeltOffReport): Promise<string> {
  const name = reportName(new Date(report.at));
  const id = name.replace(/\.json$/, '');
  await app.host.bulk.set(keyOf(id), report);
  const list = ((await app.host.bulk.get(INDEX)) as string[] | null) ?? [];
  await app.host.bulk.set(INDEX, [...list.filter((x) => x !== id), id].slice(-50));
  download(name, JSON.stringify(report, null, 1));
  return name;
}

export async function reportCount(app: EngineApp): Promise<number> {
  return (((await app.host.bulk.get(INDEX)) as string[] | null) ?? []).length;
}

/** Download every kept report as one file. */
export async function downloadReports(app: EngineApp): Promise<number> {
  const list = ((await app.host.bulk.get(INDEX)) as string[] | null) ?? [];
  const all: unknown[] = [];
  for (const id of list) {
    const r = await app.host.bulk.get(keyOf(id));
    if (r) all.push(r);
  }
  if (all.length) download(`immersive-reports-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(all, null, 1));
  return all.length;
}

export async function clearReports(app: EngineApp): Promise<void> {
  const list = ((await app.host.bulk.get(INDEX)) as string[] | null) ?? [];
  for (const id of list) await app.host.bulk.remove(keyOf(id));
  await app.host.bulk.remove(INDEX);
}

function download(name: string, text: string): void {
  if (typeof document === 'undefined') return;
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch (error) {
    console.warn('[Immersive Engine] report download failed (it is still kept on this device)', error);
  }
}
