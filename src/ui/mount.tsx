import { render } from 'preact';
import type { EngineApp } from '../app';
import { Drawer } from './Drawer';
import { openGame } from './game';
import { Hud } from './Hud';
import { EditPanel } from './sheets/EditPanel';
import { FixPanel } from './sheets/FixPanel';
import { BackstageSheet, CalendarSheet, FieldsSheet } from './sheets/OtherSheets';
import { InventorySheet } from './sheets/InventorySheet';
import { SelfSheet } from './sheets/SelfSheet';
import { StateSheet } from './sheets/StateSheet';
import { openSheet } from './state';

function Sheets({ app }: { app: EngineApp }) {
  if (app.status.value === 'no-chat') return null;
  switch (openSheet.value) {
    case 'state':
      return <StateSheet app={app} />;
    case 'self':
      return <SelfSheet app={app} />;
    case 'inventory':
      return <InventorySheet app={app} />;
    case 'edit':
      return <EditPanel app={app} />;
    case 'fix':
      return <FixPanel app={app} />;
    case 'fields':
      return <FieldsSheet app={app} />;
    case 'calendar':
      return <CalendarSheet app={app} />;
    case 'backstage':
      return <BackstageSheet app={app} />;
    default:
      return null;
  }
}

function Root({ app }: { app: EngineApp }) {
  return (
    <>
      <Hud app={app} />
      {app.status.value !== 'no-chat' && <Drawer onPlay={() => void openGame(app).catch((e) => console.error('[Immersive Engine] game view failed to load', e))} />}
      <Sheets app={app} />
    </>
  );
}

/** Render the UI into the extension's own root, outside SillyTavern's markup. */
export function mountUi(app: EngineApp, root: HTMLElement): () => void {
  root.classList.add('iee-root');
  render(<Root app={app} />, root);
  return () => render(null, root);
}
