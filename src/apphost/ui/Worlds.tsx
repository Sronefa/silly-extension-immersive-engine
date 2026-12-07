import { useState } from 'preact/hooks';
import { AppHost } from '../host';
import type { ImportedCharacter } from '../worlds';
import { openFileBytes, openFileText } from '../saves';

/** The world picker: installed worlds, world packs to add, and characters brought in from cards. */
export function Worlds({ host, onClose, onStart }: { host: AppHost; onClose: () => void; onStart: () => void }) {
  const list = host.worlds.value;
  const sel = host.selectedWorld.value;
  const guests = host.guests.value[sel] ?? [];
  const [card, setCard] = useState<ImportedCharacter | null>(null);
  const fail = (what: string) => (e: unknown) => host.notify(`${what} failed: ${e instanceof Error ? e.message : String(e)}`, 'warning');

  return (
    <div class="iee-app-page" data-testid="app-worlds">
      <div class="iee-app-page__head">
        <h2>Choose a world</h2>
        <button type="button" class="iee-app-quiet" onClick={onClose}>
          Back
        </button>
      </div>
      <ul class="iee-app-worlds">
        {list.map((w) => (
          <li key={w.id} class={w.id === sel ? 'is-on' : ''}>
            <button type="button" class="iee-app-world" aria-pressed={w.id === sel} onClick={() => host.selectWorld(w.id)} data-testid="app-world">
              {w.cover ? <img src={w.cover} alt="" /> : <span class="iee-app-world__glyph">{w.genre === 'fantasy' ? '⚜' : '✦'}</span>}
              <span>
                <strong>{w.name}</strong>
                <small>{w.tagline}</small>
              </span>
            </button>
            {!w.builtin && (
              <button type="button" class="iee-app-quiet" aria-label={`Remove ${w.name}`} onClick={() => void host.removeWorld(w.id)} data-testid="app-world-remove">
                🗑
              </button>
            )}
          </li>
        ))}
      </ul>
      <button type="button" class="iee-app-main iee-app-wide" onClick={onStart} data-testid="app-world-start">
        New game in {list.find((w) => w.id === sel)?.name ?? 'this world'}
      </button>
      <button
        type="button"
        class="iee-app-add"
        onClick={() =>
          void openFileText({ name: 'World pack', extensions: ['json'] })
            .then((t) => (t ? host.importWorld(t) : null))
            .then((p) => {
              if (!p) return;
              host.selectWorld(p.id);
              host.notify(`${p.name} is installed.`, 'success');
            })
            .catch(fail('Adding the world'))
        }
        data-testid="app-world-import"
      >
        Add a world pack
      </button>

      <div class="iee-app-card" data-testid="app-guests">
        <h3>Bring a character in</h3>
        <p class="iee-app-muted">A character card (PNG or JSON) from anywhere: play as them, or meet them in this world.</p>
        {card ? (
          <div class="iee-app-guest" data-testid="app-guest-choice">
            <strong>{card.name}</strong>
            <small>{card.description.slice(0, 200)}</small>
            <div class="iee-app-row">
              <button
                type="button"
                onClick={() =>
                  void host
                    .bringCharacter(card, 'play')
                    .then(() => host.notify(`You will play as ${card.name}.`, 'success'))
                    .then(() => setCard(null))
                }
                data-testid="app-guest-play"
              >
                Play as them
              </button>
              <button
                type="button"
                onClick={() =>
                  void host
                    .bringCharacter(card, 'meet', sel)
                    .then(() => host.notify(`${card.name} now lives in this world.`, 'success'))
                    .then(() => setCard(null))
                }
                data-testid="app-guest-meet"
              >
                Meet them in the story
              </button>
              <button type="button" class="iee-app-quiet" onClick={() => setCard(null)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            class="iee-app-add"
            onClick={() =>
              void openFileBytes({ name: 'Character card', extensions: ['png', 'json'] })
                .then((b) => b && setCard(AppHost.readCard(b)))
                .catch(fail('Reading the card'))
            }
            data-testid="app-guest-import"
          >
            Pick a character card
          </button>
        )}
        {guests.length > 0 && (
          <ul class="iee-app-list">
            {guests.map((g) => (
              <li key={g.name} data-testid="app-guest">
                <span class="iee-app-list__main">{g.name}</span>
                <button type="button" class="iee-app-quiet" aria-label={`Remove ${g.name}`} onClick={() => void host.removeGuest(sel, g.name)}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
