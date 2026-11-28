import { effect } from '@preact/signals';
import { render } from 'preact';
import type { EngineApp } from '../../app';
import { npcLabel } from '../../systems/tracker/views';
import { openPerson } from '../state';
import { MessageView, resolveSpeaker } from './MessageView';
import type { SpeakerHint } from './parse';
import { parseMessage } from './parse';

const ON = 'iee-cv-on';
const RAW = 'iee-cv-showraw';

/**
 * Draws the chat view inside SillyTavern's own message blocks: our view sits next to the message text, which is
 * hidden (not removed) so SillyTavern keeps the raw text, editing and swipes. A message is undrawn while it is
 * being regenerated and drawn again once SillyTavern has rendered the new text.
 */
export class ChatViewController {
  private readonly unsubs: (() => void)[] = [];
  private readonly drawn = new Set<number>();
  private readonly raw = new Set<number>();
  private frame: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly app: EngineApp) {}

  start(): () => void {
    const host = this.app.host;
    this.unsubs.push(host.on('message-rendered', (id) => this.later(() => this.draw(Number(id)))));
    this.unsubs.push(host.on('chat-changed', () => this.later(() => this.redrawAll(true))));
    this.unsubs.push(host.on('more-messages-loaded', () => this.later(() => this.redrawAll(false))));
    this.unsubs.push(host.on('message-swiped', (id) => this.undraw(Number(id))));
    this.unsubs.push(
      host.on('generation-started', (type, _options, dryRun) => {
        // SillyTavern also starts dry runs (token counting) and quiet generations: only a real redo of the last
        // reply replaces its text.
        if (dryRun || !['swipe', 'regenerate', 'continue'].includes(String(type))) return;
        const chat = host.getChat();
        const last = chat[chat.length - 1];
        if (last && !last.isUser) this.undraw(last.id);
      }),
    );
    this.unsubs.push(host.on('message-deleted', () => this.later(() => this.redrawAll(true))));
    // Redraw drawn messages when the roster or a delta changes (a name learned, a speaker read by extraction).
    this.unsubs.push(
      effect(() => {
        void this.app.viewVersion.value;
        // Messages rendered before the world loaded are drawn once it is ready.
        void this.app.status.value;
        void this.app.settings.value.chatView.enabled;
        // A new portrait or emotion image in the album.
        void this.app.media.version.value;
        this.later(() => this.redrawAll(false));
      }),
    );
    return () => {
      for (const u of this.unsubs.splice(0)) u();
      for (const id of [...this.drawn]) this.undraw(id);
    };
  }

  private later(fn: () => void): void {
    // Let SillyTavern finish its own rendering first.
    setTimeout(fn, 0);
  }

  private redrawAll(scan: boolean): void {
    const chat = this.app.host.getChat();
    if (scan) {
      for (const id of [...this.drawn]) if (id >= chat.length) this.undraw(id);
      for (const m of chat) this.draw(m.id);
    } else for (const id of [...this.drawn]) this.draw(id);
    if (!scan && this.drawn.size === 0) for (const m of chat) this.draw(m.id);
  }

  undraw(id: number): void {
    const el = this.app.host.messageElement(id);
    const box = el?.querySelector<HTMLElement>(':scope .iee-cv');
    if (box) {
      render(null, box);
      box.remove();
    }
    el?.classList.remove(ON, RAW);
    this.drawn.delete(id);
  }

  draw(id: number): void {
    const app = this.app;
    const s = app.settings.value;
    const el = app.host.messageElement(id);
    const msg = app.host.getChat()[id];
    if (!el || !msg || !s.enabled || !s.chatView.enabled || app.status.value !== 'ready' || msg.isSystem || !msg.text.trim()) {
      if (this.drawn.has(id)) this.undraw(id);
      return;
    }
    const mesText = el.querySelector<HTMLElement>('.mes_text');
    let box = el.querySelector<HTMLElement>(':scope .iee-cv');
    if (!box) {
      box = document.createElement('div');
      box.className = 'iee-cv';
      if (mesText?.parentElement) mesText.parentElement.insertBefore(box, mesText.nextSibling);
      else el.appendChild(box);
    }
    const world = app.world.value;
    const names = app.host.getNames();
    const playerNames = [names.user, world?.player.name ?? '', 'you', 'player'];
    const delta = msg.isUser ? null : app.deltaFor(id);
    const speakers = (delta as { speakers?: SpeakerHint[] | null } | null)?.speakers ?? undefined;
    const present = world ? world.scene.present.flatMap((pid) => (world.npcs[pid] ? [world.npcs[pid]!.name, npcLabel(world.npcs[pid]!)] : [])) : [];
    const segments = parseMessage(msg.text, { speakers: speakers ?? undefined, present, player: msg.isUser ? world?.player.name || names.user || 'You' : undefined });
    const raw = this.raw.has(id);
    el.classList.add(ON);
    el.classList.toggle(RAW, raw);
    render(
      <MessageView
        segments={segments}
        resolve={(name) => resolveSpeaker(world, name, playerNames)}
        emotionOf={(npcId) => world?.people.minds[npcId]?.emotion ?? ''}
        onFace={(npcId) => openPerson(npcId)}
        faceOf={(subject, emotion) => app.media.faceOf(subject, emotion)}
        raw={raw}
        onToggleRaw={() => {
          if (this.raw.has(id)) this.raw.delete(id);
          else this.raw.add(id);
          this.draw(id);
        }}
      />,
      box,
    );
    this.drawn.add(id);
  }
}
