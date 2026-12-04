import { effect } from '@preact/signals';
import type { EngineApp } from '../../app';
import { NARRATOR_AVATAR } from '../../content/card';

const GAME = 'iee-game';
const BACKSTAGE_HIDDEN = 'iee-backstage-hidden';
const BACKSTAGE_OPEN = 'iee-backstage-open';
const NARRATOR_CHAT = 'iee-narrator-chat';
const PLACEHOLDER = 'What do you do?';

/**
 * Dress the whole host app in the game look while the engine is on, and take it off again without a trace.
 * Only classes on <html>/<body>, one small bar element and the input's placeholder are touched; the player's own
 * theme settings are never written, so turning the engine off restores them exactly.
 */
export function startGameLook(app: EngineApp, doc: Document = document): () => void {
  const html = doc.documentElement;
  let bar: HTMLElement | null = null;
  let savedPlaceholder: string | null = null;

  const toggleBackstage = (open?: boolean) => {
    const next = open ?? !html.classList.contains(BACKSTAGE_OPEN);
    html.classList.toggle(BACKSTAGE_OPEN, next);
    const button = bar?.querySelector('button');
    if (button) {
      button.textContent = next ? '✕' : '⚙';
      button.setAttribute('aria-expanded', String(next));
      button.title = next ? 'Back to the game' : 'Backstage: SillyTavern settings';
    }
  };

  const ensureBar = () => {
    if (bar) return;
    bar = doc.createElement('div');
    bar.id = 'iee-gamebar';
    bar.setAttribute('data-testid', 'iee-gamebar');
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'iee-gamebar__backstage';
    button.setAttribute('data-testid', 'iee-backstage');
    button.setAttribute('aria-label', 'Backstage');
    button.addEventListener('click', () => toggleBackstage());
    const title = doc.createElement('div');
    title.className = 'iee-gamebar__title';
    bar.append(button, title);
    doc.body.append(bar);
    toggleBackstage(false);
  };

  const removeBar = () => {
    bar?.remove();
    bar = null;
  };

  const setPlaceholder = (on: boolean) => {
    const area = doc.querySelector<HTMLTextAreaElement>('#send_textarea');
    if (!area) return;
    if (on) {
      if (savedPlaceholder === null) savedPlaceholder = area.getAttribute('placeholder');
      area.setAttribute('placeholder', PLACEHOLDER);
    } else if (savedPlaceholder !== null) {
      area.setAttribute('placeholder', savedPlaceholder);
      savedPlaceholder = null;
    }
  };

  // SillyTavern rewrites the placeholder when the connection changes; put ours back.
  const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => {
    if (html.classList.contains(GAME)) {
      const area = doc.querySelector<HTMLTextAreaElement>('#send_textarea');
      if (area && area.getAttribute('placeholder') !== PLACEHOLDER) {
        savedPlaceholder = area.getAttribute('placeholder');
        area.setAttribute('placeholder', PLACEHOLDER);
      }
    }
  }) : null;
  const area = doc.querySelector('#send_textarea');
  if (observer && area) observer.observe(area, { attributes: true, attributeFilter: ['placeholder'] });

  const stop = effect(() => {
    const s = app.settings.value;
    void app.viewVersion.value;
    void app.status.value;
    const on = s.enabled && s.look.game;
    html.classList.toggle(GAME, on);
    html.classList.toggle(BACKSTAGE_HIDDEN, on && s.look.backstage);
    setPlaceholder(on);
    if (on && s.look.backstage) ensureBar();
    else {
      removeBar();
      html.classList.remove(BACKSTAGE_OPEN);
    }
    const title = bar?.querySelector('.iee-gamebar__title');
    if (title) title.textContent = app.world.value?.player.name || 'Immersive Engine';
    doc.body.classList.toggle(NARRATOR_CHAT, on && app.host.content?.openCardAvatar() === NARRATOR_AVATAR);
  });

  // Close the backstage again once the player picks a panel and closes it.
  const onDocClick = (e: Event) => {
    if (!html.classList.contains(BACKSTAGE_OPEN)) return;
    const target = e.target as HTMLElement | null;
    if (!target || bar?.contains(target)) return;
    if (target.closest('#top-settings-holder, .drawer-content, .popup, dialog, #toast-container')) return;
    toggleBackstage(false);
  };
  doc.addEventListener('click', onDocClick, true);

  return () => {
    stop();
    observer?.disconnect();
    doc.removeEventListener('click', onDocClick, true);
    html.classList.remove(GAME, BACKSTAGE_HIDDEN, BACKSTAGE_OPEN);
    doc.body.classList.remove(NARRATOR_CHAT);
    setPlaceholder(false);
    removeBar();
  };
}
