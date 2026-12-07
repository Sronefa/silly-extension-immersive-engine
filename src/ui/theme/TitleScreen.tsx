import { signal } from '@preact/signals';
import type { EngineApp } from '../../app';
import { CONTENT_TAG, NARRATOR_AVATAR } from '../../content/card';
import { openNarrator } from '../../content/install';
import { step, templates } from '../creator/store';
import { show } from '../state';

/** Dismissed for this session ("Other stories"): the host's own welcome page shows instead. */
const dismissed = signal(false);
const busy = signal<string | null>(null);

/**
 * The game's title screen, over the host's welcome page while the game look is on and no chat is open:
 * Continue (the narrator's latest chat), New game (a fresh chat with the narrator) or Other stories.
 */
export function TitleScreen({ app }: { app: EngineApp }) {
  const s = app.settings.value;
  const port = app.host.content;
  if (!port || !s.enabled || !s.look.game || app.status.value !== 'no-chat' || dismissed.value) return null;
  const installed = !!port.findCard(NARRATOR_AVATAR, CONTENT_TAG);

  const go = async (what: 'continue' | 'new' | 'saved') => {
    busy.value = what;
    try {
      if (!(await openNarrator(app))) throw new Error('The narrator card is not installed');
      if (what !== 'continue') await app.host.newChat();
      if (what === 'saved') {
        // The creator's first step lists the saved characters.
        step.value = 'mode';
        show('creator');
      }
    } catch (error) {
      console.error('[Immersive Engine] title screen', error);
      port.notify(error instanceof Error ? error.message : String(error), 'warning');
    } finally {
      busy.value = null;
    }
  };

  return (
    <div class="iee-title" data-testid="iee-title">
      <div class="iee-title__crest" aria-hidden="true">
        ⚜
      </div>
      <h1 class="iee-title__name">Immersive Engine</h1>
      <p class="iee-title__tag">A living world. Your story.</p>
      <div class="iee-title__menu">
        <button type="button" class="iee-title__btn iee-title__btn--main" disabled={!!busy.value} onClick={() => void go('continue')} data-testid="iee-title-continue">
          {busy.value === 'continue' ? 'Opening…' : installed ? 'Continue' : 'Begin'}
        </button>
        <button type="button" class="iee-title__btn" disabled={!!busy.value} onClick={() => void go('new')} data-testid="iee-title-new">
          {busy.value === 'new' ? 'Starting…' : 'New game'}
        </button>
        {templates.value.length > 0 && (
          <button type="button" class="iee-title__btn" disabled={!!busy.value} onClick={() => void go('saved')} data-testid="iee-title-saved">
            {busy.value === 'saved' ? 'Starting…' : 'Saved characters'}
          </button>
        )}
        <button type="button" class="iee-title__btn iee-title__btn--quiet" onClick={() => (dismissed.value = true)} data-testid="iee-title-other">
          Other stories
        </button>
      </div>
      <p class="iee-title__hint">{app.host.kind === 'app' ? '⚙ at the top left opens the settings.' : '⚙ at the top left opens SillyTavern’s settings.'}</p>
    </div>
  );
}
