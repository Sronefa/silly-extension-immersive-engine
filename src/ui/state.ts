import { signal } from '@preact/signals';

/** Which full-screen sheet is open (null = none). */
export type SheetId = 'state' | 'self' | 'inventory' | 'edit' | 'fix' | 'fields' | 'calendar' | 'backstage';

export const drawerOpen = signal(false);
export const openSheet = signal<SheetId | null>(null);

export function show(sheet: SheetId): void {
  drawerOpen.value = false;
  openSheet.value = sheet;
}

export function closeSheet(): void {
  openSheet.value = null;
}
