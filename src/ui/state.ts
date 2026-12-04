import { signal } from '@preact/signals';

/** Which full-screen sheet is open (null = none). */
export type SheetId = 'state' | 'self' | 'inventory' | 'people' | 'edit' | 'fix' | 'fields' | 'calendar' | 'backstage' | 'creator' | 'studio' | 'map' | 'society' | 'threads' | 'life' | 'magic' | 'crafts';

export const drawerOpen = signal(false);
export const openSheet = signal<SheetId | null>(null);

export function show(sheet: SheetId): void {
  drawerOpen.value = false;
  openSheet.value = sheet;
}

export function closeSheet(): void {
  openSheet.value = null;
}

/** The People card (bottom sheet) for one person, opened by tapping a portrait or a name. */
export const openCard = signal<string | null>(null);

export function openPerson(npcId: string): void {
  openCard.value = npcId;
}

export function closeCard(): void {
  openCard.value = null;
}

/** True while the isometric game view is open: the engine's screens then open over it. */
export const inGame = signal(false);
