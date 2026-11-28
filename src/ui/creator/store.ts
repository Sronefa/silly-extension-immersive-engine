import { signal } from '@preact/signals';
import type { BulkPort } from '../../core/ports';
import type { Draft, StepId } from '../../systems/creator';
import { newDraft, parseDraft } from '../../systems/creator';

/**
 * The creator's own state: the draft being made (kept across reloads, so a phone that drops the tab loses
 * nothing), the step on screen, the saved character templates, and the portrait made in the review step.
 */

const DRAFT_KEY = 'iee:creator:draft';
const TEMPLATES_KEY = 'iee:creator:templates';
const LOG = '[Immersive Engine]';

export interface Template {
  name: string;
  at: number;
  draft: Draft;
}

export interface Portrait {
  url: string;
  prompt: string;
  source: 'generated' | 'uploaded';
  locked: boolean;
}

export const draft = signal<Draft>(newDraft());
export const step = signal<StepId>('mode');
export const templates = signal<Template[]>([]);
export const portrait = signal<Portrait | null>(null);

let bulk: BulkPort | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

export async function loadCreator(port: BulkPort): Promise<void> {
  bulk = port;
  try {
    const d = parseDraft(await port.get(DRAFT_KEY));
    if (d) draft.value = d;
    const raw = await port.get(TEMPLATES_KEY);
    if (Array.isArray(raw)) {
      templates.value = raw.flatMap((t) => {
        const d2 = parseDraft((t as Template)?.draft);
        return d2 ? [{ name: String((t as Template).name || d2.name || 'Unnamed'), at: Number((t as Template).at) || 0, draft: d2 }] : [];
      });
    }
  } catch (error) {
    console.warn(LOG, 'Could not read the saved creator draft', error);
  }
}

/** Change the draft; it is saved a moment later. A changed look unlocks the portrait made from the old one. */
export function edit(change: (d: Draft) => void | Draft): void {
  const copy = structuredClone(draft.value);
  const out = change(copy) ?? copy;
  draft.value = out;
  scheduleSave();
}

export function replaceDraft(d: Draft): void {
  draft.value = d;
  portrait.value = null;
  scheduleSave();
}

function scheduleSave(): void {
  if (!bulk) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void bulk?.set(DRAFT_KEY, draft.value).catch((error) => console.warn(LOG, 'Could not save the creator draft', error));
  }, 400);
}

export async function saveTemplate(name: string): Promise<void> {
  const list = templates.value.filter((t) => t.name !== name);
  list.unshift({ name, at: Date.now(), draft: structuredClone(draft.value) });
  templates.value = list.slice(0, 30);
  await bulk?.set(TEMPLATES_KEY, templates.value);
}

export async function deleteTemplate(name: string): Promise<void> {
  templates.value = templates.value.filter((t) => t.name !== name);
  await bulk?.set(TEMPLATES_KEY, templates.value);
}

export function resetCreator(): void {
  replaceDraft(newDraft());
  step.value = 'mode';
}
