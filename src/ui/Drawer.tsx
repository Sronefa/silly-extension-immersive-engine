import type { ComponentChildren } from 'preact';
import type { SheetId } from './state';
import { closeSheet, drawerOpen, show } from './state';

const ICONS: Record<string, ComponentChildren> = {
  state: <path d="M12 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-7 17c0-3.9 3.1-7 7-7s7 3.1 7 7" />,
  self: (
    <>
      <circle cx="12" cy="5" r="2.5" />
      <path d="M12 8v7M12 10l-5 4M12 10l5 4M12 15l-3.5 6M12 15l3.5 6" />
    </>
  ),
  inventory: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="2" />
      <path d="M3.5 9.5h17M3.5 15h17M9 4v16M15 4v16" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="8" r="3" />
      <circle cx="16.5" cy="9.5" r="2.5" />
      <path d="M3 19c0-3.3 2.7-6 6-6s6 2.7 6 6M14 14.2c.8-.5 1.6-.7 2.5-.7 2.5 0 4.5 2 4.5 4.5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </>
  ),
  fix: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L4 16.8V20h3.2l5.3-5.3a4 4 0 0 0 5.2-5.4l-2.5 2.5-2.6-.6-.6-2.6 2.6-2.3Z" />,
  fields: <path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4" />,
  creator: <path d="M12 4v16M4 12h16M7 7l10 10M17 7 7 17" />,
  studio: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="m4 17 5-4.5 4 3 3-2.5 4 4" />
    </>
  ),
  backstage: <path d="M4 5h16v14H4zM4 9h16M8 13l2 2-2 2M13 17h3" />,
  map: <path d="M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2zM9 4.5v13M15 6.5v13" />,
  life: <path d="M4 11 12 4l8 7M6 9.5V20h12V9.5M10 20v-5h4v5" />,
  magic: <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8zM18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9zM5 15l.7 1.3L7 17l-1.3.7L5 19l-.7-1.3L3 17l1.3-.7z" />,
  crafts: <path d="M14 4l6 6-3 3-6-6zM11 7l-8 8 6 6 8-8M7 17l-2 2" />,
  threads: <path d="M6 3v18M6 5c4 0 4 3 8 3s4-2 4-2v8s0 2-4 2-4-3-8-3M14 8v8" />,
  society: (
    <>
      <ellipse cx="12" cy="7" rx="7" ry="2.5" />
      <path d="M5 7v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V7M5 11v4c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-4" />
    </>
  ),
};

const TILES: { id: SheetId; label: string }[] = [
  { id: 'self', label: 'Self' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'people', label: 'People' },
  { id: 'map', label: 'Map' },
  { id: 'threads', label: 'Threads' },
  { id: 'life', label: 'Life' },
  { id: 'magic', label: 'Magic' },
  { id: 'crafts', label: 'Crafts' },
  { id: 'society', label: 'Money' },
  { id: 'studio', label: 'Pictures' },
  { id: 'creator', label: 'New character' },
  { id: 'state', label: 'State' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'fix', label: 'Fix state' },
  { id: 'fields', label: 'Fields' },
  { id: 'backstage', label: 'Backstage' },
];

const PLAY_ICON = <path d="M12 3 21 8v8l-9 5-9-5V8l9-5Zm0 0v18M3 8l9 5 9-5" />;

/** Right-side drawer of square tiles (icon and name) on a transparent background. */
export function Drawer({ onPlay }: { onPlay?: () => void } = {}) {
  if (!drawerOpen.value) return null;
  return (
    <div class="iee-drawer-scrim" onClick={() => (drawerOpen.value = false)}>
      <nav class="iee-drawer" aria-label="Immersive Engine" onClick={(e) => e.stopPropagation()} data-testid="iee-drawer">
        {onPlay && (
          <button
            type="button"
            class="iee-tile"
            onClick={() => {
              drawerOpen.value = false;
              onPlay();
            }}
            data-testid="iee-tile-play"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {PLAY_ICON}
            </svg>
            <span>Play</span>
          </button>
        )}
        {TILES.map((t) => (
          <button key={t.id} type="button" class="iee-tile" onClick={() => show(t.id)} data-testid={`iee-tile-${t.id}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {ICONS[t.id]}
            </svg>
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}

export function Sheet({ title, children, actions }: { title: string; children: ComponentChildren; actions?: ComponentChildren }) {
  return (
    <div class="iee-sheet" role="dialog" aria-label={title} data-testid="iee-sheet">
      <header class="iee-sheet__head">
        <h2>{title}</h2>
        <div class="iee-sheet__actions">
          {actions}
          <button type="button" class="iee-btn iee-btn--icon" aria-label="Close" onClick={closeSheet} data-testid="iee-sheet-close">
            ✕
          </button>
        </div>
      </header>
      <div class="iee-sheet__body">{children}</div>
    </div>
  );
}
