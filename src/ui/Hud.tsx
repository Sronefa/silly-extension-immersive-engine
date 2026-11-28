import type { EngineApp } from '../app';
import { hudView } from '../systems/tracker';
import { drawerOpen, show } from './state';

const STATUS_TEXT: Record<string, string> = {
  starting: 'Starting',
  'no-chat': 'No chat open',
  loading: 'Loading world',
  ready: 'Ready',
  error: 'Error',
};

/**
 * The HUD strip: a slim bar at the top of the chat with the time of day in words, where you are and the
 * two or three most urgent words. Tapping it unfolds a small panel; the ☰ button opens the tile drawer.
 * It shows only what the character could know (see systems/tracker/views.ts).
 */
export function Hud({ app }: { app: EngineApp }) {
  const status = app.status.value;
  const world = app.world.value;
  const collapsed = app.settings.value.hud.collapsed;
  const toggle = () => app.updateSettings((s) => ({ ...s, hud: { ...s.hud, collapsed: !s.hud.collapsed } }));

  if (!app.settings.value.enabled || status === 'no-chat' || status === 'starting') return null;

  const view = world ? hudView(world, app.tracker, app.context(world)) : null;
  const busy = app.activity.value;

  return (
    <div class={`iee-hud${collapsed ? '' : ' iee-hud--open'}`} data-testid="iee-hud" data-status={status}>
      <div class="iee-hud__bar">
        <button type="button" class="iee-hud__strip" onClick={toggle} aria-expanded={!collapsed} data-testid="iee-hud-strip">
          <span class={`iee-dot iee-dot--${busy ? 'loading' : status}`} aria-hidden="true" />
          <span class="iee-hud__time" data-testid="iee-clock">
            {view ? view.time : STATUS_TEXT[status]}
          </span>
          {view?.place && (
            <span class="iee-hud__place" data-testid="iee-place">
              {view.place}
            </span>
          )}
          {view && view.words.length > 0 && (
            <span class="iee-hud__words" data-testid="iee-words">
              {view.words.join(' · ')}
            </span>
          )}
        </button>
        {world && !world.character.created && app.settings.value.creator.offer && status === 'ready' && app.host.getChat().length <= 1 && (
          <button type="button" class="iee-hud__create" onClick={() => show('creator')} data-testid="iee-hud-create">
            Create character
          </button>
        )}
        <button
          type="button"
          class="iee-hud__menu"
          aria-label="Open the menu"
          aria-expanded={drawerOpen.value}
          onClick={() => (drawerOpen.value = !drawerOpen.value)}
          data-testid="iee-menu"
        >
          ☰
        </button>
      </div>
      {!collapsed && (
        <div class="iee-hud__panel" data-testid="iee-hud-panel">
          {view && (
            <dl>
              {view.date && (
                <>
                  <dt>Date</dt>
                  <dd data-testid="iee-date">{view.date}</dd>
                </>
              )}
              {(view.season || view.moon) && (
                <>
                  <dt>Sky</dt>
                  <dd>{[view.season, view.moon].filter(Boolean).join(', ')}</dd>
                </>
              )}
              {view.weather && (
                <>
                  <dt>Weather</dt>
                  <dd data-testid="iee-hud-weather">{view.weather}</dd>
                </>
              )}
              {view.light && (
                <>
                  <dt>Light</dt>
                  <dd data-testid="iee-hud-light">{view.light}</dd>
                </>
              )}
              {view.festival && (
                <>
                  <dt>Today</dt>
                  <dd>{view.festival}</dd>
                </>
              )}
              {view.activity && (
                <>
                  <dt>Doing</dt>
                  <dd>{view.activity}</dd>
                </>
              )}
              <dt>With you</dt>
              <dd data-testid="iee-present">{view.present.length > 0 ? view.present.map((p) => p.label).join(', ') : 'Nobody'}</dd>
            </dl>
          )}
          {busy && <p class="iee-hud__note">{busy}…</p>}
          {app.warning.value && (
            <p class="iee-hud__warning" data-testid="iee-warning">
              {app.warning.value}
            </p>
          )}
          <div class="iee-hud__actions">
            <button type="button" class="iee-btn" onClick={() => show('state')} data-testid="iee-open-state">
              State
            </button>
            <button type="button" class="iee-btn" onClick={() => show('fix')}>
              Something is wrong
            </button>
          </div>
          <p class="iee-hud__meta">
            <span data-testid="iee-world-id">{world?.id ?? '-'}</span> · <span data-testid="iee-load-outcome">{app.lastLoad.value ?? '-'}</span> ·{' '}
            {app.hostKind}
            {app.saving.value ? ' · saving' : ''}
          </p>
        </div>
      )}
    </div>
  );
}
