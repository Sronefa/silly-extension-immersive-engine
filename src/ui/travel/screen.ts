import { effect } from '@preact/signals';
import type { EngineApp } from '../../app';
import { lightView } from '../../systems/light/model';
import { calendarFor } from '../../systems/time';

const SLUG: Record<string, string> = { 'pitch black': 'pitch', dark: 'dark', dim: 'dim', lit: 'lit', bright: 'bright', blinding: 'blinding' };

/**
 * The screen follows the light where the player is: SillyTavern's chat background dims at dusk and goes really
 * dark in pitch black (the text stays readable, it sits on its own layer). Off in Settings with light.screen.
 */
export function startLightScreen(app: EngineApp): () => void {
  const body = typeof document !== 'undefined' ? document.body : null;
  if (!body) return () => {};
  const stop = effect(() => {
    const world = app.world.value;
    const on = app.settings.value.enabled && app.settings.value.light.screen && app.status.value === 'ready';
    if (!world || !on) {
      delete body.dataset.ieeLight;
      return;
    }
    try {
      body.dataset.ieeLight = SLUG[lightView(world, calendarFor(world)).level] ?? 'lit';
    } catch {
      delete body.dataset.ieeLight;
    }
  });
  return () => {
    stop();
    delete body.dataset.ieeLight;
  };
}
