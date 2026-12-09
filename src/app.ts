import { batch, signal } from '@preact/signals';
import type { TurnMessage } from './ai/extraction';
import { askSafely } from './ai/decisions';
import type { Answers, DecisionPort, Question } from './ai/decisions';
import { extractionJob, fixJob, gateText } from './ai/extraction';
import { moduleQuestions, moveQuestions, moveState, planMove, readMove } from './ai/jev';
import type { MovePlan } from './ai/jev';
import { AiGateway } from './ai/gateway';
import { SPEAKER_FORMAT_PROMPT } from './ai/format';
import { npcTickJob } from './ai/npcTick';
import { deciderJob } from './ai/decider';
import { directorJob } from './ai/director';
import type { LoreMessage } from './agents/lorebook/agent';
import { LoreService } from './agents/lorebook/agent';
import { MapService } from './agents/map/agent';
import { OutdoorService } from './agents/map/outdoor';
import type { Patch, PatchLogEntry, PatchSource } from './core/patch';
import { applyPatches, PatchError } from './core/patch';
import type { LoadOutcome } from './core/persistence';
import { WorldStore } from './core/persistence';
import { Timeline } from './core/timeline';
import type { World } from './core/world';
import { createWorld } from './core/world';
import { MediaStore } from './media/store';
import { ImageStudio } from './media/studio';
import type { ChatMessage, HostAdapter, HostKind } from './host/types';
import type { Settings } from './settings';
import { parseSettings, routesOf } from './settings';
import type { SyncData } from './sync';
import { deltaKey, emptySync, firstDivergence, hashText, isPending, isStory, parseSync, pruneSync } from './sync';
import type { TickResult } from './systems/people';
import { planTick, tickPatches, TickResultSchema } from './systems/people';
import { calendarFor } from './systems/time';
import { mathRandom } from './core/rng';
import type { Resolution } from './systems/mechanics/decision';
import { resolveDecision } from './systems/mechanics/decision';
import { planTravelTurn, startJourney, turnBack } from './systems/travel';
import { amountWords, askPrice, buyPatches, changeCoins, changePatches, faceSg, localCurrency, payPatches, purseWorth, receiveCoins, sellPatches } from './systems/economy';
import { startEncounter } from './systems/social/engine';
import type { DirectorConfig } from './systems/director';
import { aiCandidates, directorRun, lastChance, pressurePoints } from './systems/director';
import { whatChanged } from './systems/threads';
import type { Home, Job, LeisureKind, LetterVia, RoutineSlot, Tenure } from './systems/life';
import { atHome, jobSkill, LEISURE, letterHere, lifeAfter, parseDays, parseHours, planLetter, planWait, seasonWork } from './systems/life';
import type { Notice } from './systems/living';
import { EMPLOYERS, noticeBoard } from './systems/living';
import { formatDuration } from './systems/time';
import { slug } from './systems/tracker/delta';
import type { ModuleRegistry, TrackerContext, Visibility } from './systems/tracker';
import { createTracker, stateInWords, turnPatches } from './systems/tracker';
import type { Delta, Fix } from './systems/tracker/delta';
import type { Components, Research } from './systems/magic';
import { castSpell, godOf, incoherence, meditationRoll, prayerRoll, researchStep, spellCost } from './systems/magic';
import { craftGrade, craftPatches, experiment, planCraft, potionPatches } from './systems/crafting';
import { playAuto } from './systems/minigames/framework';
import { skillTier as skillTierOf0 } from './systems/body/skills';
import { itemId, makeItem } from './systems/inventory/make';
import { stowLocation } from './systems/inventory/actions';

export type AppStatus = 'starting' | 'no-chat' | 'loading' | 'ready' | 'error';

export interface AppOptions {
  /** Debounce for saving after a change, in ms. */
  saveDelay?: number;
  /** How long a generation waits for the tracker to catch up, in ms. */
  interceptorWait?: number;
}

/** A proposed correction from the "ask the AI to fix it" button, shown before it is applied. */
export interface FixProposal {
  explanation: string;
  patches: Patch[];
  notes: string[];
}

const LOG = '[Immersive Engine]';
const STATE_PROMPT_KEY = 'state';
const LORE_PROMPT_KEY = 'lore';
const FORMAT_PROMPT_KEY = 'format';
const OUTCOME_PROMPT_KEY = 'outcome';
/** World ticks per reply at most (each covers up to a batch of important people). */
const MAX_TICKS_PER_REPLY = 2;

/**
 * Wires host, engine core, AI gateway and UI state together. It owns the one Timeline of the open chat,
 * keeps it in step with the chat (new replies, swipes, edits, deletes) and makes sure a chat switch never
 * writes one chat's world into another chat.
 */
export class EngineApp {
  readonly status = signal<AppStatus>('starting');
  readonly chatId = signal<string | null>(null);
  readonly world = signal<World | null>(null);
  readonly lastLoad = signal<LoadOutcome | null>(null);
  readonly warning = signal<string | null>(null);
  /** Why the engine could not start (shown in the Extensions tab), or null. */
  readonly startError = signal<string | null>(null);
  readonly saving = signal(false);
  /** What the tracker is doing right now, for the HUD ("Reading the reply"), or null when idle. */
  readonly activity = signal<string | null>(null);
  /** Bumped whenever the patch log changes, so Backstage re-renders. */
  readonly logVersion = signal(0);
  readonly settings = signal<Settings>(parseSettings(undefined));
  readonly hostKind: HostKind;
  readonly tracker: ModuleRegistry;
  readonly store: WorldStore;
  readonly gateway: AiGateway;
  /** Notes from the last extractions (clamped times, refused patches), newest last. */
  readonly notes = signal<string[]>([]);
  /** The lorebook agent of the open chat. */
  readonly lore: LoreService;
  /** The map agent: plans and builds buildings for the game view. */
  readonly map: MapService;
  /** The land outdoors: chunks built from the world map for the game view. */
  readonly outdoor: OutdoorService;
  /** Bumped whenever the lorebook container changes, so sheets re-render. */
  readonly loreVersion = signal(0);
  /** Bumped when a message's view should be redrawn (its delta or the roster changed). */
  readonly viewVersion = signal(0);
  /** The image studio's album of the open world. */
  readonly media: MediaStore;
  readonly studio: ImageStudio;
  private loreBusy = false;
  private loreAgain = false;

  private timeline: Timeline | null = null;
  private timelineChat: string | null = null;
  private sync: SyncData = emptySync();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private queue: Promise<void> = Promise.resolve();
  /**
   * The reply SillyTavern is writing a new swipe for. ST keeps the old text in the message while the swipe
   * generates, so the tracker treats that text as pending until it changes or the generation ends.
   */
  private regenerating: { id: number; hash: string } | null = null;
  /** The engine's outcome for the reply being written now, told to the narrator once (cleared when it ends). */
  private outcomeText = '';
  /** The last outcome the engine resolved, for the HUD and tests. */
  readonly lastResolution = signal<Resolution | null>(null);
  /** The approach chip the player tapped in the talk strip, a hint for the decider on the next line. */
  readonly approachHint = signal<string | null>(null);
  private readonly unsubs: (() => void)[] = [];
  private readonly saveDelay: number;
  private readonly interceptorWait: number;

  constructor(
    readonly host: HostAdapter,
    options: AppOptions = {},
  ) {
    this.hostKind = host.kind;
    this.saveDelay = options.saveDelay ?? 300;
    this.interceptorWait = options.interceptorWait ?? 45_000;
    this.tracker = createTracker();
    this.store = new WorldStore(host.header, host.bulk, { registry: this.tracker.patches });
    this.settings.value = parseSettings(host.readSettings());
    this.gateway = new AiGateway(host.model, { ...this.settings.value.gateway, routes: routesOf(this.settings.value.gateway) });
    this.lore = new LoreService(host.lore, host.bulk, (spec) => this.gateway.run(spec), this.loreOptions(), () => {
      this.loreVersion.value++;
      this.updatePrompt();
    });
    this.map = new MapService(host.bulk, (spec) => this.gateway.run(spec), this.lore);
    this.outdoor = new OutdoorService(host.bulk);
    this.media = new MediaStore(host.bulk);
    this.studio = new ImageStudio(this);
  }

  private loreOptions() {
    const l = this.settings.value.lore;
    return { every: l.every, maxActive: l.maxActive, maxSteps: l.maxSteps };
  }

  async start(): Promise<void> {
    await this.host.ready();
    this.host.setInterceptor(async (_chat, _contextSize, _abort, type) => {
      if (type === 'quiet') return;
      this.gateway.startTurn();
      if (type === 'swipe') {
        const chat = this.host.getChat();
        const last = chat[chat.length - 1];
        if (last && isStory(last)) this.regenerating = { id: last.id, hash: hashText(last.text) };
      }
      // Catch up first (a swipe or a reply the events missed), so the reply is written from the right state.
      const caughtUp = this.reconcile().then(() => (type === 'continue' || type === 'impersonate' ? undefined : this.decide()));
      await Promise.race([caughtUp, new Promise((r) => setTimeout(r, this.interceptorWait))]);
      this.updatePrompt();
    });
    this.unsubs.push(this.host.on('chat-changed', () => void this.switchChat()));
    for (const e of ['message-received', 'message-swiped', 'message-edited', 'message-deleted'] as const) {
      this.unsubs.push(this.host.on(e, () => void this.reconcile()));
    }
    // A swipe that ended without a new text (stopped or failed) leaves the old reply in place: read it again.
    this.unsubs.push(
      this.host.on('generation-ended', () => {
        if (this.outcomeText) {
          this.outcomeText = '';
          this.updatePrompt();
        }
        if (!this.regenerating) return;
        this.regenerating = null;
        void this.reconcile();
      }),
    );
    this.host.registerCommand('iee-lore', 'Immersive Engine: run a lorebook pass now; add an order to make it a manual pass (e.g. /iee-lore Mira is secretly a noble).', (args) =>
      this.lorePass(args.trim() || undefined),
    );
    await this.switchChat();
  }

  /** A lorebook pass now (the slash command). With an order it is a manual pass that may rewrite identities. */
  async lorePass(order?: string): Promise<string> {
    await this.idle();
    const world = this.timeline?.world;
    if (!world || !this.lore.openChat) return 'No chat open.';
    await this.lore.ensureEntries(world, calendarFor(world));
    return this.lore.run(world, calendarFor(world), this.loreMessages(), order ?? 'Review the story so far and save the scene: record any lasting facts, people and places that are missing.');
  }

  private loreMessages(): LoreMessage[] {
    return this.host
      .getChat()
      .filter((m) => !m.isSystem && !isPending(m))
      .map((m) => ({ id: m.id, name: m.name || (m.isUser ? 'Player' : 'Narrator'), isUser: m.isUser, text: m.text }));
  }

  /** Create entries for new important people and places, and run an automatic pass when one is due. */
  private async loreTurn(chatId: string): Promise<void> {
    const s = this.settings.value;
    if (!s.lore.enabled || !this.timeline || this.lore.openChat !== chatId) return;
    if (this.loreBusy) {
      // Check again once the current pass is done (a promotion may have happened meanwhile).
      this.loreAgain = true;
      return;
    }
    this.loreBusy = true;
    this.loreAgain = false;
    try {
      const world = this.timeline.world;
      const cal = calendarFor(world);
      await this.lore.ensureEntries(world, cal);
      const msgs = this.loreMessages();
      const last = [...msgs].reverse().find((m) => !m.isUser);
      if (s.tracker.extraction && last && this.lore.due(last.id) && this.host.getChatId() === chatId) {
        this.activity.value = 'Updating the lorebook';
        try {
          await this.lore.run(this.timeline?.world ?? world, cal, msgs);
        } finally {
          this.activity.value = null;
        }
      }
    } catch (error) {
      console.warn(LOG, 'Lorebook agent failed', error);
    } finally {
      this.loreBusy = false;
    }
    if (this.loreAgain) {
      this.loreAgain = false;
      await this.loreTurn(chatId);
    }
  }

  /** The map agent's background turn: make sure the player's building is planned before anyone opens the map. */
  private async mapTurn(chatId: string): Promise<void> {
    const s = this.settings.value;
    const world = this.timeline?.world;
    if (!s.map.enabled || !world || this.host.getChatId() !== chatId) return;
    try {
      await this.map.ensure(world);
    } catch (error) {
      console.warn(LOG, 'Map agent failed', error);
    }
  }

  /** Resolves when the lorebook agent has nothing left to do (for tests and the slash command). */
  async loreIdle(): Promise<void> {
    while (this.loreBusy || this.loreAgain) await new Promise((r) => setTimeout(r, 5));
  }

  /** What the extraction read from a message's current text (for the chat view's speaker fallback). */
  deltaFor(messageId: number): Delta | null {
    const msg = this.host.getChat()[messageId];
    if (!msg) return null;
    return this.sync.deltas[deltaKey(messageId, msg.text)] ?? null;
  }

  stop(): void {
    for (const u of this.unsubs.splice(0)) u();
  }

  updateSettings(change: (s: Settings) => Settings): void {
    const wasOn = this.settings.value.enabled;
    const next = parseSettings(change(structuredClone(this.settings.value)));
    this.settings.value = next;
    this.gateway.configure({ ...next.gateway, routes: routesOf(next.gateway) });
    this.lore.options = this.loreOptions();
    this.host.writeSettings(next);
    this.updatePrompt();
    // Switched back on: catch up with the replies written while it was off.
    if (next.enabled && !wasOn) void this.reconcile();
  }

  setVisibility(fieldId: string, visibility: Visibility): void {
    this.updateSettings((s) => ({ ...s, tracker: { ...s.tracker, visibility: { ...s.tracker.visibility, [fieldId]: visibility } } }));
  }

  /** Tracker context (calendar, visibility, word scales) for the current world. */
  context(world: Readonly<World> | null = this.world.value): TrackerContext {
    const fallback = { settings: { calendarId: 'fantasy' } } as World;
    return this.tracker.context(calendarFor(world ?? fallback), this.settings.value.tracker.visibility);
  }

  /** Engine-level change (not tied to the story). UI corrections use `correct()` instead. */
  dispatch(patches: readonly Patch[], meta: { source: PatchSource; messageId?: number | null }): World {
    if (!this.timeline) throw new Error('No world loaded');
    const world = this.timeline.dispatch(patches, meta);
    this.publish();
    this.scheduleSave();
    return world;
  }

  /**
   * A correction from the edit panel or the AI fix. It is tied to the latest tracked reply and kept with
   * it, so it survives swipes of that reply and is undone only when that reply is deleted.
   */
  correct(patches: readonly Patch[], source: 'user' | 'ai-fix'): World {
    if (!this.timeline) throw new Error('No world loaded');
    if (patches.length === 0) return this.timeline.world;
    const anchor = this.lastTrackedMessage();
    // Time in a correction (a treatment takes 20 minutes) acts on the body like story time. The raw patches are
    // kept, so a replay after a swipe expands them again against the state it replays onto.
    const world = this.timeline.dispatch(this.tracker.expandTime(this.timeline.world, patches), { source, messageId: anchor });
    if (anchor !== null) (this.sync.fixes[anchor] ??= []).push({ source, patches: structuredClone([...patches]) });
    this.publish();
    this.scheduleSave();
    return world;
  }

  /**
   * A menu action from the Self or Inventory screen (treat a wound, put on a cloak). Kept with the latest
   * reply like a correction, and told to the narrator once. Returns the reason when it cannot be done.
   */
  act(patches: readonly Patch[]): string | null {
    try {
      this.correct(patches, 'user');
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Set off toward a place on the map (W2). Returns the reason when it cannot be done. */
  travelTo(placeId: string): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const r = startJourney(world, placeId);
    if ('error' in r) return r.error;
    return this.act([...r.patches, { type: 'player.action', payload: { text: `set off toward ${world.places[placeId]?.nameKnown ? world.places[placeId]!.name : 'a place on the map'}` } }]);
  }

  /** Stop, make camp, press on, turn back or give up the journey (W2). */
  travelCommand(command: 'halt' | 'camp' | 'resume' | 'turn' | 'end'): string | null {
    const world = this.timeline?.world;
    if (!world?.travel.journey) return 'You are not on a journey.';
    if (command === 'turn') {
      const r = turnBack(world);
      return 'error' in r ? r.error : this.act([...r.patches, { type: 'player.action', payload: { text: 'turned back' } }]);
    }
    const state = { halt: 'halted', camp: 'camp', resume: 'moving', end: 'end' }[command] as 'halted' | 'camp' | 'moving' | 'end';
    const words = { halt: 'stopped for a while', camp: 'made camp', resume: 'got ready to move on', end: 'gave up the journey' }[command];
    return this.act([{ type: 'travel.state', payload: { state } }, { type: 'player.action', payload: { text: words } }]);
  }

  /** Walk the next beat: sent as the player's own short line, so the narrator writes it. */
  async walkOn(text?: string): Promise<void> {
    const world = this.timeline?.world;
    if (!world?.travel.journey) return;
    const who = world.player.name || this.host.getNames().user || 'I';
    await this.host.sendAsPlayer(text ?? (world.travel.journey.state === 'moving' ? `*${who} walks on.*` : `*${who} presses on.*`));
  }

  /** Light or put out a lamp, torch or candle (W2). */
  toggleLight(itemId: string): string | null {
    const world = this.timeline?.world;
    const item = world?.items[itemId];
    if (!world || !item) return 'Unknown item';
    const lit = world.light.sources[itemId]?.lit ?? false;
    return this.act([{ type: 'light.set', payload: { itemId, lit: !lit } }, { type: 'player.action', payload: { text: `${lit ? 'put out' : 'lit'} the ${item.name}` } }]);
  }

  /** Fill a lantern or lamp from a flask of lamp oil. */
  refuelLight(itemId: string): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const oil = Object.values(world.items).find((i) => i.tags.includes('lamp-oil') && (i.uses === null || i.uses > 0));
    if (!oil) return 'You have no lamp oil.';
    return this.act([{ type: 'clock.advance', payload: { seconds: 120 } }, { type: 'light.refuel', payload: { itemId, fuelId: oil.id } }, { type: 'player.action', payload: { text: `filled the ${world.items[itemId]?.name ?? 'lamp'} with oil` } }]);
  }

  /** Buy one of a merchant's wares, at the asking price or at a price struck by haggling (W3). */
  buy(npcId: string, stockId: string, priceSg?: number): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const r = buyPatches(world, npcId, stockId, priceSg);
    if ('error' in r) return r.error;
    const enc = world.mechanics.social.encounter;
    const done: Patch[] = priceSg !== undefined && enc?.npcId === npcId && enc.haggle ? [{ type: 'social.clear', payload: {} }] : [];
    return this.act([{ type: 'clock.advance', payload: { seconds: 120 } }, ...r.patches, ...done]);
  }

  /** Sell one of the player's things to a merchant (W3). */
  sell(npcId: string, itemId: string): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const r = sellPatches(world, npcId, itemId);
    return 'error' in r ? r.error : this.act([{ type: 'clock.advance', payload: { seconds: 120 } }, ...r.patches]);
  }

  /** Change a stack of foreign or clipped coins into local money with a money changer (W3). */
  changeMoney(npcId: string, coinItemId: string): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const r = changePatches(world, npcId, coinItemId);
    return 'error' in r ? r.error : this.act([{ type: 'clock.advance', payload: { seconds: 300 } }, ...r.patches]);
  }

  /** Start haggling over one of a merchant's wares: a social encounter priced in the local small coin (W3). */
  haggle(npcId: string, stockId: string): string | null {
    const world = this.timeline?.world;
    const m = world?.economy.merchants[npcId];
    const item = world?.items[stockId];
    const local = world ? localCurrency(world) : null;
    if (!world || !m || !item || !local) return 'Nothing to haggle over.';
    const asked = Math.max(1, Math.round(askPrice(world, m, item) / local.unitSg));
    const enc = startEncounter(world, npcId, 'haggle', { haggle: { item: item.name, asked, currency: local.unitPlural }, audience: Math.max(0, world.scene.present.length - 1) });
    return this.act([{ type: 'social.encounter', payload: enc }, { type: 'player.action', payload: { text: `started haggling with ${world.npcs[npcId]?.name ?? 'the merchant'} over the ${item.name} (asked ${amountWords(world, asked * local.unitSg)})` } }]);
  }

  /** Pay toward a debt to someone who is here: all of it, or what the purse holds (W3). */
  repay(debtId: string): string | null {
    const world = this.timeline?.world;
    const debt = world?.economy.debts[debtId];
    if (!world || !debt || !debt.owing) return 'Unknown debt';
    const npcId = debt.creditor.npcId;
    if (!npcId || !world.scene.present.includes(npcId)) return `${debt.creditor.name} is not here to be paid.`;
    const merchant = world.economy.merchants[npcId] ?? null;
    const worth = purseWorth(world, merchant);
    if (worth <= 0.001) return 'You have no money they will take.';
    const sg = Math.min(debt.owed, worth);
    const r = payPatches(world, sg, { npcId, merchant });
    if ('error' in r) return r.error;
    const paid = Math.min(debt.owed, r.plan.paid);
    const all = paid >= debt.owed - 0.01;
    return this.act([...r.patches, { type: 'economy.debt.pay', payload: { id: debt.id, sg: paid } }, { type: 'player.action', payload: { text: `${all ? 'paid off' : 'paid part of'} the debt to ${debt.creditor.name}: ${amountWords(world, paid)}` } }]);
  }

  /** Take the money kept at one of the player's properties into the purse (W3). */
  collectTill(propertyId: string): string | null {
    const world = this.timeline?.world;
    const p = world?.economy.property[propertyId];
    const local = world ? localCurrency(world, p?.placeId ?? world.player.placeId) : null;
    if (!world || !p || !local) return 'Unknown property';
    if (p.placeId && world.player.placeId !== p.placeId && !this.placeWithin(world, p.placeId)) return `You are not at ${p.name}.`;
    const coins = changeCoins(world, p.till, local);
    const sg = coins.reduce((s, c) => s + faceSg(world, c.type) * c.qty, 0);
    if (sg <= 0) return 'The till is empty.';
    return this.act([{ type: 'economy.property.update', payload: { id: p.id, changes: { till: Math.round((p.till - sg) * 100) / 100 } } }, ...receiveCoins(world, coins), { type: 'player.action', payload: { text: `took ${amountWords(world, sg)} from the till at ${p.name}` } }]);
  }

  private placeWithin(world: Readonly<World>, placeId: string): boolean {
    for (let id: string | null = world.player.placeId, n = 0; id && n < 12; id = world.places[id]?.parentId ?? null, n++) if (id === placeId) return true;
    return false;
  }

  /** Switch an optional module on (with its initial state) or off for this chat. */
  setModule(id: string, enabled: boolean): void {
    const world = this.timeline?.world;
    const m = this.tracker.list().find((x) => x.id === id);
    if (!world || !m) return;
    const patches: Patch[] = [{ type: 'tracker.module', payload: { id, enabled } }];
    if (enabled && world.tracker.modules[id]?.state == null && m.defaultState) patches.push({ type: 'tracker.moduleState', payload: { id, state: m.defaultState(world) } });
    this.correct(patches, 'user');
    this.updatePrompt();
  }

  /** Ask the model to fix the state, given what the player says is wrong. Nothing is applied yet. */
  async proposeFix(complaint: string): Promise<FixProposal> {
    const world = this.timeline?.world;
    if (!world) throw new Error('No world loaded');
    const chat = this.host.getChat();
    const ctx = this.context(world);
    const fix: Fix = await this.gateway.run(
      fixJob({ world, registry: this.tracker, ctx, playerName: this.playerName(), messages: this.recent(chat, chat.length - 1, 6), complaint }),
    );
    const { patches, notes } = turnPatches(world, fix, this.tracker, ctx, { playerNames: this.playerNames(), visibility: ctx.visibility, fix: true });
    return { explanation: fix.explanation || 'No explanation given.', patches, notes };
  }

  /** Forget what was read from the latest reply and read it again. */
  rereadLast(): Promise<void> {
    const last = this.lastTrackedMessage();
    if (last !== null) {
      const msg = this.host.getChat()[last];
      if (msg) delete this.sync.deltas[deltaKey(last, msg.text)];
      delete this.sync.applied[last];
    }
    return this.reconcile();
  }

  log(): readonly PatchLogEntry[] {
    return this.timeline?.entries() ?? [];
  }

  /** Resolves after every queued load/save/sync has finished. */
  idle(): Promise<void> {
    return this.queue;
  }

  /** Save now instead of waiting for the debounce. */
  flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      return this.enqueue(() => this.saveCurrent());
    }
    return this.queue;
  }

  switchChat(): Promise<void> {
    // Save the previous chat's pending changes under its own id before anything else.
    void this.flush();
    return this.enqueue(async () => {
      const chatId = this.host.getChatId();
      if (chatId === this.timelineChat && this.timeline) return;
      this.timeline = null;
      this.timelineChat = null;
      this.sync = emptySync();
      this.outcomeText = '';
      batch(() => {
        this.chatId.value = chatId;
        this.world.value = null;
        this.warning.value = null;
        this.lastLoad.value = null;
        this.status.value = chatId ? 'loading' : 'no-chat';
      });
      this.updatePrompt();
      if (!chatId) {
        await this.lore.open(null);
        await this.media.open(null);
        return;
      }
      try {
        const result = await this.store.load(chatId);
        if (this.host.getChatId() !== chatId) return; // switched again while loading; the next job handles it
        await this.lore.open(chatId);
        await this.media.open(result.timeline.world.id);
        if (this.host.getChatId() !== chatId) return;
        this.timeline = result.timeline;
        this.timelineChat = chatId;
        this.sync = result.outcome === 'migrated' ? emptySync() : parseSync(result.sync);
        if (result.outcome !== 'loaded') await this.store.save(chatId, result.timeline, { sync: this.sync });
        batch(() => {
          this.world.value = result.timeline.world;
          this.lastLoad.value = result.outcome;
          this.warning.value = result.warning ?? null;
          this.status.value = 'ready';
        });
        if (result.warning) console.warn(LOG, result.warning);
        await this.syncNow(chatId);
      } catch (error) {
        console.error(LOG, 'Failed to load world', error);
        batch(() => {
          this.warning.value = error instanceof Error ? error.message : String(error);
          this.status.value = 'error';
        });
      }
    });
  }

  /**
   * Start this chat's world over from the creator: a fresh world (same id, same clock) with the creator's patches
   * as its base, tracking only the messages from now on. Older messages stay as history the tracker never re-reads.
   */
  beginWorld(patches: readonly Patch[]): Promise<World> {
    let out: World | null = null;
    const job = this.enqueue(async () => {
      const chatId = this.host.getChatId();
      const old = this.timeline;
      if (!chatId || chatId !== this.timelineChat || !old) throw new Error('No world loaded');
      const fresh = Timeline.fresh(this.tracker.patches, createWorld(old.world.id, old.world.clock.seconds));
      const persona = this.host.getNames().user.trim();
      const base: Patch[] = [{ type: 'tracker.trackingFrom', payload: { messageId: this.host.getChat().length } }];
      if (persona) base.push({ type: 'player.set', payload: { name: persona.slice(0, 200) } });
      fresh.dispatch([...base, ...patches], { source: 'user' });
      fresh.compact();
      this.timeline = fresh;
      this.sync = emptySync();
      this.publish();
      this.updatePrompt();
      await this.store.save(chatId, fresh, { sync: this.sync });
      out = fresh.world;
    });
    return job.then(() => {
      if (!out) throw new Error('No world loaded');
      return out;
    });
  }

  /** Bring the world in step with the open chat. Cheap when nothing changed. */
  reconcile(): Promise<void> {
    return this.enqueue(async () => {
      const chatId = this.host.getChatId();
      if (!chatId || chatId !== this.timelineChat || !this.timeline) return;
      await this.syncNow(chatId);
    });
  }

  private async syncNow(chatId: string): Promise<void> {
    const timeline = this.timeline;
    if (!timeline) return;
    if (!this.settings.value.enabled) {
      // Switched off in the Extensions tab: no hidden calls, nothing in the prompt, the world waits.
      this.publish();
      this.updatePrompt();
      return;
    }
    const chat = this.chatView();

    if (timeline.world.tracker.trackingFrom === null) {
      // First time this world sees the chat: start from the latest reply; older history is not re-read.
      let start = chat.length;
      for (let i = chat.length - 1; i >= 0; i--) if (isStory(chat[i]!)) {
        start = i;
        break;
      }
      const patches: Patch[] = [{ type: 'tracker.trackingFrom', payload: { messageId: start } }];
      const persona = this.host.getNames().user.trim();
      if (persona && !timeline.world.player.name) patches.push({ type: 'player.set', payload: { name: persona.slice(0, 200) } });
      timeline.dispatch(patches, { source: 'engine' });
    }
    const from = timeline.world.tracker.trackingFrom ?? 0;
    const diverge = firstDivergence(chat, this.sync, from);
    if (diverge === null) {
      this.publish();
      this.updatePrompt();
      return;
    }

    try {
      timeline.rewindToBefore(diverge);
    } catch (error) {
      // The rewind would pass the oldest checkpoint (very old edit): keep the state and track from here.
      console.warn(LOG, 'Rewind failed, keeping state', error);
    }
    for (const key of Object.keys(this.sync.applied)) if (Number(key) >= diverge) delete this.sync.applied[key];
    pruneSync(this.sync, chat.length);
    this.publish();

    for (let id = Math.max(diverge, from); id < chat.length; id++) {
      const msg = chat[id]!;
      if (!isStory(msg)) continue;
      const pending = isPending(msg);
      const key = deltaKey(id, msg.text);
      let delta: Delta | null | undefined = pending ? null : this.sync.deltas[key];
      if (delta === undefined) {
        if (!this.settings.value.tracker.extraction) continue;
        delta = await this.extract(chat, id, id === from);
        if (this.host.getChatId() !== chatId || this.timeline !== timeline) return; // chat switched meanwhile
        this.sync.deltas[key] = delta;
      }
      this.applyResolution(timeline, chat, id);
      if (delta) this.applyDelta(timeline, delta, id);
      for (const fix of this.sync.fixes[id] ?? []) {
        try {
          timeline.dispatch(this.tracker.expandTime(timeline.world, fix.patches as Patch[]), { source: fix.source, messageId: id });
        } catch (error) {
          this.note(`A correction no longer fits after message ${id} and was skipped: ${(error as Error).message}`);
        }
      }
      if (!pending) {
        const aborted = (await this.worldTick(timeline, chatId, id, key)) || (await this.directorTurn(timeline, chatId, id, key));
        if (aborted) return;
      }
      // A reply still generating gets its corrections (so the new swipe is written from them) but no read yet.
      if (!pending) this.sync.applied[id] = hashText(msg.text);
      this.publish();
    }
    this.viewVersion.value++;
    this.updatePrompt();
    this.scheduleSave();
    void this.loreTurn(chatId).then(() => this.mapTurn(chatId));
  }

  /**
   * The batched world tick after a reply: off-screen lives of important people who are away, and the nightly
   * reflection. Its answer is cached with the reply's text, so a swipe back replays the same lives exactly.
   * Returns true when the chat changed meanwhile (the caller stops).
   */
  private async worldTick(timeline: Timeline, chatId: string, id: number, key: string): Promise<boolean> {
    for (let n = 0; n < MAX_TICKS_PER_REPLY; n++) {
      const plan = planTick(timeline.world);
      if (!plan) return false;
      const tkey = `${key}#${n}`;
      let raw = this.sync.ticks[tkey];
      if (raw === undefined) {
        const s = this.settings.value;
        if (plan.npcs.length === 0 || !s.tracker.extraction || !s.people.ticks) raw = null;
        else {
          this.activity.value = 'Moving the world on';
          try {
            raw = await this.gateway.run(npcTickJob(timeline.world, plan, calendarFor(timeline.world)));
          } catch (error) {
            console.warn(LOG, 'World tick failed', error instanceof Error ? error.message : error);
            raw = null;
          } finally {
            this.activity.value = null;
          }
          if (this.host.getChatId() !== chatId || this.timeline !== timeline) return true;
        }
        this.sync.ticks[tkey] = raw;
      }
      const parsed = raw === null ? null : TickResultSchema.safeParse(raw);
      const result: TickResult | null = parsed?.success ? parsed.data : null;
      const patches = tickPatches(timeline.world, plan, result);
      try {
        timeline.dispatch(patches, { source: 'world-tick', messageId: id });
      } catch (error) {
        this.note(`#${id}: world tick refused: ${(error as Error).message}`);
        for (const p of patches) {
          try {
            timeline.dispatch([p], { source: 'world-tick', messageId: id });
          } catch {
            // skip the one that no longer fits
          }
        }
      }
    }
    return false;
  }

  /**
   * The director after a reply (W4): a last chance when the player is in mortal danger, and, when a run is due, one
   * weighing of the world. The AI side call's proposals are cached with the reply's text, so a swipe back replays the
   * same choice. Returns true when the chat changed meanwhile.
   */
  private async directorTurn(timeline: Timeline, chatId: string, id: number, key: string): Promise<boolean> {
    const s = this.settings.value;
    if (!s.director.enabled) return false;
    const dispatch = (patches: Patch[]) => {
      if (patches.length === 0) return;
      try {
        timeline.dispatch(patches, { source: 'director', messageId: id });
      } catch (error) {
        this.note(`#${id}: director refused: ${(error as Error).message}`);
      }
    };
    dispatch(lastChance(timeline.world));
    const world = timeline.world;
    if (world.director.nextRun > world.clock.seconds) return false;
    const pressures = pressurePoints(world);
    const dkey = `${key}#dir`;
    let raw = this.sync.ticks[dkey];
    if (raw === undefined) {
      if (!s.director.ai || !s.tracker.extraction || pressures.length === 0) raw = null;
      else {
        this.activity.value = 'The director weighs the world';
        try {
          raw = await this.gateway.run(directorJob(world, pressures, calendarFor(world)));
        } catch (error) {
          console.warn(LOG, 'Director call failed', error instanceof Error ? error.message : error);
          raw = null;
        } finally {
          this.activity.value = null;
        }
        if (this.host.getChatId() !== chatId || this.timeline !== timeline) return true;
      }
      this.sync.ticks[dkey] = raw;
    }
    dispatch(directorRun(timeline.world, aiCandidates(raw, pressures)));
    return false;
  }

  /** Change the director's settings for this world (preset, knobs, themes, never-touch list, direction). */
  setDirector(changes: Partial<DirectorConfig>): string | null {
    try {
      this.correct([{ type: 'director.config', payload: { changes } }], 'user');
      this.updatePrompt();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** The player's own notes on a thread. */
  threadNote(threadId: string, notes: string): string | null {
    try {
      this.correct([{ type: 'thread.note', payload: { id: threadId, notes: notes.slice(0, 2000) } }], 'user');
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Let a thread go (told to the narrator), or take a closed one up again. */
  dropThread(threadId: string): string | null {
    const world = this.timeline?.world;
    const t = world?.threads.list[threadId];
    if (!world || !t) return 'Unknown thread';
    if (t.status !== 'active') return this.act([{ type: 'thread.reopen', payload: { id: t.id } }, { type: 'player.action', payload: { text: `took up "${t.title}" again` } }]);
    return this.act([
      { type: 'thread.close', payload: { id: t.id, status: 'dropped', epilogue: `${world.player.name || 'You'} let "${t.title}" go.`.slice(0, 400), changes: whatChanged(world, t) } },
      { type: 'player.action', payload: { text: `decided to let "${t.title}" go` } },
    ]);
  }

  /* ---------- fantasy depth (W6): magic, faith, the mind, crafting ---------- */

  /** Cast a known spell from the Magic screen (Sense Magic, a light, a ward). The narrator hears the outcome once. */
  cast(spellId: string, target = ''): { error: string | null; text: string } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', text: '' };
    const spell = world.magic.grimoire[spellId];
    if (!spell) return { error: 'You do not know that spell.', text: '' };
    const r = castSpell(world, { spell, target }, mathRandom);
    if (r.impossible) return { error: `You cannot cast ${spell.name}: ${r.impossible}.`, text: '' };
    const text = r.facts.join(' ');
    const error = this.act([{ type: 'clock.advance', payload: { seconds: Math.max(1, r.seconds) } }, ...r.patches, { type: 'player.action', payload: { text: `cast ${spell.name}${target ? ` on ${target}` : ''}: ${r.grade} (${text})`.slice(0, 200) } }]);
    return { error, text };
  }

  /** Start (or replace) a research project: a draft of components, from nothing, a known spell, or two merged. */
  startResearch(name: string, draft: Components, baseId: string | null, mergeId: string | null): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const why = incoherence(draft);
    if (why) return `That makes no sense: ${why}.`;
    const research: Research = { id: `r-${slug(name || 'spell')}-${world.magic.seq + 1}`.slice(0, 80), name: (name.trim() || 'Untitled spell').slice(0, 80), baseId, mergeId, draft, progress: 0, hours: 0, attempts: 0, notes: [], since: world.clock.seconds };
    return this.act([{ type: 'magic.research.set', payload: { research } }]);
  }

  /** One sitting of research (hours at the desk): time, mana and fatigue for a step toward the spell. */
  research(hours: number): { error: string | null; note: string; grade: string | null } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', note: '', grade: null };
    const r = researchStep(world, Math.max(0.5, Math.min(8, hours)), mathRandom);
    if ('error' in r) return { error: r.error, note: '', grade: null };
    const name = world.magic.research!.name;
    const error = this.act([...r.patches, { type: 'player.action', payload: { text: `spent ${formatDuration(Math.round(r.hours * 3600))} researching a spell (${name}): ${r.note}${r.progress >= 1 ? ' The spell is finished.' : ''}`.slice(0, 200) } }]);
    return { error, note: r.note, grade: r.grade };
  }

  dropResearch(): string | null {
    return this.act([{ type: 'magic.research.set', payload: { research: null } }]);
  }

  /** Choose a god (once, for life). */
  worship(godId: string, godName: string): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    if (world.faith.god) return 'You can never change your god.';
    return this.act([{ type: 'faith.set', payload: { god: godId, godName, favor: 25 } }, { type: 'player.action', payload: { text: `swore themself to ${godName}, for life` } }]);
  }

  pray(minutes: number, ritual: boolean): { error: string | null; grade: string | null } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', grade: null };
    if (!world.faith.god) return { error: 'You have no god to pray to.', grade: null };
    if (world.faith.cutOff) return { error: 'Your god has turned away from you for good.', grade: null };
    const r = prayerRoll(world, minutes, ritual, mathRandom);
    const error = this.act([...r.patches, { type: 'player.action', payload: { text: `${ritual ? 'held a ritual' : 'prayed'} to ${godOf(world)?.name ?? 'their god'} for ${minutes} minutes` } }]);
    return { error, grade: r.grade };
  }

  meditate(minutes: number): { error: string | null; grade: string | null } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', grade: null };
    if (world.body.status !== 'awake') return { error: `You are ${world.body.status}.`, grade: null };
    const r = meditationRoll(world, minutes, mathRandom);
    const error = this.act([...r.patches, { type: 'player.action', payload: { text: `meditated for ${minutes} minutes` } }]);
    return { error, grade: r.grade };
  }

  /** "Is it real?" from the Mind tab: test what they last perceived. */
  testReality(): { error: string | null; text: string } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', text: '' };
    const r = playAuto(world, 'is-it-real', { target: 'what they see' }, mathRandom);
    if (!r.ok) return { error: r.reason, text: '' };
    const text = r.facts.slice(0, 1).join(' ');
    return { error: this.act([...r.patches, { type: 'player.action', payload: { text: `tested whether it was real: ${text}`.slice(0, 200) } }]), text };
  }

  setMarkUnreal(on: boolean): string | null {
    return this.act([{ type: 'psyche.config', payload: { markUnreal: on } }]);
  }

  /** Scribe a scroll of a known spell: an hour, the spell's mana, an Arcana check; one use, no mana to read. */
  scribe(spellId: string): { error: string | null; text: string } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', text: '' };
    const sp = world.magic.grimoire[spellId];
    if (!sp) return { error: 'You do not know that spell.', text: '' };
    const cost = spellCost(world, sp).mana;
    if (cost > world.magic.mana) return { error: 'Not enough mana to bind the spell into a scroll.', text: '' };
    const ok = mathRandom.next() < 0.35 + skillTierOf0(world.body, 'arcana') * 0.1;
    const patches: Patch[] = [{ type: 'clock.advance', payload: { seconds: 3600 } }, { type: 'magic.mana', payload: { delta: -cost, at: null, spend: true } }, { type: 'body.skill.use', payload: { skill: 'arcana', difficulty: 'normal', success: ok, teacher: false } }];
    if (ok) {
      const it = makeItem(world, itemId(world, `scroll of ${sp.name}`), 'scroll', { at: 'place', placeId: null }, { name: `scroll of ${sp.name}`.slice(0, 80), description: `holds ${sp.name}; read it to cast without mana` });
      it.tags = [...it.tags, `spell:${sp.id}`].slice(0, 12);
      it.loc = stowLocation(world, it);
      patches.push({ type: 'item.add', payload: it });
    }
    const text = ok ? `The runes hold: a scroll of ${sp.name}.` : 'A rune slips and the scroll is spoiled; the mana is gone.';
    return { error: this.act([...patches, { type: 'player.action', payload: { text: `spent an hour scribing a scroll of ${sp.name}: ${ok ? 'it worked' : 'it failed'}` } }]), text };
  }

  /** Recharge an anti-magic restraint someone else wears or that lies here (never your own). */
  recharge(itemId: string): string | null {
    const world = this.timeline?.world;
    const it = world?.items[itemId];
    if (!world || !it) return 'Nothing to recharge.';
    if (!it.tags.includes('anti-magic')) return `${it.name} holds no anti-magic charge.`;
    if (it.loc.at === 'worn') return 'You cannot recharge what you wear yourself.';
    if (world.magic.mana < 15) return 'Not enough mana (it takes 15).';
    return this.act([{ type: 'magic.mana', payload: { delta: -15, at: null, spend: true } }, { type: 'item.update', payload: { id: it.id, changes: { uses: 7 } } }, { type: 'clock.advance', payload: { seconds: 600 } }, { type: 'player.action', payload: { text: `recharged ${it.name}` } }]);
  }

  /** Make something from a recipe (auto-resolved by skill; a master lands just below their best). */
  craft(recipeId: string): { error: string | null; text: string } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', text: '' };
    if (world.body.status !== 'awake') return { error: `You are ${world.body.status}.`, text: '' };
    const plan = planCraft(world, recipeId);
    if (plan.why) return { error: plan.why, text: '' };
    const grade = craftGrade(world, plan, mathRandom, true);
    const r = craftPatches(world, plan, grade);
    const text = r.facts.join(' ');
    return { error: this.act([...r.patches, { type: 'player.action', payload: { text: `worked at making ${plan.recipe.name}: ${text}`.slice(0, 200) } }]), text };
  }

  /** Try materials together to find a new recipe. */
  experiment(itemIds: string[]): { error: string | null; text: string } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', text: '' };
    const r = experiment(world, itemIds, mathRandom);
    if (r.patches.length === 0) return { error: r.text, text: '' };
    return { error: this.act([...r.patches, { type: 'player.action', payload: { text: `experimented with ${itemIds.map((id) => world.items[id]?.name ?? '').filter(Boolean).join(' and ')}: ${r.text}`.slice(0, 200) } }]), text: r.text };
  }

  drinkPotion(itemId: string): string | null {
    const world = this.timeline?.world;
    const it = world?.items[itemId];
    if (!world || !it) return 'Nothing to drink.';
    const r = potionPatches(world, it);
    if ('error' in r) return r.error;
    return this.act([...r.patches, { type: 'player.action', payload: { text: r.text } }]);
  }

  /** The spicy module's own settings: hard limits, prose length, the fertility tracker. */
  setSpicy(changes: { hardLimits?: string[]; prose?: 'short' | 'medium' | 'long'; fertility?: boolean }): string | null {
    return this.act([{ type: 'spicy.config', payload: changes }]);
  }

  /* ---------- everyday life (W5) ---------- */

  /**
   * The wait control: let up to `hours` pass, resting or following the daily routine, and stop on the first thing
   * worth stopping for. Returns how long passed and why it stopped (or the reason it could not wait).
   */
  waitFor(hours: number, routine: boolean): { error: string | null; seconds: number; reason: string | null } {
    const world = this.timeline?.world;
    if (!world) return { error: 'No world loaded', seconds: 0, reason: null };
    if (world.body.status === 'dead') return { error: 'Your character is dead.', seconds: 0, reason: null };
    if (routine && (!world.life.routine.on || world.life.routine.slots.length === 0)) return { error: 'Set a daily routine first.', seconds: 0, reason: null };
    const plan = planWait(this.tracker, world, hours * 3600, routine);
    if (plan.seconds <= 0) return { error: plan.reason ?? 'Time would not pass.', seconds: 0, reason: plan.reason };
    const text = `let ${formatDuration(plan.seconds)} pass${routine ? ' following their daily routine' : ''}${plan.reason ? `, until ${plan.reason}` : ''}`;
    const error = this.act([{ type: 'life.wait', payload: { seconds: plan.seconds, routine } }, { type: 'player.action', payload: { text: text.slice(0, 200) } }]);
    return { error, seconds: error ? 0 : plan.seconds, reason: plan.reason };
  }

  /** Spend time on something for yourself: a book, music, a bath, the garden, chores. */
  spend(kind: LeisureKind, hours: number, itemId: string | null = null): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const def = LEISURE[kind];
    if (def.home && !atHome(world)) return 'You need to be at home for that.';
    if (kind === 'read' && (!itemId || !world.items[itemId])) return 'Pick something to read.';
    const what = kind === 'read' ? `read ${world.items[itemId!]!.name}` : def.label.toLowerCase();
    return this.act([{ type: 'life.spend', payload: { kind, hours, itemId } }, { type: 'player.action', payload: { text: `spent ${formatDuration(Math.round(hours * 3600))} on ${what}`.slice(0, 200) } }]);
  }

  setRoutine(slots: RoutineSlot[], on: boolean): string | null {
    return this.act([{ type: 'life.routine', payload: { slots, on } }]);
  }

  /** Make the place where the player is their home (the story agreed the rent or the price). */
  liveHere(tenure: Tenure): string | null {
    const world = this.timeline?.world;
    const place = world?.player.placeId ? world.places[world.player.placeId] : undefined;
    if (!world || !place) return 'You are nowhere in particular.';
    const now = world.clock.seconds;
    const prop = Object.values(world.economy.property).find((p) => p.placeId === place.id);
    const home: Home = { placeId: place.id, name: place.name, tenure, propertyId: prop?.id ?? null, rentDueId: null, bed: tenure === 'lodging' ? 1 : 2, lock: tenure === 'lodging' ? 1 : 2, hearth: tenure !== 'lodging', pantryKcal: 0, tidy: 60, help: false, since: now, lastChores: now, lastDay: Math.floor(now / 86400) };
    return this.act([{ type: 'life.home.set', payload: { home } }, { type: 'player.action', payload: { text: `made ${place.name} their home` } }]);
  }

  leaveHome(): string | null {
    const h = this.timeline?.world.life.home;
    if (!h) return 'You have no home on record.';
    return this.act([{ type: 'life.home.set', payload: { home: null } }, { type: 'player.action', payload: { text: `gave up ${h.name} as their home` } }]);
  }

  eatFromPantry(): string | null {
    const world = this.timeline?.world;
    if (!world?.life.home || !atHome(world)) return 'You need to be at home.';
    if (world.life.home.pantryKcal < 500) return 'The pantry is nearly bare.';
    return this.act([{ type: 'body.activity', payload: { activity: 'meal' } }, { type: 'body.intake', payload: { kcal: 700, waterL: 0.4 } }, { type: 'life.pantry', payload: { kcal: -700 } }, { type: 'clock.advance', payload: { seconds: 1800 } }, { type: 'body.activity', payload: { activity: 'other' } }, { type: 'player.action', payload: { text: 'had a meal from the pantry at home' } }]);
  }

  /** Lay a carried food item up in the pantry. */
  storeFood(itemId: string): string | null {
    const world = this.timeline?.world;
    const item = world?.items[itemId];
    if (!world?.life.home || !atHome(world)) return 'You need to be at home.';
    if (!item?.food) return 'That is not food.';
    const kcal = Math.round(item.food.kcal * item.qty * (item.uses !== null ? Math.max(1, item.uses) : 1));
    return this.act([{ type: 'item.remove', payload: { id: item.id } }, { type: 'life.pantry', payload: { kcal } }, { type: 'player.action', payload: { text: `put ${item.name} away in the pantry` } }]);
  }

  /** Take wages waiting from an employer (at the workplace, or with the employer present). */
  collectPay(jobId: string): string | null {
    const world = this.timeline?.world;
    const j = world?.life.jobs[jobId];
    if (!world || !j) return 'Unknown job';
    if (j.readySg <= 0.005) return 'No wages are waiting.';
    const there = (j.placeId !== null && this.placeWithin(world, j.placeId)) || (j.employer.npcId !== null && world.scene.present.includes(j.employer.npcId));
    if (!there) return `You need to see ${j.employer.name} to be paid.`;
    const local = localCurrency(world, j.placeId ?? world.player.placeId);
    if (!local) return 'There is no money here to be paid in.';
    const coins = changeCoins(world, j.readySg, local);
    const sg = coins.reduce((s, c) => s + faceSg(world, c.type) * c.qty, 0);
    if (sg <= 0) return 'Too little to pay out in coin.';
    return this.act([{ type: 'life.job.update', payload: { id: j.id, changes: { readySg: Math.max(0, Math.round((j.readySg - sg) * 100) / 100) } } }, ...receiveCoins(world, coins), { type: 'player.action', payload: { text: `collected ${amountWords(world, sg)} in wages as ${j.title}` } }]);
  }

  quitJob(jobId: string): string | null {
    const j = this.timeline?.world.life.jobs[jobId];
    if (!j || j.status !== 'employed') return 'You do not work there.';
    return this.act([{ type: 'life.job.update', payload: { id: j.id, changes: { status: 'quit' } } }, { type: 'player.action', payload: { text: `told ${j.employer.name} they are leaving the work as ${j.title}` } }]);
  }

  /** Take work offered on the notice board: the narrator plays the asking. */
  takeBoardJob(job: NonNullable<Notice['job']>): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const now = world.clock.seconds;
    const hours = parseHours(job.hours);
    const j: Job = { id: `job-${slug(job.title)}-${world.life.seq + 1}`.slice(0, 80), title: job.title, employer: { npcId: null, name: job.employer }, placeId: world.player.placeId, skill: job.skill ?? jobSkill(job.title), days: parseDays(job.days, calendarFor(world).weekdays), from: hours.from, to: hours.to, wageSg: job.wageSg, payEveryDays: 7, owedSg: 0, readySg: 0, nextPayAt: now + 7 * 86400, standing: 5, shifts: 0, missed: 0, hoursToday: 0, lastShift: null, rank: 0, coworkers: [], status: 'employed', since: now, lastDay: Math.floor(now / 86400) };
    return this.act([{ type: 'life.job.add', payload: j }, { type: 'player.action', payload: { text: `answered the notice and took work as ${job.title} for ${job.employer}` } }]);
  }

  /** Write a letter to someone; it travels at real speed and may be lost or opened on the way. */
  sendLetter(npcId: string, text: string, via: LetterVia): string | null {
    const world = this.timeline?.world;
    const n = world?.npcs[npcId];
    if (!world || !n) return 'Unknown person';
    if (!text.trim()) return 'The letter is empty.';
    if (world.scene.present.includes(npcId)) return `${n.name} is right here; just talk.`;
    const letter = planLetter(world, { to: { npcId, name: n.name }, text: text.trim(), via });
    return this.act([{ type: 'life.letter.add', payload: letter }, { type: 'player.action', payload: { text: `wrote a letter to ${n.name} and sent it off${via === 'rider' ? ' with a hired rider' : via === 'ship' ? ' by ship' : ''}` } }]);
  }

  /** Open a letter that has come: the narrator hears what it says. */
  readLetter(letterId: string): string | null {
    const world = this.timeline?.world;
    const l = world?.life.letters[letterId];
    if (!world || !l || !l.toPlayer) return 'Unknown letter';
    if (l.state !== 'arrived') return 'That letter has not come.';
    if (!letterHere(world, l)) return `It is waiting for you at ${l.toPlaceId ? (world.places[l.toPlaceId]?.name ?? 'home') : 'home'}.`;
    return this.act([{ type: 'life.letter.update', payload: { id: l.id, changes: { state: 'read' } } }, { type: 'player.action', payload: { text: `read the letter from ${l.from.name}: "${l.text.slice(0, 150)}"` } }]);
  }

  /** A life goal of the player's own; it becomes a quiet personal thread. */
  addAmbition(text: string): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const goal = text.trim().slice(0, 200);
    if (!goal) return 'Say what you want.';
    const patches = lifeAfter(world, { ambitions: [{ who: 'player', wants: goal, kind: 'other', status: 'open' }] }, [], 1);
    if (patches.length === 0) return 'You already want that.';
    return this.act([...patches, { type: 'player.action', payload: { text: `set their heart on a life goal: ${goal}`.slice(0, 200) } }]);
  }

  setAmbitionStatus(id: string, status: 'achieved' | 'abandoned'): string | null {
    const world = this.timeline?.world;
    const a = world?.life.ambitions[id];
    if (!world || !a) return 'Unknown goal';
    const patches = lifeAfter(world, { ambitions: [{ who: a.subject === 'player' ? 'player' : (world.npcs[a.subject]?.name ?? a.subject), wants: a.text, kind: a.kind, status }] }, [], 1);
    return this.act(patches);
  }

  setHeir(heir: { npcId: string | null; name: string } | null): string | null {
    return this.act([{ type: 'life.heir', payload: { heir } }]);
  }

  /** Read the notice board: wanted posters the player sees are known from then on. */
  readBoard(): string | null {
    const world = this.timeline?.world;
    if (!world) return 'No world loaded';
    const board = noticeBoard(world, seasonWork(world), { employer: EMPLOYERS });
    if (board.length === 0) return 'There is no notice board here.';
    const seen: Patch[] = board.filter((n) => n.lawNoticeId && !world.law.notices[n.lawNoticeId]?.seen).map((n) => ({ type: 'law.notice.update', payload: { id: n.lawNoticeId!, changes: { seen: true } } }));
    return this.act([...seen, { type: 'clock.advance', payload: { seconds: 300 } }, { type: 'player.action', payload: { text: 'stopped to read the notice board' } }]);
  }

  /** Say the player will go to a wedding or funeral (the narrator plays it when the day comes). */
  attend(eventId: string): string | null {
    const world = this.timeline?.world;
    const e = world?.life.events.find((x) => x.id === eventId);
    if (!world || !e || !e.attendable) return 'Unknown gathering';
    return this.act([{ type: 'life.event.update', payload: { id: e.id, changes: { attended: true } } }, { type: 'player.action', payload: { text: `means to be at ${e.text.replace(/\.$/, '').replace(/^The /, 'the ')}` } }]);
  }

  /** The player message a reply answers: the nearest user message before it, if no other reply sits between. */
  private playerMessageBefore(chat: readonly ChatMessage[], replyId: number): ChatMessage | null {
    for (let i = replyId - 1; i >= 0; i--) {
      const m = chat[i]!;
      if (m.isSystem) continue;
      return m.isUser ? m : null;
    }
    return null;
  }

  private resolutionKey(m: ChatMessage): string {
    return `${m.id}:${hashText(m.text)}`;
  }

  /**
   * Step 1 and 2 of a turn: tag the player's message and let the rules resolve it, before the narrator writes.
   * Cached per message text, so a swipe of the reply is written from the same outcome.
   */
  private decide(): Promise<void> {
    return this.enqueue(async () => {
      this.outcomeText = '';
      const timeline = this.timeline;
      const chatId = this.timelineChat;
      const s = this.settings.value;
      const travelling = Boolean(timeline?.world.travel.journey) && s.travel.engine;
      if (!timeline || !chatId || !s.enabled || (!s.mechanics.decider && !travelling)) return;
      const chat = this.chatView();
      const last = chat[chat.length - 1];
      if (!last) return;
      // A new reply answers the last message; a swipe re-writes the last reply.
      const player = last.isUser ? last : isStory(last) ? this.playerMessageBefore(chat, last.id) : null;
      if (!player || player.id < (timeline.world.tracker.trackingFrom ?? 0) || !player.text.trim()) return;
      await this.wakeModules(this.latestText());
      const key = this.resolutionKey(player);
      let res = this.sync.resolutions[key];
      if (res === undefined) {
        if (s.mechanics.decider) {
          this.activity.value = 'Weighing the attempt';
          try {
            const before = chat.slice(0, player.id).reverse().find((m) => isStory(m))?.text ?? '';
            const approach = this.approachHint.value;
            // The decision model reads the move first: plain moves need no language model at all, clear checks and
            // fights are settled from its answers, and the rest go to the language model with its reading as a hint.
            // A tapped approach chip or a talk already going on is social by definition: straight to the model.
            const talking = Boolean(approach) || Boolean(timeline.world.mechanics.social.encounter);
            const plan = talking ? null : await this.jevMove(timeline.world, player.text, before);
            if (this.host.getChatId() !== chatId || this.timeline !== timeline) return;
            if (plan?.use === 'skip') res = null;
            else if (plan?.use === 'direct') res = resolveDecision(timeline.world, plan.decision, mathRandom);
            else {
              const decision = await this.gateway.run(deciderJob({ world: timeline.world, playerName: this.playerName(), message: player.text, before, approach, hint: plan?.hint ?? '' }));
              if (this.host.getChatId() !== chatId || this.timeline !== timeline) return;
              res = resolveDecision(timeline.world, decision, mathRandom);
            }
          } catch (error) {
            console.warn(LOG, 'Decider failed', error instanceof Error ? error.message : error);
            res = null;
          } finally {
            this.activity.value = null;
          }
        } else res = null;
        // On the way: the engine walks the beat now, so the reply narrates exactly that stretch (W2).
        if (travelling) {
          let w = timeline.world;
          if (res && res.patches.length > 0) {
            try {
              w = applyPatches(w, this.tracker.expandTime(w, res.patches as Patch[]), this.tracker.patches).world;
            } catch {
              // the outcome does not fit; plan the beat from the world as it is
            }
          }
          const beat = planTravelTurn(w, player.text, this.tracker.patches);
          if (beat) res = { kind: res?.kind ?? 'none', text: [res?.text, beat.text].filter(Boolean).join('\n'), patches: [...(res?.patches ?? []), ...beat.patches] };
        }
        this.sync.resolutions[key] = res;
        this.approachHint.value = null;
        if (res) this.note(`#${player.id}: ${res.text}`);
        this.scheduleSave();
        // A swipe was already caught up without it: replay the reply with the outcome in place.
        if (res && !last.isUser) {
          delete this.sync.applied[last.id];
          await this.syncNow(chatId);
        }
      }
      this.outcomeText = res?.text ?? '';
      this.lastResolution.value = res ? (res as Resolution) : null;
    });
  }

  /** The engine's outcome for the player message before this reply lands with the reply. */
  private applyResolution(timeline: Timeline, chat: readonly ChatMessage[], replyId: number): void {
    const player = this.playerMessageBefore(chat, replyId);
    if (!player) return;
    const res = this.sync.resolutions[this.resolutionKey(player)];
    if (!res || res.patches.length === 0) return;
    // Outcomes that take time (a mini game, a travel beat) act on the body like story time.
    let patches = res.patches as Patch[];
    try {
      patches = this.tracker.expandTime(timeline.world, patches);
    } catch {
      // keep the raw patches; dispatch reports what does not fit
    }
    try {
      timeline.dispatch(patches, { source: 'engine', messageId: replyId });
    } catch (error) {
      this.note(`#${replyId}: outcome refused: ${(error as Error).message}`);
      for (const p of patches) {
        try {
          timeline.dispatch([p], { source: 'engine', messageId: replyId });
        } catch {
          // skip the one that no longer fits
        }
      }
    }
  }

  /** The chat as the tracker should read it: a reply being re-generated for a swipe counts as pending. */
  private chatView(): ChatMessage[] {
    const chat = this.host.getChat();
    const r = this.regenerating;
    if (!r) return chat;
    const m = chat[r.id];
    if (!m || hashText(m.text) !== r.hash || r.id !== chat.length - 1) {
      this.regenerating = null;
      return chat;
    }
    return chat.map((x) => (x.id === r.id ? { ...x, text: '' } : x));
  }

  private applyDelta(timeline: Timeline, delta: Delta, messageId: number): void {
    const ctx = this.context(timeline.world);
    const { patches, notes } = turnPatches(timeline.world, delta, this.tracker, ctx, { playerNames: this.playerNames(), visibility: ctx.visibility });
    for (const n of notes) this.note(`#${messageId}: ${n}`);
    try {
      timeline.dispatch(patches, { source: 'extraction', messageId });
    } catch (error) {
      // One bad patch should not lose the whole reply: apply what still fits, one by one.
      if (!(error instanceof PatchError)) throw error;
      this.note(`#${messageId}: ${error.message}`);
      for (const p of patches) {
        try {
          timeline.dispatch([p], { source: 'extraction', messageId });
        } catch (e) {
          this.note(`#${messageId}: refused ${p.type}: ${(e as Error).message}`);
        }
      }
    }
  }

  private async extract(chat: readonly ChatMessage[], id: number, bootstrap: boolean): Promise<Delta | null> {
    const world = this.timeline!.world;
    const ctx = this.context(world);
    const count = this.settings.value.tracker.contextMessages * (bootstrap ? 2 : 1);
    this.activity.value = 'Reading the reply';
    try {
      const messages = this.recent(chat, id, count);
      await this.wakeModules(gateText(messages));
      return await this.gateway.run(extractionJob({ world, registry: this.tracker, ctx, playerName: this.playerName(), messages }));
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.warn(LOG, 'Extraction failed', msg);
      this.warning.value = `Could not read message ${id}: ${msg}`;
      return null;
    } finally {
      this.activity.value = null;
    }
  }

  private recent(chat: readonly ChatMessage[], uptoId: number, count: number): TurnMessage[] {
    const out: TurnMessage[] = [];
    for (let i = uptoId; i >= 0 && out.length < count; i--) {
      const m = chat[i]!;
      if (m.isSystem || isPending(m)) continue;
      out.unshift({ id: m.id, isUser: m.isUser, name: m.name || (m.isUser ? 'Player' : 'Narrator'), text: m.text });
    }
    return out;
  }

  private lastTrackedMessage(): number | null {
    const ids = Object.keys(this.sync.applied).map(Number);
    return ids.length > 0 ? Math.max(...ids) : null;
  }

  private playerName(): string {
    return this.timeline?.world.player.name || this.host.getNames().user;
  }

  private playerNames(): string[] {
    const names = [this.host.getNames().user, this.timeline?.world.player.name ?? ''];
    return [...names, 'you', 'player', 'user', '{{user}}'].filter(Boolean);
  }

  private note(text: string): void {
    console.info(LOG, text);
    this.notes.value = [...this.notes.value.slice(-49), text];
  }

  private publish(): void {
    batch(() => {
      this.world.value = this.timeline?.world ?? null;
      this.logVersion.value++;
    });
  }

  /** The state in words the narrator gets (empty when injection is off). */
  promptText(): string {
    const world = this.timeline?.world;
    const s = this.settings.value;
    if (!world || !s.enabled || !s.tracker.inject) return '';
    const extra = this.promptExtras.flatMap((f) => {
      try {
        return f(world) ?? [];
      } catch (e) {
        console.warn(LOG, 'a prompt line failed', e);
        return [];
      }
    });
    return [stateInWords(world, this.tracker, this.context(world), this.latestText()), ...extra].join('\n');
  }

  /** More lines for the narrator from the views (the street around the player, from the living town). */
  readonly promptExtras: ((world: Readonly<World>) => string | null)[] = [];

  /** The decision model (Jev) the host offers, or null. */
  decisions(): DecisionPort | null {
    return this.host.decisions?.() ?? null;
  }

  /** One request to the decision model, logged with the side jobs; no model or any failure means no answers. */
  ask<Q extends Record<string, Question>>(purpose: string, state: string | Record<string, unknown>, questions: Q, timeoutMs = 4000): Promise<Answers<Q>> {
    const port = this.decisions();
    return askSafely(port, { purpose, state, questions }, { timeoutMs, log: (ms, error) => this.gateway.log(`jev:${purpose}`, port?.label, ms, error ? 'failed' : 'ok', error) });
  }

  /** What the decision model makes of the player's move; null when there is no model or it did not answer. */
  private async jevMove(world: Readonly<World>, message: string, before: string): Promise<MovePlan | null> {
    if (!this.decisions()) return null;
    const a = await this.ask('move', moveState({ world, playerName: this.playerName(), message, before }), moveQuestions());
    const read = readMove(a);
    return read ? planMove(read, message) : null;
  }

  /**
   * Let the decision model wake switched-on optional modules (bladder, spicy...) that the story touches in words their
   * keywords miss. One request for all of them; the answers are kept for this exact text.
   */
  private async wakeModules(text: string): Promise<void> {
    const world = this.timeline?.world;
    if (!world || !text.trim() || !this.decisions() || this.tracker.hasHints(text)) return;
    const mods = this.tracker.askable(world);
    if (mods.length === 0) return;
    const a = await this.ask('trackers', text.slice(-3000), moduleQuestions(Object.fromEntries(mods.map((m) => [m.id, m.ask!]))), 3000);
    const hints: Record<string, number> = {};
    for (const m of mods) {
      const p = a[m.id]?.p;
      if (typeof p === 'number') hints[m.id] = p;
    }
    this.tracker.setHints(text, hints);
  }

  /** The latest player message and reply, for the relevance gate of optional modules. */
  latestText(): string {
    return this.host
      .getChat()
      .slice(-2)
      .map((m) => m.text)
      .join('\n');
  }

  /** The active lorebook entries for the narrator (empty when off). */
  lorePromptText(): string {
    const world = this.timeline?.world;
    const s = this.settings.value;
    return world && s.enabled && s.lore.enabled && s.lore.inject ? this.lore.promptText(world, this.latestText()) : '';
  }

  /** Put the state in words, the active lore and the speaker format into the prompt (or clear them). */
  updatePrompt(): void {
    const s = this.settings.value;
    const text = this.promptText();
    this.host.setExtensionPrompt(STATE_PROMPT_KEY, text, { position: 'in-chat', depth: s.tracker.depth, role: 'system' });
    this.host.setExtensionPrompt(LORE_PROMPT_KEY, this.lorePromptText(), { position: 'in-prompt', role: 'system' });
    const format = this.timeline && s.enabled && s.chatView.enabled && s.chatView.tags ? SPEAKER_FORMAT_PROMPT : '';
    this.host.setExtensionPrompt(FORMAT_PROMPT_KEY, format, { position: 'in-chat', depth: 0, role: 'system' });
    const outcome = this.timeline && s.enabled && (s.mechanics.decider || s.travel.engine) ? this.outcomeText : '';
    this.host.setExtensionPrompt(OUTCOME_PROMPT_KEY, outcome, { position: 'in-chat', depth: 0, role: 'system' });
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.enqueue(() => this.saveCurrent());
    }, this.saveDelay);
  }

  private async saveCurrent(): Promise<void> {
    const { timeline, timelineChat } = this;
    if (!timeline || !timelineChat) return;
    // Header writes go to whatever chat is open, so after a switch only the bulk (keyed by chat id) is saved.
    const stillOpen = this.host.getChatId() === timelineChat;
    this.saving.value = true;
    try {
      await this.store.save(timelineChat, timeline, { header: stillOpen, sync: this.sync });
    } catch (error) {
      console.error(LOG, 'Failed to save world', error);
      this.warning.value = 'Saving failed; see the console.';
    } finally {
      this.saving.value = false;
    }
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(job, job);
    return this.queue;
  }
}

