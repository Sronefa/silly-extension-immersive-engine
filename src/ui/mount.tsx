import { render } from 'preact';
import type { EngineApp } from '../app';
import { Hud } from './Hud';

/** Render the UI into the extension's own root, outside SillyTavern's markup. */
export function mountUi(app: EngineApp, root: HTMLElement): () => void {
  root.classList.add('iee-root');
  render(<Hud app={app} />, root);
  return () => render(null, root);
}
