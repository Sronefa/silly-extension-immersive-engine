import type { ContentPort, InstalledCard } from './types';

/* The parts of SillyTavern.getContext() the installer uses. All optional: TauriTavern tracks an older frontend. */
interface StCharacter {
  avatar?: string;
  name?: string;
  data?: { extensions?: Record<string, unknown> };
}
interface StPowerUser {
  personas?: Record<string, string>;
  persona_descriptions?: Record<string, Record<string, unknown>>;
}
export interface StContentContext {
  characters?: StCharacter[];
  characterId?: string | number;
  groupId?: string | null;
  name1?: string;
  powerUserSettings?: StPowerUser;
  getRequestHeaders?: (options?: { omitContentType?: boolean }) => Record<string, string>;
  getCharacters?: () => Promise<void>;
  selectCharacterById?: (id: number, options?: Record<string, unknown>) => Promise<void>;
  getWorldInfoNames?: () => string[];
  loadWorldInfo?: (name: string) => Promise<unknown>;
  saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<void>;
  updateWorldInfoList?: () => Promise<void>;
  saveSettingsDebounced: () => void;
  executeSlashCommandsWithOptions?: (text: string, options?: Record<string, unknown>) => Promise<unknown>;
}

/** Every field SillyTavern's World Info editor expects on an entry (its newWorldInfoEntryTemplate defaults). */
export const WI_ENTRY_DEFAULTS: Record<string, unknown> = {
  key: [], keysecondary: [], comment: '', content: '', constant: false, vectorized: false, selective: true, selectiveLogic: 0,
  addMemo: true, order: 100, position: 0, disable: false, ignoreBudget: false, excludeRecursion: false, preventRecursion: false,
  matchPersonaDescription: false, matchCharacterDescription: false, matchCharacterPersonality: false, matchCharacterDepthPrompt: false,
  matchScenario: false, matchCreatorNotes: false, delayUntilRecursion: 0, probability: 100, useProbability: true, depth: 4,
  outletName: '', group: '', groupOverride: false, groupWeight: 100, scanDepth: null, caseSensitive: null, matchWholeWords: null,
  useGroupScoring: null, automationId: '', role: 0, sticky: null, cooldown: null, delay: null, triggers: [],
};

/** SillyTavern's name for a persona image it found without a name. */
const UNNAMED = '[Unnamed Persona]';

function toFile(png: Uint8Array, name: string): File {
  return new File([png.slice().buffer as ArrayBuffer], name, { type: 'image/png' });
}

/** SillyTavern / TauriTavern implementation: the same HTTP API and frontend functions the app itself uses. */
export class StContent implements ContentPort {
  constructor(private readonly ctx: () => StContentContext) {}

  private headers(): Record<string, string> {
    return this.ctx().getRequestHeaders?.({ omitContentType: true }) ?? {};
  }

  findCard(avatar: string, tag: string): InstalledCard | null {
    const list = this.ctx().characters ?? [];
    const found = list.find((c) => c.avatar === avatar) ?? list.find((c) => !!c.data?.extensions?.[tag]);
    if (!found?.avatar) return null;
    const meta = found.data?.extensions?.[tag] as { version?: unknown } | undefined;
    return { avatar: found.avatar, version: Number(meta?.version) || 0 };
  }

  async importCard(png: Uint8Array, fileName: string, replace?: string): Promise<string> {
    const ctx = this.ctx();
    const form = new FormData();
    form.append('avatar', toFile(png, fileName));
    form.append('file_type', 'png');
    form.append('user_name', String(ctx.name1 ?? ''));
    form.append('preserved_name', replace ?? fileName);
    const res = await fetch('/api/characters/import', { method: 'POST', body: form, headers: this.headers(), cache: 'no-cache' });
    if (!res.ok) throw new Error(`Importing the narrator card failed (${res.status})`);
    const data = (await res.json()) as { file_name?: string; error?: unknown };
    if (data.error || !data.file_name) throw new Error('The host refused the narrator card');
    await ctx.getCharacters?.();
    return `${data.file_name}.png`;
  }

  async hasLorebook(name: string): Promise<boolean> {
    const ctx = this.ctx();
    if (ctx.getWorldInfoNames) return ctx.getWorldInfoNames().includes(name);
    try {
      return !!(await ctx.loadWorldInfo?.(name));
    } catch {
      return false;
    }
  }

  async saveLorebook(name: string, entries: Record<string, Record<string, unknown>>): Promise<void> {
    const ctx = this.ctx();
    if (!ctx.saveWorldInfo) throw new Error('This host cannot save lorebooks');
    const full: Record<string, Record<string, unknown>> = {};
    for (const [uid, e] of Object.entries(entries)) full[uid] = { ...WI_ENTRY_DEFAULTS, ...e };
    await ctx.saveWorldInfo(name, { entries: full }, true);
    await ctx.updateWorldInfoList?.();
  }

  personaName(avatar: string): string | null {
    return this.ctx().powerUserSettings?.personas?.[avatar] ?? null;
  }

  personaVersion(avatar: string): number {
    const d = this.ctx().powerUserSettings?.persona_descriptions?.[avatar] as { immersive_engine?: { version?: unknown } } | undefined;
    return Number(d?.immersive_engine?.version) || 0;
  }

  async savePersona(p: { avatar: string; png: Uint8Array; name: string; description: string; title: string; version: number; connectTo: string }): Promise<void> {
    const ctx = this.ctx();
    const pu = ctx.powerUserSettings;
    if (!pu) throw new Error('This host has no personas');
    pu.personas ??= {};
    pu.persona_descriptions ??= {};
    const old = pu.persona_descriptions[p.avatar] ?? {};
    // Keep a name the engine gave it from the creator; only a fresh install uses the default name. SillyTavern names
    // an image it finds without an entry "[Unnamed Persona]", so the entry is written before the upload.
    const current = pu.personas[p.avatar];
    if (!current || current === UNNAMED) pu.personas[p.avatar] = p.name;
    const connections = Array.isArray(old.connections) ? (old.connections as { type: string; id: string }[]) : [];
    if (!connections.some((c) => c.type === 'character' && c.id === p.connectTo)) connections.push({ type: 'character', id: p.connectTo });
    pu.persona_descriptions[p.avatar] = {
      position: 0,
      depth: 2,
      role: 0,
      lorebook: '',
      ...old,
      description: p.description,
      title: p.title,
      connections,
      immersive_engine: { version: p.version },
    };
    const form = new FormData();
    form.append('avatar', toFile(p.png, p.avatar));
    form.append('overwrite_name', p.avatar);
    // SillyTavern copies the active persona's description when it is selected: refresh that copy too.
    if (this.personaActive(p.avatar)) (pu as Record<string, unknown>).persona_description = p.description;
    const res = await fetch('/api/avatars/upload', { method: 'POST', body: form, headers: this.headers(), cache: 'no-cache' });
    if (!res.ok) throw new Error(`Uploading the persona image failed (${res.status})`);
    ctx.saveSettingsDebounced();
  }

  async renamePersona(avatar: string, name: string): Promise<void> {
    const ctx = this.ctx();
    const pu = ctx.powerUserSettings;
    if (!pu?.personas?.[avatar]) return;
    const active = this.personaActive(avatar);
    if (pu.personas[avatar] === name && (!active || ctx.name1 === name)) return;
    pu.personas[avatar] = name;
    ctx.saveSettingsDebounced();
    // Re-selecting the same persona is a no-op in SillyTavern, so set the user name directly ({{user}} changes at once).
    if (active) await ctx.executeSlashCommandsWithOptions?.(`/persona-set mode=temp ${name.replace(/[|{}]/g, '')}`, { handleParserErrors: true, handleExecutionErrors: true });
  }

  personaActive(avatar: string): boolean {
    const ctx = this.ctx();
    const name = ctx.powerUserSettings?.personas?.[avatar];
    if (!name) return false;
    // Two personas can share a name: check the selected avatar in the persona list when it is drawn.
    const selected = typeof document !== 'undefined' ? document.querySelector('#user_avatar_block .avatar-container.selected')?.getAttribute('data-avatar-id') : null;
    if (selected) return selected === avatar;
    return name === ctx.name1;
  }

  openCardAvatar(): string | null {
    const ctx = this.ctx();
    if (ctx.groupId || ctx.characterId === undefined || ctx.characterId === null) return null;
    return ctx.characters?.[Number(ctx.characterId)]?.avatar ?? null;
  }

  async openCard(avatar: string): Promise<boolean> {
    const ctx = this.ctx();
    const index = (ctx.characters ?? []).findIndex((c) => c.avatar === avatar);
    if (index < 0 || !ctx.selectCharacterById) return false;
    await ctx.selectCharacterById(index);
    return true;
  }

  notify(text: string, kind: 'info' | 'success' | 'warning' = 'info'): void {
    const toastr = (globalThis as { toastr?: Record<string, (msg: string, title?: string) => void> }).toastr;
    toastr?.[kind]?.(text, 'Immersive Engine');
  }
}
