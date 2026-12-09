import { gameBack, gameOpen } from '../ui/game';
import { closeCard, closeSheet, drawerOpen, openCard, openSheet } from '../ui/state';
import { page } from './ui/Shell';

/** What a press of the phone's Back button did. */
export type BackResult = 'game' | 'page' | 'card' | 'sheet' | 'drawer' | 'ask' | 'exit';

/** Two presses this close together leave the app. */
export const EXIT_WINDOW_MS = 2500;

/**
 * Android's Back button (or back gesture). Left alone, Android closes the app on the first press, in the middle of a
 * scene; here it closes what is open on top instead, like a back step in any app: the game view's panels (or its
 * menu), the app's pages, the engine's cards, sheets and drawer. With nothing open it asks first: a second press
 * within a moment leaves.
 */
export function createBackHandler(o: { hasChat: () => boolean; notify: (text: string) => void; exit: () => void; now?: () => number }) {
  const now = o.now ?? Date.now;
  let askedAt = -Infinity;
  return async function back(): Promise<BackResult> {
    // The engine's sheets and cards open over the game view, so they close first.
    if (openCard.value) {
      closeCard();
      return 'card';
    }
    if (openSheet.value) {
      closeSheet();
      return 'sheet';
    }
    if (gameOpen() && (await gameBack())) return 'game';
    if (drawerOpen.value) {
      drawerOpen.value = false;
      return 'drawer';
    }
    if (page.value) {
      // The worlds page over the title screen goes back to the stories list, as its own close button does.
      page.value = page.value === 'worlds' && !o.hasChat() ? 'stories' : null;
      return 'page';
    }
    const t = now();
    if (t - askedAt < EXIT_WINDOW_MS) {
      o.exit();
      return 'exit';
    }
    askedAt = t;
    o.notify('Press back again to leave the game.');
    return 'ask';
  };
}

/** Take over the Back button on Android (the handler is never called on other systems). */
export async function onBackButton(back: () => Promise<BackResult>): Promise<void> {
  const { onBackButtonPress } = await import('@tauri-apps/api/app');
  await onBackButtonPress(() => void back());
}

export async function exitApp(): Promise<void> {
  const { exit } = await import('@tauri-apps/api/app');
  await exit(0);
}
