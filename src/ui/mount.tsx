import { effect } from '@preact/signals';
import { render } from 'preact';
import type { EngineApp } from '../app';
import { CreatorSheet } from './creator/CreatorSheet';
import { loadCreator } from './creator/store';
import { Drawer } from './Drawer';
import { TalkStrip } from './talk/TalkStrip';
import { openGame, startTownPrompt } from './game';
import { MapSheet } from './travel/MapSheet';
import { MarketStrip } from './market/MarketStrip';
import { SocietySheet } from './sheets/SocietySheet';
import { ThreadsSheet } from './sheets/ThreadsSheet';
import { LifeSheet } from './sheets/LifeSheet';
import { MagicSheet } from './sheets/MagicSheet';
import { CraftsSheet } from './sheets/CraftsSheet';
import { TravelStrip } from './travel/TravelStrip';
import { startLightScreen } from './travel/screen';
import { Hud } from './Hud';
import { EditPanel } from './sheets/EditPanel';
import { FixPanel } from './sheets/FixPanel';
import { BackstageSheet, CalendarSheet, FieldsSheet } from './sheets/OtherSheets';
import { InventorySheet } from './sheets/InventorySheet';
import { PeopleCard, PeopleSheet } from './sheets/PeopleSheet';
import { ChatViewController } from './chatview/controller';
import { SelfSheet } from './sheets/SelfSheet';
import { StateSheet } from './sheets/StateSheet';
import { StudioSheet } from './sheets/StudioSheet';
import { inGame, openSheet, show } from './state';
import type { SheetId } from './state';
import { startGameLook } from './theme/theme';
import { TitleScreen } from './theme/TitleScreen';
import { startContent } from '../content/install';
import { startAutoPlay } from './autoplay';

function Sheets({ app }: { app: EngineApp }) {
  if (app.status.value === 'no-chat' || !app.settings.value.enabled) return null;
  switch (openSheet.value) {
    case 'state':
      return <StateSheet app={app} />;
    case 'self':
      return <SelfSheet app={app} />;
    case 'inventory':
      return <InventorySheet app={app} />;
    case 'people':
      return <PeopleSheet app={app} />;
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
    case 'creator':
      return <CreatorSheet app={app} />;
    case 'studio':
      return <StudioSheet app={app} />;
    case 'map':
      return <MapSheet app={app} />;
    case 'society':
      return <SocietySheet app={app} />;
    case 'threads':
      return <ThreadsSheet app={app} />;
    case 'life':
      return <LifeSheet app={app} />;
    case 'magic':
      return <MagicSheet app={app} />;
    case 'crafts':
      return <CraftsSheet app={app} />;
    default:
      return null;
  }
}

const MIND: { id: SheetId; label: string }[] = [
  { id: 'self', label: 'Body' },
  { id: 'threads', label: 'On your mind' },
  { id: 'people', label: 'People you know' },
  { id: 'life', label: 'Your life' },
];

/** In the game, taking stock of yourself: your body, what is on your mind, the people you know, your life. */
function MindTabs() {
  const at = openSheet.value;
  if (!inGame.value || !MIND.some((m) => m.id === at)) return null;
  return (
    <nav class="iee-mindtabs" aria-label="Take stock" data-testid="iee-mindtabs">
      {MIND.map((m) => (
        <button key={m.id} type="button" aria-pressed={at === m.id} onClick={() => show(m.id)} data-testid={`iee-mind-${m.id}`}>
          {m.label}
        </button>
      ))}
    </nav>
  );
}

function Root({ app }: { app: EngineApp }) {
  // Switched off in the Extensions tab: draw nothing in the chat.
  if (!app.settings.value.enabled) return null;
  return (
    <>
      <div class="iee-top">
        <Hud app={app} />
        <TalkStrip app={app} />
        <TravelStrip app={app} />
        <MarketStrip app={app} />
      </div>
      {app.status.value !== 'no-chat' && <Drawer onPlay={() => void openGame(app).catch((e) => console.error('[Immersive Engine] game view failed to load', e))} />}
      <TitleScreen app={app} />
      <Sheets app={app} />
      <MindTabs />
      {app.status.value === 'ready' && <PeopleCard app={app} />}
    </>
  );
}

/** Render the UI into the extension's own root, outside SillyTavern's markup. */
export function mountUi(app: EngineApp, root: HTMLElement): () => void {
  root.classList.add('iee-root');
  render(<Root app={app} />, root);
  const stopChatView = new ChatViewController(app).start();
  const stopScreen = startLightScreen(app);
  const stopLook = startGameLook(app);
  const stopContent = startContent(app);
  const stopAutoPlay = startAutoPlay(app);
  void loadCreator(app.host.bulk);
  startTownPrompt(app);
  // Automatic portraits: whenever the scene or the album changes, paint the next missing face (one at a time).
  const stopAuto = effect(() => {
    void app.viewVersion.value;
    void app.media.version.value;
    if (app.status.value === 'ready' && app.settings.value.images.mode === 'auto') setTimeout(() => void app.studio.auto(), 0);
  });
  return () => {
    stopAuto();
    stopScreen();
    stopLook();
    stopContent();
    stopAutoPlay();
    stopChatView();
    render(null, root);
  };
}
