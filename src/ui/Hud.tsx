import type { EngineApp } from '../app';
import { formatClock } from './format';

const STATUS_TEXT: Record<string, string> = {
  starting: 'Starting',
  'no-chat': 'No chat open',
  loading: 'Loading world',
  ready: 'Ready',
  error: 'Error',
};

/**
 * The HUD strip: a slim bar at the top of the chat. Phase 0 shows only the engine status and the
 * placeholder clock; tapping it opens a small details panel (tap-to-open, collapsible, lean).
 */
export function Hud({ app }: { app: EngineApp }) {
  const status = app.status.value;
  const world = app.world.value;
  const collapsed = app.settings.value.hud.collapsed;
  const toggle = () => app.updateSettings((s) => ({ ...s, hud: { ...s.hud, collapsed: !s.hud.collapsed } }));

  if (!app.settings.value.enabled || status === 'no-chat' || status === 'starting') return null;

  return (
    <div class={`iee-hud${collapsed ? '' : ' iee-hud--open'}`} data-testid="iee-hud" data-status={status}>
      <button type="button" class="iee-hud__strip" onClick={toggle} aria-expanded={!collapsed} data-testid="iee-hud-strip">
        <span class={`iee-dot iee-dot--${status}`} aria-hidden="true" />
        <span class="iee-hud__title">Immersive Engine</span>
        <span class="iee-hud__clock" data-testid="iee-clock">
          {world ? formatClock(world.clock.seconds) : STATUS_TEXT[status]}
        </span>
        <span class="iee-hud__chevron" aria-hidden="true">
          {collapsed ? '▾' : '▴'}
        </span>
      </button>
      {!collapsed && (
        <div class="iee-hud__panel" data-testid="iee-hud-panel">
          <dl>
            <dt>Status</dt>
            <dd>{STATUS_TEXT[status]}{app.saving.value ? ' (saving)' : ''}</dd>
            <dt>World</dt>
            <dd data-testid="iee-world-id">{world?.id ?? '-'}</dd>
            <dt>Loaded as</dt>
            <dd data-testid="iee-load-outcome">{app.lastLoad.value ?? '-'}</dd>
            <dt>Host</dt>
            <dd>{app.hostKind}</dd>
          </dl>
          {app.warning.value && <p class="iee-hud__warning">{app.warning.value}</p>}
          <p class="iee-hud__note">Empty for now. The tracker arrives in Phase 1.</p>
        </div>
      )}
    </div>
  );
}
