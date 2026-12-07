// Pixi compiles its shaders' glue code with new Function() unless this module is loaded; the app's content security
// policy (no 'unsafe-eval', as on Android's web view) forbids that, so load the eval-free version first.
import 'pixi.js/unsafe-eval';
import { bakedPainting } from './artbake';
import type { MeshSimple } from 'pixi.js';
import { Application, BufferImageSource, Container, Graphics, Rectangle, RenderTexture, Sprite, Texture, UPDATE_PRIORITY } from 'pixi.js';
import { BUILDING_SCALE, BUILDING_SCALE_CROWDED, paintBuilding } from './paint/building';
import type { GroundTile } from './terrain';
import { planGround } from './terrain';
import type { Reach } from './lightfield';
import { LightField } from './lightfield';
import { lightMesh } from './lightmesh';
import { NEUTRAL, PostFilter } from './post';
import type { PostState } from './post';
import { WeatherFx } from './weatherfx';
import type { WeatherNow } from './weatherfx';
import type { RGB } from './sky';
import { hexRgb } from './sky';
import type { Frame } from './atlas';
import { Atlas } from './atlas';
import type { PlacedProp } from './grid';
import { inside, isInner, levelOf, roomAt, surfaceAt, tileOf } from './grid';
import { supportAt } from './physics';
import { floorShape, paintFloorItem } from './paint/items';
import { CHIBI, colorFromWords, garmentLook } from './chibi/spec';
import type { Vec2 } from './iso';
import { LEVEL_M, LEVEL_PX, PX_PER_M, TILE_H, TILE_W, toScreen, toWorld } from './iso';
import type { LightDef, Pack, PlaceDef } from './pack';
import { FRAME, frameIndex, paintShadow } from './chibi/paint';
import { ChibiSheet } from './chibi/sheet';
import { PROPS, WALL_PROPS, doorway, paintFire, paintLightBlob, paintMarker } from './paint/props';
import { paintWindowGlow } from './paint/building';
import type { Edges } from './paint/tiles';
import { EDGE_FLOORS, FLOORS, SIDES, WALLS, paintBlock, paintStairs, paintWall } from './paint/tiles';
import { S, hashString } from './paint/util';
import type { Actor, MoveInput, PlaceSession, Target, VehicleBody } from './session';
import { paintVehicle } from './vehicles';
import { paintCritter } from './critters';
import type { Critter } from './critters';
import { sizeZoom } from './session';

/** Full: everything; balanced: no tilt-shift, lower resolution; light: no finishing pass, fewer particles, 30 fps. */
export type Quality = 'full' | 'balanced' | 'light';

export interface FrameStats {
  /** Frames drawn in the last second. */
  fps: number;
  /** Average CPU time per frame (update and draw calls), in ms, over the last second. */
  workMs: number;
  /** Worst frame time in the last second, in ms. */
  worstMs: number;
  sprites: number;
  atlasPages: number;
}

const FIRE_FRAMES = 6;
const WALL_KEY = -1_000_000;
/** Walls between rooms are painted lower than the back walls, so they hide less of the room behind. */
const INNER_WALL_M = 2.6;
/** Tint of a room seen before but not in view now (remembered, dim). */
const DIM = 0x4a5064;
/** Standing props that look different open (others keep one painting). */
const OPEN_ART = new Set(['trapdoor', 'chest']);
/** Props painted in three variants by spot, so a wood or a row of barrels does not repeat. */
const VARIED = new Set(['tree-birch', 'tree-willow', 'tree-dead', 'grass-tuft', 'fern', 'log', 'mushrooms', 'barrel', 'crate', 'tree-oak', 'tree-pine', 'tree-palm', 'bush', 'reeds', 'rock', 'flowers', 'woodpile', 'haystack', 'cart', 'stone-small', 'fence-x', 'fence-y', 'veg', 'wall-x', 'wall-y', 'hedge-x', 'hedge-y', 'sheep', 'boat', 'standing-stone', 'chickens', 'laundry-x', 'lilies', 'tree-apple', 'ducks', 'horse', 'beehive']);

interface Light {
  /** The room it is in (-1 for none): a light in a room out of view is not drawn. */
  room: number;
  /** What gives it (the prop id: candle, hearth, lantern...), for burning down and going out. */
  kind: string;
  def: LightDef;
  at: Vec2;
  /** Where it burns on the ground (tiles) and the flame's height: for the light field. */
  pos: { x: number; y: number; z: number };
  rgb: RGB;
  reach: Reach | null;
  /** Off while its room is out of view. */
  on: boolean;
  glow: Sprite | null;
  phase: number;
}

interface ActorView {
  actor: Actor;
  root: Container;
  body: Sprite;
  shadow: Sprite;
  phase: number;
  sheet: ChibiSheet;
  /** The spec last painted (by reference, so the check each frame is cheap). */
  painted: Actor['spec'];
}

interface PropView {
  prop: PlacedProp;
  sprite: Sprite;
  /** Painted flat on a back wall. */
  flat: boolean;
  light: Light | null;
  keys: { closed: string; open: string };
  open: boolean;
  slide: { from: Vec2; to: Vec2; t: number } | null;
  /** A door between rooms: its wall piece (a plain wall while the door is a secret, a doorway once found). */
  wall: { sprite: Sprite; plain: string; doorway: string } | null;
  /** The rooms it shows in (its own, and for something on a wall between rooms the one on the other side too). */
  rooms: number[];
}

/** Anything drawn that belongs to rooms, for the dark of rooms out of view. */
interface Fogged {
  sprite: Sprite;
  rooms: number[];
}

interface Fader {
  sprite: Sprite;
  key: number;
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** The top bound is known (a building strip's first painted row), not the sprite's box. */
  fixedTop?: boolean;
}

function key(r: number, c: number, bias: number, depth: number): number {
  return (r + c) * 1000 + bias + Math.round((depth - (r + c)) * 100);
}

function frameSprite(f: Frame): Sprite {
  const k = f.scale ?? S;
  const s = new Sprite(f.texture);
  s.anchor.set((f.ox * k) / f.texture.width, (f.oy * k) / f.texture.height);
  s.scale.set(1 / k);
  return s;
}

function noise(t: number, phase: number): number {
  return (Math.sin(t * 7.1 + phase) + Math.sin(t * 12.3 + phase * 2.1) * 0.6 + Math.sin(t * 2.7 + phase * 0.7) * 0.4) / 2;
}

function multiplyHex(a: string, b: string): number {
  const x = hexNum(a);
  const y = hexNum(b);
  const ch = (s: number) => Math.round((((x >> s) & 255) * ((y >> s) & 255)) / 255) << s;
  return ch(16) | ch(8) | ch(0);
}

function hexNum(hex: string): number {
  return parseInt(hex.slice(1), 16);
}

/**
 * The PixiJS view of one place. Everything is painted once into a texture atlas, then drawn as sprites:
 * flat floors in one layer, and walls, raised floors, props and people in one depth-sorted layer. A light
 * map (ambient darkness plus each lamp, candle and the hearth) is multiplied over the scene.
 */
/** The land's paintings, kept from one outdoor view to the next. */
let landAtlas: { atlas: Atlas; baked: string } | null = null;

export class IsoRenderer {
  readonly app = new Application();
  readonly world = new Container();
  private readonly ground = new Container();
  private readonly sorted = new Container();
  private readonly glows = new Container();
  private readonly lightLayer = new Container();
  private lightTexture: RenderTexture | null = null;
  private lightSprite: Sprite | null = null;
  /** The ambient darkness under the lights: tinted by the sky and the hour (living light). */
  private ambientG: Graphics | null = null;
  /** The ambient light now (null: the place's own vibe). */
  private ambientNow: number | null = null;
  /** A light the player carries (torch, lantern), following them. */
  private carried: Light | null = null;
  private carriedKey = '';
  /** Lanterns other people carry (the night watch, folk out after dark), by actor id. */
  private readonly held = new Map<string, Light>();
  private field: LightField | null = null;
  private fieldBuf: Uint8Array | null = null;
  private fieldTex: Texture | null = null;
  private fieldMesh: MeshSimple | null = null;
  private fieldProps = -1;
  private frameN = 0;
  private weather: WeatherFx | null = null;
  private weatherNow: Omit<WeatherNow, 'ambient'> = { rain: 0, snow: 0, wind: 0, fog: 0, thunder: false, outdoors: false };
  private post: PostFilter | null = null;
  private postState: PostState = NEUTRAL;
  /** Trees, bushes and reeds that sway in the wind. */
  private readonly swayers: { sprite: Sprite; phase: number; k: number }[] = [];
  /** Outdoors: the ground's pieces (sloped tops and the faces of banks and crags). */
  private groundPlan: GroundTile[] | null = null;
  /** Lit windows of buildings (shown at night) and chimneys that smoke. */
  private windowGlows: Sprite[] = [];
  private chimneys: { x: number; y: number; t: number; rate: number }[] = [];
  private smoke: { s: Sprite; life: number; max: number; vx: number; vy: number }[] = [];
  private nightNow = -1;
  private readonly smokeLayer = new Container();
  /** Lightning struck (thunder follows after this many seconds). */
  onBolt: ((distanceS: number) => void) | null = null;
  /** Direct sun now: where it stands and its share of the daylight (0 under clouds or at night). */
  private sunNow: { az: number; alt: number; share: number } | null = null;
  private atlas = new Atlas();
  /** Outdoors the paintings are kept between views (walking on reuses them), so this one is not destroyed. */
  private sharedAtlas = false;
  private bldKeys: string[] = [];
  private readonly actors: ActorView[] = [];
  private actorsVersion = -1;
  private vehicleViews: { v: VehicleBody; sprite: Sprite; key: string }[] = [];
  private vehiclesVersion = -1;
  private readonly vehicleTextures = new Map<string, Frame>();
  private critterViews = new Map<string, { c: Critter; sprite: Sprite; key: string }>();
  private crittersVersion = -1;
  private readonly critterTextures = new Map<string, Frame>();
  private hadStreaks = false;
  private readonly decalLayer = new Graphics();
  private decalsVersion = -1;
  private readonly streakLayer = new Graphics();
  private readonly props: PropView[] = [];
  private itemViews: { id: string; sprite: Sprite }[] = [];
  private readonly itemTextures = new Map<string, Frame>();
  private itemsVersion = -1;
  private propsVersion = -1;
  private readonly lights: Light[] = [];
  private readonly faders: Fader[] = [];
  private readonly fogged: Fogged[] = [];
  private roomsVersion = -1;
  private fire: { sprite: Sprite; frames: Frame[] } | null = null;
  private embers: { s: Sprite; life: number; vx: number; vy: number }[] = [];
  private emberOrigin: Vec2 | null = null;
  private marker: Sprite | null = null;
  private bounds = { x: 0, y: 0, w: 1, h: 1 };
  private cam = { x: 0, y: 0 };
  /** Big places (the land outdoors): the view last culled, so sprites off screen are not drawn. */
  private culledAt: { x: number; y: number; z: number; w: number; h: number } | null = null;
  /** Zoom from the player's body size, multiplied with the player's own zoom. */
  private sizeK = 1;

  /** World pixels to screen pixels right now. */
  get scale(): number {
    return this.zoom * this.sizeK;
  }
  private time = 0;
  private quality: Quality = 'full';
  private lightsDirty = true;
  private statsAcc = { frames: 0, work: 0, worst: 0, since: 0 };
  private frameStart = 0;
  /** How long the last load took, in ms: making the canvas, painting, building the scene (for tests and reports). */
  loadMs = { init: 0, paint: 0, build: 0 };
  readonly stats: FrameStats = { fps: 0, workMs: 0, worstMs: 0, sprites: 0, atlasPages: 0 };
  zoom = 1;
  /** Called once a second with fresh stats (for the fps meter and the automatic quality switch). */
  onStats: ((s: FrameStats) => void) | null = null;
  /** A picture of the map as it is now (JPEG data URL), for a "this felt off" report; null when it cannot be taken. */
  async snapshot(): Promise<string | null> {
    try {
      return await this.app.renderer.extract.base64({ target: this.app.stage, format: 'jpg', quality: 0.7 });
    } catch {
      return null;
    }
  }

  /** Real art for props by prop id (next steps, phase D); set before init. */
  baked: Map<string, HTMLImageElement> | null = null;
  /** Called every frame after the place moved on (the fight plays its next action here). */
  onTick: ((dt: number) => void) | null = null;

  constructor(
    readonly session: PlaceSession,
    readonly pack: Pack,
    private readonly input: () => MoveInput,
  ) {}

  get place(): PlaceDef {
    return this.session.place;
  }

  async init(host: HTMLElement, quality: Quality): Promise<void> {
    const t0 = performance.now();
    this.quality = quality;
    await this.app.init({
      resizeTo: host,
      resolution: this.resolutionFor(quality),
      autoDensity: true,
      antialias: false,
      // The light map darkens everything inside the place; darken the backdrop the same way so no seam shows.
      background: multiplyHex(this.place.vibe.background, this.place.vibe.ambient),
      preference: 'webgl',
      powerPreference: 'high-performance',
      hello: false,
    });
    this.app.canvas.classList.add('iee-game__canvas');
    host.appendChild(this.app.canvas);
    const t1 = performance.now();
    this.paint();
    const t2 = performance.now();
    this.build();
    this.loadMs = { init: Math.round(t1 - t0), paint: Math.round(t2 - t1), build: Math.round(performance.now() - t2) };
    this.app.stage.addChild(this.world);
    // Backdrop under the place in the plain background color: the light map darkens it to the clear color.
    const b = this.bounds;
    const backdrop = new Graphics().rect(b.x, b.y, b.w, b.h).fill(hexNum(this.place.vibe.background));
    this.world.addChild(backdrop, this.ground, this.sorted, this.smokeLayer);
    if (this.lightSprite) this.world.addChild(this.lightSprite);
    this.world.addChild(this.glows);
    this.zoom = this.defaultZoom();
    const p = this.session.player;
    const s = toScreen(p.x, p.y, p.z);
    this.cam = { x: s.x, y: s.y - 30 * (p.heightM / 1.7) };
    this.sizeK = sizeZoom(p.heightM);
    this.weather = new WeatherFx(this.app.renderer);
    this.weather.onBolt = (d) => this.onBolt?.(d);
    this.app.stage.addChild(this.weather.layer);
    try {
      this.post = new PostFilter();
    } catch (err) {
      console.warn('[Immersive Engine] no finishing pass on this device', err);
      this.post = null;
    }
    this.applyQuality();
    this.app.ticker.add(() => (this.frameStart = performance.now()), null, UPDATE_PRIORITY.INTERACTION);
    this.app.ticker.add((t) => this.tick(t.deltaMS / 1000), null, UPDATE_PRIORITY.HIGH);
    this.app.ticker.add(() => this.measure(), null, UPDATE_PRIORITY.UTILITY);
  }

  private resolutionFor(q: Quality): number {
    const dpr = globalThis.devicePixelRatio || 1;
    return q === 'full' ? Math.min(dpr, 2) : q === 'balanced' ? Math.min(dpr, 1.5) : 1;
  }

  defaultZoom(): number {
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    return Math.max(0.55, Math.min(1.6, Math.min(w / 520, h / 640)));
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.applyQuality();
  }

  getQuality(): Quality {
    return this.quality;
  }

  private applyQuality(): void {
    const light = this.quality === 'light';
    this.app.ticker.maxFPS = light ? 30 : 60;
    const r = this.resolutionFor(this.quality);
    if (this.app.renderer.resolution !== r) this.app.renderer.resize(this.app.screen.width, this.app.screen.height, r);
    this.glows.visible = !light;
    if (light) for (const e of this.embers) e.s.visible = false;
    if (this.weather) this.weather.lighter = light;
    // The finishing pass: over the whole stage, on a fixed area so no bounds are measured each frame.
    if (light || !this.post) {
      this.app.stage.filters = [];
    } else {
      this.app.stage.filterArea = this.app.screen;
      this.app.stage.filters = [this.post];
    }
    this.lightsDirty = true;
  }

  /* ---------- painting ---------- */

  private floorKey(r: number, c: number): string | null {
    const g = this.session.grid;
    const id = g.floor[r * g.cols + c];
    if (!id) return null;
    const def = this.pack.tiles[id]!;
    const level = g.level[r * g.cols + c]!;
    const stair = g.stair[r * g.cols + c];
    if (stair) return `stairs:${id}:${level}:${stair}`;
    const same = (rr: number, cc: number) => inside(g, rr, cc) && g.floor[rr * g.cols + cc] === id;
    const voidAt = (rr: number, cc: number) => !inside(g, rr, cc) || g.floor[rr * g.cols + cc] === null;
    // Only rugs and mats paint their borders; other floors run on, which keeps the atlas small outdoors.
    const art0 = def.art;
    const edged = 'paint' in art0 && EDGE_FLOORS.has(art0.paint);
    const edges: Edges = edged ? { n: !same(r - 1, c), s: !same(r + 1, c), w: !same(r, c - 1), e: !same(r, c + 1) } : { n: false, s: false, w: false, e: false };
    const mask = `${+edges.n}${+edges.s}${+edges.w}${+edges.e}`;
    const variant = hashString(`${r},${c}`) % 4;
    const eL = voidAt(r + 1, c);
    const eR = voidAt(r, c + 1);
    const k = `tile:${id}:${variant}:${mask}:${level}:${+eL}${+eR}`;
    if (!this.atlas.has(k)) {
      const art = def.art;
      const side = def.sideArt;
      const floor = 'paint' in art ? FLOORS[art.paint] : undefined;
      this.atlas.add(k, () =>
        paintBlock({
          floor: floor ?? FLOORS.planks!,
          floorParams: 'paint' in art ? art.params : {},
          side: side && 'paint' in side ? SIDES[side.paint] : undefined,
          sideParams: side && 'paint' in side ? side.params : {},
          level,
          edges,
          edgeLeft: eL,
          edgeRight: eR,
          seed: hashString(k),
        }),
      );
    }
    return k;
  }

  /** Outdoors with real ground: sloped tiles, faces where the ground drops, whole buildings. */
  private get terrainMode(): boolean {
    return this.place.slopes !== undefined;
  }

  private paint(): void {
    const g = this.session.grid;
    if (this.terrainMode) {
      // The land's paintings carry over from the last view (most of the ground and many houses are the same);
      // start afresh when they fill too many pages or the player's own art changed.
      const sig = [...(this.baked?.keys() ?? [])].sort().join(',');
      if (!landAtlas || landAtlas.atlas.pageCount > 5 || landAtlas.baked !== sig) {
        landAtlas?.atlas.destroy();
        landAtlas = { atlas: new Atlas(), baked: sig };
      }
      this.atlas.destroy();
      this.atlas = landAtlas.atlas;
      this.sharedAtlas = true;
    } else if (landAtlas) {
      // Indoors (or aboard, or on a table top) the land's paintings are let go, to keep memory low on a phone.
      landAtlas.atlas.destroy();
      landAtlas = null;
    }
    const a = this.atlas;
    if (this.terrainMode) {
      this.groundPlan = planGround(g, this.pack);
      for (const t of this.groundPlan) for (const p of t.pieces) a.add(p.key, p.paint);
      const k = this.place.buildings.length > 18 ? BUILDING_SCALE_CROWDED : BUILDING_SCALE;
      this.bldKeys = this.place.buildings.map((b) => `bld:${k}:${JSON.stringify({ ...b, at: 0, base: 0, low: 0 })}`);
      this.place.buildings.forEach((b, i) => a.add(this.bldKeys[i]!, () => paintBuilding(b, k)));
    }
    for (let r = 0; r < g.rows && !this.terrainMode; r++) {
      for (let c = 0; c < g.cols; c++) {
        const k = this.floorKey(r, c);
        if (k?.startsWith('stairs:')) {
          const id = g.floor[r * g.cols + c]!;
          const def = this.pack.tiles[id]!;
          const level = g.level[r * g.cols + c]!;
          const dir = g.stair[r * g.cols + c]!;
          a.add(k, () => paintStairs('paint' in def.art ? def.art.params : {}, level, dir, hashString(k)));
        }
      }
    }
    const walls = this.place.walls;
    walls.top.forEach((id, c) => this.addWall(id, 'top', c));
    walls.left.forEach((id, r) => this.addWall(id, 'left', r));
    for (const w of walls.inner) {
      this.addWall(w.id, w.side, w.side === 'top' ? w.at[1] : w.at[0], true);
      this.addWall(w.id, w.side, 0, true, true);
    }
    for (const pr of g.props) {
      const def = pr.def;
      const art = def.art;
      if (!('paint' in art)) continue;
      const p = this.place.props[pr.index]!;
      const params = { ...art.params, ...p.params };
      const inner = isInner(g, pr);
      const k = this.propKey(p.id, params, p.at, inner);
      const opens = def.verbs.includes('open');
      if (def.onWall && WALL_PROPS[art.paint]) {
        const painter = WALL_PROPS[art.paint]!;
        const h = inner ? INNER_WALL_M : 3.4;
        a.add(k, () => paintWall(null, {}, h, p.wall ?? 'top', hashString(k), painter, params));
        // Things that open (doors) get their open painting too.
        if (opens) {
          const ko = this.propKey(p.id, { ...params, open: true }, p.at, inner);
          a.add(ko, () => paintWall(null, {}, h, p.wall ?? 'top', hashString(k), painter, { ...params, open: true }));
        }
      } else if (PROPS[art.paint]) {
        const painter = PROPS[art.paint]!;
        // Real art from the player's image model stands in for the drawing, at its size and on its spot.
        const img = this.baked?.get(p.id);
        a.add(k, () => (img ? bakedPainting(painter(params, hashString(k)), img) : painter(params, hashString(k))));
        if (opens && OPEN_ART.has(art.paint)) a.add(this.propKey(p.id, { ...params, open: true }, p.at), () => painter({ ...params, open: true }, hashString(k)));
      }
    }
    a.add('shadow', paintShadow);
    a.add('blob', paintLightBlob);
    a.add('winglow', paintWindowGlow);
    a.add('marker', paintMarker);
    for (let f = 0; f < FIRE_FRAMES; f++) a.add(`fire:${f}`, () => paintFire(f, FIRE_FRAMES));
    a.build();
    this.stats.atlasPages = a.pageCount;
  }

  /** Where a prop's sprite goes and its sort key, from where the prop is now (pushed furniture moves). */
  private propPlacement(v: PropView): { pos: Vec2; lightAt: Vec2 | null } {
    const pr = v.prop;
    const def = pr.def;
    const s = v.sprite;
    const level = levelOf(this.session.grid, pr.r, pr.c);
    let pos: Vec2;
    let lightAt: Vec2 | null;
    if (v.flat) {
      pos = toScreen(pr.c, pr.r, 0);
      const inner = isInner(this.session.grid, pr);
      s.zIndex = inner ? key(pr.r, pr.c, 0, pr.r + pr.c + 0.5) + 5 : WALL_KEY + (pr.wall === 'left' ? pr.r : pr.c) * 10 + 5;
      const mid = pr.wall === 'left' ? { x: pr.c + 0.35, y: pr.r + 0.5 } : { x: pr.c + 0.5, y: pr.r + 0.35 };
      lightAt = toScreen(mid.x, mid.y, (def.light?.heightM ?? def.heightM) / LEVEL_M);
    } else {
      const x = pr.c + 0.5 + pr.offset[0];
      const y = pr.r + 0.5 + pr.offset[1];
      // On sloped ground a thing stands where the ground is under its middle.
      const g = this.session.grid;
      pos = toScreen(x, y, g.slope[pr.r * g.cols + pr.c] ? surfaceAt(g, x, y) : level);
      // Things along a tile's front edge sort in front of people standing on that tile.
      const side = pr.params.side ?? (def.art as { params?: Record<string, unknown> }).params?.side;
      const d = x + y + (side === '+y' || side === '+x' ? 0.45 : side === '-y' || side === '-x' ? -0.45 : 0);
      s.zIndex = key(pr.r, pr.c, 300, d);
      const anchor = this.atlas.get(v.keys.closed).anchors?.light;
      lightAt = anchor ? { x: pos.x + anchor.x, y: pos.y + anchor.y } : toScreen(x, y, level + (def.light?.heightM ?? def.heightM) / LEVEL_M);
    }
    s.position.set(pos.x, pos.y);
    return { pos, lightAt };
  }

  private setPropTexture(v: PropView): void {
    const k = v.open ? v.keys.open : v.keys.closed;
    if (this.atlas.has(k)) v.sprite.texture = this.atlas.get(k).texture;
  }

  /** Pushed furniture slides to its new tile; doors swing open or shut. */
  private syncProps(dt: number): void {
    if (this.propsVersion !== this.session.propsVersion) {
      this.propsVersion = this.session.propsVersion;
      for (const v of this.props) {
        if (v.open !== v.prop.open) {
          v.open = v.prop.open;
          this.setPropTexture(v);
        }
        if (v.sprite.visible === v.prop.hidden) {
          // A secret was found: it shows, and a hidden door's wall becomes a doorway.
          v.sprite.visible = !v.prop.hidden;
          if (v.wall) v.wall.sprite.texture = this.atlas.get(v.prop.hidden ? v.wall.plain : v.wall.doorway).texture;
          this.roomsVersion = -1;
        }
        const from = { x: v.sprite.x, y: v.sprite.y };
        const { pos, lightAt } = this.propPlacement(v);
        if (Math.hypot(pos.x - from.x, pos.y - from.y) > 0.5) {
          v.slide = { from, to: pos, t: 0 };
          v.sprite.position.set(from.x, from.y);
        }
        if (v.light && lightAt) this.moveLight(v.light, lightAt);
      }
    }
    for (const v of this.props) {
      if (!v.slide) continue;
      v.slide.t = Math.min(1, v.slide.t + dt / 0.45);
      const k = 1 - (1 - v.slide.t) ** 2;
      v.sprite.position.set(v.slide.from.x + (v.slide.to.x - v.slide.from.x) * k, v.slide.from.y + (v.slide.to.y - v.slide.from.y) * k);
      if (v.slide.t >= 1) v.slide = null;
    }
  }

  private moveLight(l: Light, at: Vec2, z = l.pos.z): void {
    l.at = at;
    const g = toWorld(at.x, at.y, z);
    l.pos = { x: g.x, y: g.y, z };
    l.reach = null;
    l.glow?.position.set(at.x, at.y);
    this.lightsDirty = true;
  }

  private propKey(id: string, params: Record<string, unknown>, at: [number, number], inner = false): string {
    // Barrels and crates vary a little per spot; everything else shares one painting per parameter set.
    const vary = VARIED.has(id) ? `:${(at[0] * 31 + at[1] * 17) % 3}` : '';
    return `prop:${id}:${JSON.stringify(params)}${vary}${inner ? ':inner' : ''}`;
  }

  private wallKey(id: string, side: 'top' | 'left', index: number, inner = false, door = false): string {
    return `${inner ? 'iwall' : 'wall'}:${id}:${side}:${door ? 'door' : index % 3}`;
  }

  private addWall(id: string, side: 'top' | 'left', index: number, inner = false, door = false): void {
    if (id === '-') return;
    const def = this.pack.tiles[id]!;
    const art = def.art;
    const painter = 'paint' in art ? WALLS[art.paint] : undefined;
    const k = this.wallKey(id, side, index, inner, door);
    // Walls between rooms have no windows (they look onto another room, not outside).
    const params = 'paint' in art ? { ...art.params, ...(inner ? { window: false } : {}) } : {};
    const h = inner ? Math.min(def.heightM ?? 3.4, INNER_WALL_M) : (def.heightM ?? 3.4);
    this.atlas.add(k, () => paintWall(painter ?? WALLS.wallTimber!, params, h, side, hashString(k), door ? doorway : undefined));
  }

  /** Rooms a tile and, for an edge, the tile on its other side belong to. */
  private roomsOf(r: number, c: number, side?: 'top' | 'left'): number[] {
    const g = this.session.grid;
    if (!inside(g, r, c)) return [];
    const out = [g.room[r * g.cols + c]!];
    if (side === 'top' && r > 0) out.push(g.room[(r - 1) * g.cols + c]!);
    if (side === 'left' && c > 0) out.push(g.room[r * g.cols + c - 1]!);
    return out;
  }

  /* ---------- building the scene ---------- */

  /** Outdoors: lay the ground (flat underneath everything, or sorted where it can hide what is behind it) and the buildings. */
  private buildGround(plan: GroundTile[]): void {
    const flat = plan.filter((t) => !t.sorted).sort((a, b) => a.r + a.c - (b.r + b.c) || a.c - b.c);
    for (const t of flat) {
      for (const p of t.pieces) {
        const s = frameSprite(this.atlas.get(p.key));
        s.position.set(p.x, p.y);
        this.ground.addChild(s);
      }
    }
    for (const t of plan) {
      if (!t.sorted) continue;
      t.pieces.forEach((p, k) => {
        const s = frameSprite(this.atlas.get(p.key));
        s.position.set(p.x, p.y);
        s.zIndex = key(t.r, t.c, k, t.r + t.c + 1);
        this.sorted.addChild(s);
      });
    }
    this.place.buildings.forEach((b, i) => this.addBuilding(b, this.atlas.get(this.bldKeys[i]!)));
    // A lit window behind another house does not shine through it (the glows draw over everything).
    const strips = this.faders.filter((f) => f.fixedTop).map((f) => {
      const b = f.sprite.getBounds();
      return { z: f.key, x0: b.x, x1: b.x + b.width, y0: f.bounds.y0, y1: b.y + b.height };
    });
    this.windowGlows = this.windowGlows.filter((g) => {
      const hidden = strips.some((st) => st.z > g.zIndex && g.x > st.x0 && g.x < st.x1 && g.y > st.y0 + 6 && g.y < st.y1);
      if (hidden) g.destroy();
      return !hidden;
    });
  }

  /**
   * A building is one painting cut into upright strips half a tile wide. Each strip sorts at the front-most
   * footprint tile under it, so people walking behind a house are hidden by it and those in front are not.
   */
  private addBuilding(b: PlaceDef['buildings'][number], f: Frame): void {
    const k = f.scale ?? S;
    const [r0, c0] = b.at;
    const [D, W] = b.size;
    const origin = toScreen(c0, r0, b.base);
    const tex = f.texture;
    const fw = tex.frame.width;
    const fh = tex.frame.height;
    const kmin = Math.floor(-f.ox / 32);
    const kmax = Math.ceil((fw / k - f.ox) / 32);
    const depthOf = (strip: number): number => {
      // Footprint tiles (i, j) with j - i in {strip, strip + 1} lie under the strip.
      const s0 = Math.max(-D, Math.min(W - 1, strip));
      let best = -Infinity;
      for (const d of [s0, s0 + 1]) {
        for (let i = 0; i < D; i++) {
          const j = i + d;
          if (j >= 0 && j < W) best = Math.max(best, r0 + i + c0 + j);
        }
      }
      if (best === -Infinity) best = r0 + c0 + (s0 < 0 ? D - 1 : W - 1);
      return best;
    };
    for (let strip = kmin; strip < kmax; strip++) {
      const sx0 = Math.max(0, Math.round((f.ox + strip * 32) * k));
      const sx1 = Math.min(fw, Math.round((f.ox + (strip + 1) * 32) * k));
      if (sx1 <= sx0) continue;
      const t = new Texture({ source: tex.source, frame: new Rectangle(tex.frame.x + sx0, tex.frame.y, sx1 - sx0, fh) });
      const s = new Sprite(t);
      s.anchor.set(0, (f.oy * k) / fh);
      s.scale.set(1 / k);
      s.position.set(origin.x + sx0 / k - f.ox, origin.y);
      s.zIndex = depthOf(strip) * 1000 + 900;
      this.sorted.addChild(s);
      // Bounds from where the paint really starts in the strip (worked out again after build for the rest).
      const top = f.columns?.tops[strip - f.columns.k0];
      this.faders.push({ sprite: s, key: s.zIndex, bounds: { x0: 0, y0: top === undefined ? 0 : origin.y + top, x1: 0, y1: 0 }, fixedTop: top !== undefined });
    }
    // Where the house stands on a slope its pad is higher than the ground in front: a stone foundation fills the
    // two visible sides down to the lowest ground there, so no gap opens under the walls.
    if (b.low < b.base) {
      const pt = (c: number, r: number, z: number) => {
        const v = toScreen(c, r, z);
        return [v.x, v.y];
      };
      const g = new Graphics();
      const sFace = [...pt(c0, r0 + D, b.base), ...pt(c0 + W, r0 + D, b.base), ...pt(c0 + W, r0 + D, b.low), ...pt(c0, r0 + D, b.low)];
      const eFace = [...pt(c0 + W, r0, b.base), ...pt(c0 + W, r0 + D, b.base), ...pt(c0 + W, r0 + D, b.low), ...pt(c0 + W, r0, b.low)];
      g.poly(sFace).fill(0x8a8378).stroke({ width: 1, color: 0x2a2420, alpha: 0.6 });
      g.poly(eFace).fill(0x625d55).stroke({ width: 1, color: 0x2a2420, alpha: 0.6 });
      // Courses of stone.
      for (let z = b.base - 1; z > b.low; z--) {
        g.moveTo(...(pt(c0, r0 + D, z) as [number, number])).lineTo(...(pt(c0 + W, r0 + D, z) as [number, number]));
        g.lineTo(...(pt(c0 + W, r0, z) as [number, number]));
      }
      g.stroke({ width: 1, color: 0x2a2420, alpha: 0.35 });
      g.zIndex = (r0 + D - 1 + c0 + W - 1) * 1000 + 899;
      this.sorted.addChild(g);
    }
    const an = f.anchors ?? {};
    if (an.smoke && b.use !== 'stable' && b.use !== 'warehouse') {
      this.chimneys.push({ x: origin.x + an.smoke.x, y: origin.y + an.smoke.y, t: Math.random() * 2, rate: b.use === 'smithy' || b.use === 'bakery' ? 0.35 : 0.8 + Math.random() * 0.6 });
    }
    // Windows lit from inside at night (not every one: some rooms are dark).
    let n = 0;
    for (const [name, at] of Object.entries(an)) {
      if (!name.startsWith('win')) continue;
      if (hashString(`${b.seed}:${n++}`) % 10 < 3) continue;
      const g = frameSprite(this.atlas.get('winglow'));
      g.position.set(origin.x + at.x, origin.y + at.y);
      g.alpha = 0;
      // Laid on its wall: the south face runs down to the right on screen, the east face up to the right.
      g.skew.set(0, name.endsWith('E') ? -0.4636 : 0.4636);
      g.zIndex = depthOf(Math.floor(at.x / 32)) * 1000 + 900;
      this.glows.addChild(g);
      this.windowGlows.push(g);
    }
    if (an.lamp) this.addLight({ radius: 4.5, color: '#ffb060', intensity: 0.9, flicker: 0, heightM: 2.2 }, { x: origin.x + an.lamp.x, y: origin.y + an.lamp.y }, -1, 'lantern', b.base + 2.2 / LEVEL_M);
  }

  private build(): void {
    const g = this.session.grid;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const grow = (s: Sprite) => {
      const b = s.getBounds();
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.width);
      maxY = Math.max(maxY, b.y + b.height);
    };
    if (this.groundPlan) this.buildGround(this.groundPlan);
    for (let r = 0; r < g.rows && !this.groundPlan; r++) {
      for (let c = 0; c < g.cols; c++) {
        const k = this.floorKey(r, c);
        if (!k) continue;
        const s = frameSprite(this.atlas.get(k));
        const p = toScreen(c + 0.5, r + 0.5, 0);
        s.position.set(p.x, p.y);
        const level = g.level[r * g.cols + c]!;
        if (this.place.rooms.length) this.fogged.push({ sprite: s, rooms: [g.room[r * g.cols + c]!] });
        if (level > 0 || g.stair[r * g.cols + c]) {
          s.zIndex = key(r, c, 0, r + c + 1);
          this.sorted.addChild(s);
          // Tall ledges fade when they hide someone behind them; low steps do not.
          if (level >= 3) this.faders.push({ sprite: s, key: s.zIndex, bounds: { x0: 0, y0: 0, x1: 0, y1: 0 } });
        } else {
          this.ground.addChild(s);
        }
      }
    }
    const walls = this.place.walls;
    walls.top.forEach((id, c) => {
      if (id === '-') return;
      const s = frameSprite(this.atlas.get(`wall:${id}:top:${c % 3}`));
      const p = toScreen(c, 0, 0);
      s.position.set(p.x, p.y);
      s.zIndex = WALL_KEY + c * 10;
      this.sorted.addChild(s);
      if (this.place.rooms.length) this.fogged.push({ sprite: s, rooms: this.roomsOf(0, c) });
    });
    walls.left.forEach((id, r) => {
      if (id === '-') return;
      const s = frameSprite(this.atlas.get(`wall:${id}:left:${r % 3}`));
      const p = toScreen(0, r, 0);
      s.position.set(p.x, p.y);
      s.zIndex = WALL_KEY + r * 10;
      this.sorted.addChild(s);
      if (this.place.rooms.length) this.fogged.push({ sprite: s, rooms: this.roomsOf(r, 0) });
    });
    // Walls between rooms. A door's piece of wall is drawn with the door (a doorway, or plain while secret).
    const doorEdges = new Map<string, PlacedProp>();
    for (const pr of g.props) if (pr.wall && isInner(g, pr) && pr.def.verbs.includes('open')) doorEdges.set(`${pr.wall}:${pr.r}:${pr.c}`, pr);
    const innerWalls = new Map<string, Sprite>();
    for (const w of walls.inner) {
      const [r, c] = w.at;
      const hasDoor = doorEdges.get(`${w.side}:${r}:${c}`);
      const k = this.wallKey(w.id, w.side, w.side === 'top' ? c : r, true);
      const s = frameSprite(this.atlas.get(hasDoor && !hasDoor.hidden ? this.wallKey(w.id, w.side, 0, true, true) : k));
      const p = toScreen(c, r, levelOf(g, r, c));
      s.position.set(p.x, p.y);
      s.zIndex = key(r, c, 0, r + c + 0.5);
      this.sorted.addChild(s);
      this.faders.push({ sprite: s, key: s.zIndex, bounds: { x0: 0, y0: 0, x1: 0, y1: 0 } });
      this.fogged.push({ sprite: s, rooms: this.roomsOf(r, c, w.side) });
      innerWalls.set(`${w.side}:${r}:${c}`, s);
      if (hasDoor) innerWalls.set(`door:${hasDoor.index}`, s);
    }
    for (const pr of g.props) {
      const def = pr.def;
      const art = def.art;
      if (!('paint' in art)) continue;
      const params = { ...art.params, ...pr.params };
      const at = this.place.props[pr.index]!.at;
      const inner = isInner(g, pr);
      const k = this.propKey(pr.id, params, at, inner);
      const flat = !!pr.wall && !!WALL_PROPS[art.paint];
      const f = this.atlas.get(k);
      const s = frameSprite(f);
      const ws = innerWalls.get(`door:${pr.index}`);
      const wallId = walls.inner.find((w) => w.side === pr.wall && w.at[0] === pr.r && w.at[1] === pr.c)?.id;
      const view: PropView = {
        prop: pr,
        sprite: s,
        flat,
        light: null,
        keys: { closed: k, open: this.propKey(pr.id, { ...params, open: true }, at, inner) },
        open: pr.open,
        slide: null,
        wall: ws && wallId && pr.wall ? { sprite: ws, plain: this.wallKey(wallId, pr.wall, pr.wall === 'top' ? pr.c : pr.r, true), doorway: this.wallKey(wallId, pr.wall, 0, true, true) } : null,
        // A door shows from both rooms; a lamp or a picture hangs on one face, its own room's.
        rooms: this.roomsOf(pr.r, pr.c, pr.wall && inner && ws ? pr.wall : undefined),
      };
      s.visible = !pr.hidden;
      if (inner) this.faders.push({ sprite: s, key: s.zIndex, bounds: { x0: 0, y0: 0, x1: 0, y1: 0 } });
      const { pos, lightAt } = this.propPlacement(view);
      if (!flat && art.paint === 'hearth' && f.anchors?.fire) {
        const frames = Array.from({ length: FIRE_FRAMES }, (_, i) => this.atlas.get(`fire:${i}`));
        const fs = frameSprite(frames[0]!);
        fs.position.set(pos.x + f.anchors.fire.x, pos.y + f.anchors.fire.y);
        fs.zIndex = s.zIndex + 1;
        this.sorted.addChild(fs);
        this.fire = { sprite: fs, frames };
        this.emberOrigin = { x: fs.x, y: fs.y - 10 };
      }
      if (pr.flip) s.scale.x *= -1;
      this.sorted.addChild(s);
      if (def.fade) this.faders.push({ sprite: s, key: s.zIndex, bounds: { x0: 0, y0: 0, x1: 0, y1: 0 } });
      if (/^(tree|bush|reeds)/.test(pr.id)) this.swayers.push({ sprite: s, phase: (pr.r * 7 + pr.c * 13) % 10, k: /^tree/.test(pr.id) ? 0.6 : 1.4 });
      if (def.light && lightAt) view.light = this.addLight(def.light, lightAt, view.rooms[0] ?? -1, `${pr.id} ${'paint' in def.art ? def.art.paint : ''}`);
      if (view.open) this.setPropTexture(view);
      this.props.push(view);
    }
    this.propsVersion = this.session.propsVersion;
    for (const actor of this.session.everyone) this.addActorView(actor);
    this.actorsVersion = this.session.actorsVersion;
    this.sorted.addChild(this.decalLayer, this.streakLayer);
    this.decalLayer.zIndex = -1;
    this.streakLayer.zIndex = 1e12;
    this.marker = frameSprite(this.atlas.get('marker'));
    this.marker.visible = false;
    this.sorted.addChild(this.marker);
    this.sorted.sortableChildren = true;
    for (const s of [...this.ground.children, ...this.sorted.children]) if (s instanceof Sprite) grow(s);
    const pad = 40;
    this.bounds = { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    for (const f of this.faders) {
      const b = f.sprite.getBounds();
      f.bounds = { x0: b.x, y0: f.fixedTop ? f.bounds.y0 : b.y, x1: b.x + b.width, y1: b.y + b.height };
    }
    this.buildLightMap();
    this.stats.sprites = this.ground.children.length + this.sorted.children.length + this.glows.children.length;
  }

  private addActorView(actor: Actor): void {
    const root = new Container();
    const shadow = frameSprite(this.atlas.get('shadow'));
    const sheet = new ChibiSheet(actor.spec);
    const body = frameSprite({ texture: sheet.frames[0]!, ox: FRAME.ox, oy: FRAME.oy });
    root.addChild(shadow, body);
    root.scale.set(actor.heightM / 1.7);
    this.sorted.addChild(root);
    this.actors.push({ actor, root, body, shadow, phase: Math.random() * 6, sheet, painted: actor.spec });
  }

  /** People who came or went (a fight, passengers): views follow the session's list. */
  private syncActorList(): void {
    if (this.actorsVersion === this.session.actorsVersion) return;
    this.actorsVersion = this.session.actorsVersion;
    const live = new Set(this.session.everyone);
    for (let i = this.actors.length - 1; i >= 0; i--) {
      const v = this.actors[i]!;
      if (live.has(v.actor)) continue;
      v.root.destroy({ children: true });
      v.sheet.destroy();
      this.actors.splice(i, 1);
    }
    const shown = new Set(this.actors.map((v) => v.actor));
    for (const a of this.session.everyone) if (!shown.has(a)) this.addActorView(a);
  }

  /** Mounts, carts and boats: one placeholder painting per type and facing, moved every frame. */
  private vehicleFrame(v: VehicleBody): { frame: Frame; key: string } {
    const alongX = Math.abs(v.dir.x) >= Math.abs(v.dir.y);
    const sign = (alongX ? v.dir.x : v.dir.y) >= 0 ? 1 : -1;
    const k = `${v.type}:${alongX ? 'x' : 'y'}:${sign}`;
    let f = this.vehicleTextures.get(k);
    if (!f) {
      const painted = paintVehicle(v.def, alongX, sign);
      f = { texture: Texture.from(painted.canvas), ox: painted.ox, oy: painted.oy };
      this.vehicleTextures.set(k, f);
    }
    return { frame: f, key: k };
  }

  private syncVehicles(): void {
    if (this.vehiclesVersion !== this.session.vehiclesVersion) {
      this.vehiclesVersion = this.session.vehiclesVersion;
      for (const vv of this.vehicleViews) vv.sprite.destroy();
      this.vehicleViews = this.session.vehicles.map((v) => {
        const { frame, key: k } = this.vehicleFrame(v);
        const sprite = frameSprite(frame);
        this.sorted.addChild(sprite);
        return { v, sprite, key: k };
      });
    }
    const p = this.session.player;
    for (const vv of this.vehicleViews) {
      const v = vv.v;
      const { frame, key: k } = this.vehicleFrame(v);
      if (k !== vv.key) {
        vv.sprite.texture = frame.texture;
        vv.sprite.anchor.set((frame.ox * S) / frame.texture.width, (frame.oy * S) / frame.texture.height);
        vv.key = k;
      }
      const bob = v.moving ? Math.abs(Math.sin(v.stride * 3)) * 1.5 : 0;
      const pos = toScreen(v.x, v.y, v.z);
      vv.sprite.position.set(pos.x, pos.y - bob);
      const [r, c] = tileOf(v.x, v.y);
      vv.sprite.zIndex = key(r, c, 300, v.x + v.y);
      if (this.session.riding === v) {
        const pv = this.actors.find((a) => a.actor === p);
        // The rider sits on top; a cart pusher walks behind it.
        if (pv) vv.sprite.zIndex = v.def.pushed ? pv.root.zIndex + 1 : pv.root.zIndex - 1;
      }
      vv.sprite.visible = this.shows(v.x, v.y);
    }
  }

  /** A town's animals: one small placeholder painting per kind, color, facing and pose. */
  private critterFrame(c: Critter): { frame: Frame; key: string } {
    const alongX = Math.abs(c.dir.x) >= Math.abs(c.dir.y);
    const sign = (alongX ? c.dir.x : c.dir.y) >= 0 ? 1 : -1;
    const k = `${c.kind}:${c.color}:${alongX ? 'x' : 'y'}:${sign}:${c.rest && !c.moving ? 1 : 0}`;
    let f = this.critterTextures.get(k);
    if (!f) {
      const painted = paintCritter(c.kind, c.color, alongX, sign, c.rest && !c.moving);
      f = { texture: Texture.from(painted.canvas), ox: painted.ox, oy: painted.oy };
      this.critterTextures.set(k, f);
    }
    return { frame: f, key: k };
  }

  private syncCritters(): void {
    if (this.crittersVersion !== this.session.crittersVersion) {
      this.crittersVersion = this.session.crittersVersion;
      const want = new Set(this.session.critters.map((c) => c.id));
      for (const [id, v] of this.critterViews) {
        if (want.has(id)) continue;
        v.sprite.destroy();
        this.critterViews.delete(id);
      }
      for (const c of this.session.critters) {
        const have = this.critterViews.get(c.id);
        if (have) {
          have.c = c;
          continue;
        }
        const { frame, key: k } = this.critterFrame(c);
        const sprite = frameSprite(frame);
        this.sorted.addChild(sprite);
        this.critterViews.set(c.id, { c, sprite, key: k });
      }
    }
    for (const v of this.critterViews.values()) {
      const c = v.c;
      const visible = this.shows(c.x, c.y);
      v.sprite.visible = visible;
      if (!visible) continue;
      const { frame, key: k } = this.critterFrame(c);
      if (k !== v.key) {
        v.sprite.texture = frame.texture;
        v.sprite.anchor.set((frame.ox * S) / frame.texture.width, (frame.oy * S) / frame.texture.height);
        v.key = k;
      }
      const hop = c.moving ? Math.abs(Math.sin(c.stride * (c.kind === 'hen' ? 14 : 8))) * 1.2 : 0;
      const pos = toScreen(c.x, c.y, c.z);
      v.sprite.position.set(pos.x, pos.y - hop);
      const [r, cc] = tileOf(c.x, c.y);
      v.sprite.zIndex = key(r, cc, 300, c.x + c.y);
    }
  }

  /** Blood on the floor: placeholder ellipses until the pack has decal art. */
  private syncDecals(): void {
    if (this.decalsVersion === this.session.decalsVersion) return;
    this.decalsVersion = this.session.decalsVersion;
    const g = this.decalLayer;
    g.clear();
    for (const d of this.session.decals) {
      const z = surfaceAt(this.session.grid, d.x, d.y);
      const p = toScreen(d.x, d.y, z);
      const w = TILE_W * 0.32 * d.size;
      if (d.kind === 'debris') {
        // Splinters and shards: placeholder slivers until the pack has broken-prop art.
        for (let i = 0; i < 6; i++) {
          const a = i * 2.4 + d.x * 3;
          const sx = p.x + Math.cos(a) * w * 0.7;
          const sy = p.y + Math.sin(a) * w * 0.35;
          g.rect(sx - w * 0.18, sy - w * 0.05, w * 0.36, w * 0.1).fill({ color: i % 2 ? 0x6a4a2a : 0x8a6a40, alpha: 0.9 });
        }
        continue;
      }
      g.ellipse(p.x, p.y, w, w * 0.5).fill({ color: 0x6a0c0c, alpha: 0.72 });
      g.ellipse(p.x + w * 0.35, p.y + w * 0.1, w * 0.35, w * 0.18).fill({ color: 0x7a1010, alpha: 0.6 });
    }
  }

  /** Shots in flight: a fading line (placeholder for arrow and bolt sprites). */
  private drawStreaks(): void {
    const g = this.streakLayer;
    g.clear();
    for (const st of this.session.streaks) {
      const a = toScreen(st.from.x, st.from.y, st.from.z);
      const b = toScreen(st.to.x, st.to.y, st.to.z);
      const k = 1 - st.life / st.max;
      const lift = st.lift ?? 30;
      const hx = a.x + (b.x - a.x) * Math.min(1, k * 2);
      const hy = a.y + (b.y - a.y) * Math.min(1, k * 2) - lift;
      g.moveTo(a.x, a.y - lift)
        .lineTo(hx, hy)
        .stroke({ color: st.color ?? 0xfff2c0, width: 2, alpha: Math.max(0, st.life / st.max) * 0.8 });
    }
  }

  private addLight(def: LightDef, at: Vec2, room = -1, kind = '', z?: number): Light {
    let glow: Sprite | null = null;
    if (def.intensity > 0.5) {
      const blob = this.atlas.get('blob');
      glow = frameSprite(blob);
      glow.anchor.set(0.5);
      glow.tint = hexNum(def.color);
      glow.blendMode = 'add';
      const gs = (Math.min(def.radius, 3) * 9) / 64 / S;
      glow.scale.set(gs);
      glow.position.set(at.x, at.y);
      glow.alpha = 0.35 * def.intensity;
      this.glows.addChild(glow);
    }
    // The flame's height in levels: from the screen point back to the ground under it.
    const zl = z ?? def.heightM / LEVEL_M;
    const g = toWorld(at.x, at.y, zl);
    const light: Light = { room, kind, def, at, pos: { x: g.x, y: g.y, z: zl }, rgb: hexRgb(def.color), reach: null, on: true, glow, phase: Math.random() * 10 };
    this.lights.push(light);
    this.lightsDirty = true;
    return light;
  }

  /**
   * The light map: the ambient color under everything, then the light field laid over the map as a mesh that
   * follows the ground (raised floors, roofs, the faces of steps and walls), drawn into a half-size texture that
   * is multiplied over the scene.
   */
  private buildLightMap(): void {
    const b = this.bounds;
    const ambient = new Graphics().rect(b.x, b.y, b.w, b.h).fill(0xffffff);
    ambient.tint = this.ambientNow ?? hexNum(this.place.vibe.ambient);
    this.ambientG = ambient;
    this.lightLayer.addChildAt(ambient, 0);
    const g = this.session.grid;
    const walls = this.place.walls;
    this.field = new LightField(g, { top: walls.top.map((id) => id !== '-'), left: walls.left.map((id) => id !== '-') });
    this.fieldBuf = new Uint8Array(this.field.w * this.field.h * 4);
    const source = new BufferImageSource({ resource: this.fieldBuf, width: this.field.w, height: this.field.h, scaleMode: 'linear' });
    this.fieldTex = new Texture({ source });
    this.fieldMesh = lightMesh(g, this.place, this.fieldTex);
    this.lightLayer.addChild(this.fieldMesh);
    this.lightTexture = RenderTexture.create({ width: b.w, height: b.h, resolution: 0.5 });
    this.lightSprite = new Sprite(this.lightTexture);
    this.lightSprite.position.set(b.x, b.y);
    this.lightSprite.blendMode = 'multiply';
    this.lightLayer.position.set(-b.x, -b.y);
  }

  private renderLights(): void {
    if (!this.lightTexture || !this.field || !this.fieldBuf || !this.fieldTex) return;
    // Flicker redraws the field every frame (every other frame when balanced), but only while a flame burns in view.
    this.frameN++;
    const flames = this.lights.some((l) => l.on && l.def.flicker > 0.05 && this.levelOf(l.kind) > 0.01);
    const animate = flames && (this.quality === 'full' || (this.quality === 'balanced' && this.frameN % 2 === 0));
    if (this.fieldProps !== this.session.propsVersion) {
      // A door opened or furniture moved: light finds new ways.
      this.fieldProps = this.session.propsVersion;
      this.field.refresh();
      for (const l of this.lights) l.reach = null;
      this.lightsDirty = true;
    }
    if (!animate && !this.lightsDirty) return;
    const lit = [];
    for (const l of this.lights) {
      const n = animate ? noise(this.time, l.phase) * l.def.flicker : 0;
      const lvl = this.levelOf(l.kind);
      if (l.glow) l.glow.alpha = 0.35 * l.def.intensity * lvl * (1 + n * 0.5);
      if (!l.on || lvl <= 0.01) continue;
      l.reach ??= this.field.reach({ x: l.pos.x, y: l.pos.y, hM: Math.max(0.1, l.pos.z * LEVEL_M - this.groundM(l.pos.x, l.pos.y)), radius: l.def.radius * (1 + n * 0.06) });
      lit.push({ reach: l.reach, color: l.rgb, level: Math.min(2, l.def.intensity * lvl * (1 + n * 0.22)) });
    }
    const amb = this.ambientNow ?? hexNum(this.place.vibe.ambient);
    const ambRgb: RGB = [(amb >> 16) & 255, (amb >> 8) & 255, amb & 255];
    let sun: RGB | null = null;
    if (this.sunNow && this.sunNow.share > 0.01) {
      this.field.sun(this.sunNow.az, this.sunNow.alt);
      const k = this.sunNow.share;
      sun = [ambRgb[0] * k, ambRgb[1] * k, ambRgb[2] * k];
      const keep = 1 - k;
      ambRgb[0] *= keep;
      ambRgb[1] *= keep;
      ambRgb[2] *= keep;
    }
    this.field.compose(this.fieldBuf, ambRgb, sun, lit);
    this.fieldTex.source.update();
    this.app.renderer.render({ container: this.lightLayer, target: this.lightTexture, clear: true });
    this.lightsDirty = false;
  }

  private updateWeather(dt: number, w: number, h: number): void {
    const now = this.weatherNow;
    if (this.weather) this.weather.update(dt, w, h, { ...now, ambient: this.ambient });
    // Trees and reeds bend with the wind (not in the lighter mode).
    if (this.quality !== 'light' && now.outdoors && now.wind > 0.05) {
      for (const t of this.swayers) {
        if (!t.sprite.visible) continue;
        t.sprite.skew.x = (Math.sin(this.time * (1.1 + now.wind) + t.phase) * 0.6 + Math.sin(this.time * 2.9 + t.phase * 3) * 0.25) * 0.05 * now.wind * t.k;
      }
    }
    if (this.post && this.quality !== 'light') {
      const p = this.postState;
      this.post.set({ ...p, tilt: this.quality === 'full' && !this.calm ? p.tilt : 0, flash: Math.max(p.flash, this.weather?.flash ?? 0) }, this.time);
    }
  }

  /** Ground height in meters under a ground point. */
  private groundM(x: number, y: number): number {
    const g = this.session.grid;
    const r = Math.max(0, Math.min(g.rows - 1, Math.floor(y)));
    const c = Math.max(0, Math.min(g.cols - 1, Math.floor(x)));
    return g.level[r * g.cols + c]! * LEVEL_M;
  }

  /* ---------- every frame ---------- */

  private tick(dt: number): void {
    this.time += dt;
    if (this.zoomEase) {
      const e = this.zoomEase;
      e.t = Math.min(e.dur, e.t + dt);
      const k = e.t / e.dur;
      // Ease out: quick at first, settling softly.
      this.zoom = e.from + (e.to - e.from) * (1 - Math.pow(1 - k, 3));
      if (e.t >= e.dur) this.zoomEase = null;
    }
    // A hit freezes the world for a few frames.
    const frozen = this.freezeT > 0;
    if (frozen) this.freezeT -= dt;
    if (!frozen) this.session.update(dt, this.input());
    this.onTick?.(frozen ? 0 : dt);
    const jolt = this.updateJuice(dt);
    const p = this.session.player;
    this.syncProps(dt);
    this.syncItems();
    this.syncFog();
    this.syncActorList();
    this.syncVehicles();
    this.syncCritters();
    this.syncDecals();
    for (const v of this.actors) this.syncActor(v, dt);
    if (this.session.streaks.length || this.streakLayer.children.length || this.hadStreaks) {
      this.drawStreaks();
      this.hadStreaks = this.session.streaks.length > 0;
    }
    // Camera: follow the player softly; aim a little above the feet.
    const ps = toScreen(p.x, p.y, p.z);
    const k = 1 - Math.exp(-dt * 7);
    const lift = 30 * (p.heightM / 1.7);
    this.cam.x += (ps.x - this.cam.x) * k;
    this.cam.y += (ps.y - lift - this.cam.y) * k;
    // The camera comes closer for a small body and backs off for a big one (eased, so a change of size reads).
    this.sizeK += (sizeZoom(p.heightM) - this.sizeK) * (1 - Math.exp(-dt * 3));
    const w = this.app.screen.width;
    const h = this.app.screen.height;
    const z = this.scale;
    this.world.scale.set(z);
    // Aboard a moving ship the deck rides the swell.
    const swell = this.session.drift ? Math.sin(this.time * 1.3) * 3 * Math.min(1, Math.hypot(this.session.drift.dx, this.session.drift.dy)) : 0;
    this.world.position.set(Math.round(w / 2 - this.cam.x * z + jolt.x), Math.round(h * 0.52 - this.cam.y * z + swell + jolt.y));
    this.updateFade(ps);
    this.cull(w, h, z);
    this.updateMarker();
    if (this.fire) {
      const f = Math.floor(this.time * 12) % FIRE_FRAMES;
      this.fire.sprite.texture = this.fire.frames[f]!.texture;
      // A fire left without logs dies down to embers.
      const lvl = this.lightLevels.fire;
      this.fire.sprite.alpha = lvl <= 0.02 ? 0 : 0.35 + 0.65 * lvl;
      this.fire.sprite.scale.set((0.55 + 0.45 * lvl) / S);
    }
    if (this.quality === 'full') this.updateEmbers(dt);
    if (this.windowGlows.length || this.chimneys.length) this.updateTown(dt);
    this.updateWeather(dt, w, h);
    if (this.carried) {
      const at = toScreen(p.x, p.y, p.z + (this.carried.def.heightM * (p.heightM / 1.7)) / LEVEL_M);
      const z = p.z + (this.carried.def.heightM * (p.heightM / 1.7)) / LEVEL_M;
      // Worked out again every quarter meter walked (the light field is in half meters).
      if (Math.hypot(p.x - this.carried.pos.x, p.y - this.carried.pos.y) > 0.25) this.moveLight(this.carried, at, z);
    }
    for (const [id, l] of this.held) {
      const a = this.session.actors.find((x) => x.id === id);
      if (!a) continue;
      const z = a.z + (l.def.heightM * (a.heightM / 1.7)) / LEVEL_M;
      if (Math.hypot(a.x - l.pos.x, a.y - l.pos.y) > 0.3) this.moveLight(l, toScreen(a.x, a.y, z), z);
    }
    this.renderLights();
  }

  /**
   * Lights carried by others (a lantern at night): one per actor id, following them. Ids not listed go out.
   * The screen keeps the list short (the nearest few), since every step they take relights the field.
   */
  setHeldLights(list: { id: string; def: LightDef }[]): void {
    const want = new Set(list.map((x) => x.id));
    for (const [id, l] of this.held) {
      if (want.has(id)) continue;
      l.glow?.destroy();
      const i = this.lights.indexOf(l);
      if (i >= 0) this.lights.splice(i, 1);
      this.held.delete(id);
      this.lightsDirty = true;
    }
    for (const { id, def } of list) {
      if (this.held.has(id)) continue;
      const a = this.session.actors.find((x) => x.id === id);
      if (!a) continue;
      const z = a.z + (def.heightM * (a.heightM / 1.7)) / LEVEL_M;
      this.held.set(id, this.addLight(def, toScreen(a.x, a.y, z), -1, 'held', z));
    }
  }

  get heldLights(): number {
    return this.held.size;
  }

  /** Outdoors thousands of tiles and trees: only those on screen are drawn. Interiors are small and skip it. */
  private cull(w: number, h: number, z: number): void {
    const g = this.session.grid;
    if (g.rows * g.cols < 2000) return;
    const x0 = -this.world.x / z;
    const y0 = -this.world.y / z;
    const last = this.culledAt;
    if (last && Math.abs(last.x - x0) < 24 && Math.abs(last.y - y0) < 24 && last.z === z && last.w === w && last.h === h) return;
    this.culledAt = { x: x0, y: y0, z, w, h };
    const m = 160;
    const vx0 = x0 - m;
    const vy0 = y0 - m;
    const vx1 = x0 + w / z + m;
    const vy1 = y0 + h / z + m;
    for (const layer of [this.ground, this.sorted]) {
      for (const c of layer.children) {
        if (!(c instanceof Sprite)) continue;
        const sw = Math.abs(c.width);
        const sh = Math.abs(c.height);
        const sx = c.x - c.anchor.x * sw;
        const sy = c.y - c.anchor.y * sh;
        c.renderable = sx < vx1 && sx + sw > vx0 && sy < vy1 && sy + sh > vy0;
      }
    }
  }

  /** How a room shows: in view, remembered (dim), or never seen (not drawn). */
  private roomState(rooms: number[]): 0 | 1 | 2 {
    const s = this.session;
    let best: 0 | 1 | 2 = 0;
    for (const r of rooms) {
      if (r < 0 || s.visible.has(r)) return 2;
      if (s.seen.has(r)) best = 1;
    }
    return best;
  }

  private shows(x: number, y: number): boolean {
    if (!this.place.rooms.length) return true;
    const r = roomAt(this.session.grid, x, y);
    return r < 0 || this.session.visible.has(r);
  }

  /** Rooms out of view go dark: remembered ones dim, unseen ones are not drawn at all. */
  private syncFog(): void {
    if (!this.place.rooms.length || this.roomsVersion === this.session.roomsVersion) return;
    this.roomsVersion = this.session.roomsVersion;
    const apply = (sp: Sprite, st: 0 | 1 | 2, hidden = false) => {
      sp.visible = st > 0 && !hidden;
      sp.tint = st === 2 ? 0xffffff : DIM;
    };
    for (const f of this.fogged) apply(f.sprite, this.roomState(f.rooms));
    for (const v of this.props) {
      const st = this.roomState(v.rooms);
      apply(v.sprite, st, v.prop.hidden);
    }
    for (const l of this.lights) {
      const on = l.room < 0 || this.session.visible.has(l.room);
      l.on = on;
      if (l.glow) l.glow.visible = on;
    }
    if (this.fire) this.fire.sprite.visible = this.props.find((v) => v.prop.def.art && 'paint' in v.prop.def.art && v.prop.def.art.paint === 'hearth')?.sprite.visible ?? true;
    for (const it of this.itemViews) {
      const item = this.session.items.find((i) => i.id === it.id);
      it.sprite.visible = !item || this.shows(item.x, item.y);
    }
    this.lightsDirty = true;
  }

  private syncActor(v: ActorView, _dt: number): void {
    const a = v.actor;
    if (v.painted !== a.spec) {
      v.painted = a.spec;
      v.sheet.paint(a.spec);
      v.root.scale.set(a.heightM / 1.7);
    }
    // One walk frame per fifth of a stride, scaled to leg length.
    const step = a.moving ? 1 + (Math.floor(a.stride / (0.2 * (a.heightM / 1.7))) % 4) : 0;
    v.body.texture = v.sheet.frames[frameIndex(a.pose, step, a.back)]!;
    const flip = a.flip ? -1 : 1;
    const breathe = a.moving ? 1 : 1 + Math.sin(this.time * 2.2 + v.phase) * 0.012;
    const sq = this.squashes.get(a);
    // Landing: squashed flat, then stretched back up.
    const k = sq ? Math.sin((1 - sq / 0.22) * Math.PI) * 0.22 : 0;
    v.body.scale.set((flip * (1 + k * 0.6)) / S, (breathe * (1 - k)) / S);
    const s = toScreen(a.x, a.y, a.z);
    const me = a === this.session.player;
    // Cold makes the body shiver; a bad leg makes the walk dip on one side.
    const shiver = me && this.cues.shiver > 0 && !this.calm ? Math.sin(this.time * 55) * 0.8 * this.cues.shiver : 0;
    const limp = me && this.cues.limp && a.moving ? Math.max(0, Math.sin(a.stride * Math.PI * 1.25)) * 2.5 : 0;
    v.root.position.set(s.x + shiver, s.y + limp);
    // Shadow stays on what is under the feet (the floor, or a table top).
    const ground = a === this.session.player ? supportAt(this.session.grid, a, a.x, a.y, a.z + 0.2).h : surfaceAt(this.session.grid, a.x, a.y);
    v.shadow.position.set(0, ((a.z - ground) * LEVEL_PX) / v.root.scale.y);
    v.shadow.visible = a.pose !== 'lie' || !!a.seat || a.z - ground < 0.1;
    const [r, c] = tileOf(a.x, a.y);
    // Under a table: drawn beneath it, so the table hides them.
    v.root.zIndex = key(r, c, this.session.underProp(a) ? 299 : 300, a.x + a.y) + 1;
    v.body.alpha = a.hidden ? 0.82 : 1;
    v.body.tint = a.flash > 0 ? 0xff7a6a : 0xffffff;
    // People in a room out of view are not seen.
    v.root.visible = a === this.session.player || this.shows(a.x, a.y);
  }

  /** Items lying on the floor, redrawn when the list changes. */
  private syncItems(): void {
    if (this.itemsVersion === this.session.itemsVersion) return;
    this.itemsVersion = this.session.itemsVersion;
    for (const v of this.itemViews) v.sprite.destroy();
    this.itemViews = [];
    for (const it of this.session.items) {
      const shape = floorShape(it.template, it.kind, CHIBI.held);
      const color = it.kind === 'garment' ? garmentLook(it.template, it.name, []).color : colorFromWords(it.name, '#8a6a48');
      const k = `${shape}:${color}`;
      let tex = this.itemTextures.get(k);
      if (!tex) {
        const painted = paintFloorItem(shape, color);
        tex = { texture: Texture.from(painted.canvas), ox: painted.ox, oy: painted.oy };
        this.itemTextures.set(k, tex);
      }
      const sprite = frameSprite(tex);
      const z = surfaceAt(this.session.grid, it.x, it.y);
      const pos = toScreen(it.x, it.y, z);
      sprite.position.set(pos.x, pos.y);
      const [r, c] = tileOf(it.x, it.y);
      sprite.zIndex = key(r, c, 200, it.x + it.y);
      this.sorted.addChild(sprite);
      sprite.visible = this.shows(it.x, it.y);
      this.itemViews.push({ id: it.id, sprite });
    }
  }

  /**
   * What is under a tap, for the verb ring: a person (or yourself), an item on the floor, a prop, or the
   * floor. People and things are tested front to back, the way they are drawn.
   */
  hitTest(px: number, py: number): Target | null {
    const ground = this.pick(px, py);
    const inBox = (sp: Sprite, shrink: number) => {
      const b = sp.getBounds();
      const dx = b.width * shrink;
      return px >= b.x + dx && px <= b.x + b.width - dx && py >= b.y + b.height * 0.1 && py <= b.y + b.height;
    };
    // A prop is hit only where it is painted, not in the empty corners of its picture.
    const solid = (sp: Sprite) => {
      const l = sp.toLocal({ x: px, y: py });
      const t = sp.texture;
      return this.atlas.opaque(t, l.x + sp.anchor.x * t.frame.width, l.y + sp.anchor.y * t.frame.height);
    };
    const people = [...this.actors].sort((a, b) => b.root.zIndex - a.root.zIndex);
    // Someone passing in front (a townsman, a dog at your heels) does not steal a tap square on yourself.
    const me = people.find((v) => v.actor === this.session.player);
    if (me?.root.visible && inBox(me.body, 0.4)) return { kind: 'self' };
    for (const v of people) {
      if (!v.root.visible || !inBox(v.body, 0.3)) continue;
      return v.actor === this.session.player ? { kind: 'self' } : { kind: 'actor', id: v.actor.id };
    }
    const rides = [...this.vehicleViews].sort((a, b) => b.sprite.zIndex - a.sprite.zIndex);
    for (const vv of rides) {
      if (vv.v === this.session.riding || !vv.sprite.visible) continue;
      if (inBox(vv.sprite, 0.15)) return { kind: 'vehicle', id: vv.v.id };
    }
    if (ground) {
      let best: { id: string; d: number } | null = null;
      for (const it of this.session.items) {
        const d = Math.hypot(it.x - ground.x, it.y - ground.y);
        if (d < 0.4 && this.shows(it.x, it.y) && (!best || d < best.d)) best = { id: it.id, d };
      }
      if (best) return { kind: 'item', id: best.id };
    }
    const props = [...this.props].sort((a, b) => b.sprite.zIndex - a.sprite.zIndex);
    for (const v of props) {
      const pr = v.prop;
      if (!v.sprite.visible || pr.hidden) continue;
      if (v.flat) {
        if (solid(v.sprite) && pr.def.verbs.length) return { kind: 'prop', index: pr.index };
        continue;
      }
      const onTile = ground && Math.floor(ground.x) === pr.c && Math.floor(ground.y) === pr.r;
      if (onTile || solid(v.sprite)) return { kind: 'prop', index: pr.index };
    }
    return ground ? { kind: 'floor', x: ground.x, y: ground.y } : null;
  }

  private updateFade(ps: Vec2): void {
    const pk = this.actors[0]?.root.zIndex ?? 0;
    const h = this.session.player.heightM * PX_PER_M;
    const x0 = ps.x - 14;
    const x1 = ps.x + 14;
    const y0 = ps.y - h;
    const y1 = ps.y;
    const instant = this.quality === 'light';
    for (const f of this.faders) {
      const hides = f.key > pk && f.bounds.x0 < x1 && f.bounds.x1 > x0 && f.bounds.y0 < y1 && f.bounds.y1 > y0;
      const target = hides ? 0.35 : 1;
      f.sprite.alpha = instant ? target : f.sprite.alpha + (target - f.sprite.alpha) * 0.15;
    }
  }

  private updateMarker(): void {
    const m = this.marker;
    const t = this.session.target;
    if (!m) return;
    m.visible = !!t;
    if (!t) return;
    const z = surfaceAt(this.session.grid, t.x, t.y);
    const s = toScreen(t.x, t.y, z);
    m.position.set(s.x, s.y);
    const [r, c] = tileOf(t.x, t.y);
    m.zIndex = key(r, c, 100, t.x + t.y);
    const pulse = 0.85 + Math.sin(this.time * 6) * 0.15;
    m.scale.set(pulse / S);
    m.alpha = 0.9;
  }

  /** Windows lit as night falls, and smoke from the chimneys drifting with the wind. */
  private updateTown(dt: number): void {
    const amb = this.ambientNow ?? hexNum(this.place.vibe.ambient);
    const lum = (((amb >> 16) & 255) * 0.3 + ((amb >> 8) & 255) * 0.55 + (amb & 255) * 0.15) / 255;
    const night = Math.max(0, Math.min(1, (0.62 - lum) * 2.6));
    if (Math.abs(night - this.nightNow) > 0.01) {
      this.nightNow = night;
      for (const g of this.windowGlows) g.alpha = night * 0.85;
    }
    if (this.quality === 'light') return;
    const wind = this.weatherNow.wind;
    const max = this.quality === 'full' ? 140 : 70;
    const blob = this.atlas.get('blob');
    const view = this.culledAt;
    for (const c of this.chimneys) {
      c.t -= dt;
      if (c.t > 0) continue;
      c.t = c.rate * (0.7 + Math.random() * 0.6);
      if (this.smoke.length >= max) continue;
      if (view && (c.x < view.x - 200 || c.y < view.y - 300 || c.x > view.x + view.w / view.z + 200 || c.y > view.y + view.h / view.z + 200)) continue;
      const s = frameSprite(blob);
      s.anchor.set(0.5);
      s.tint = 0xb8b4ae;
      s.alpha = 0;
      s.position.set(c.x + (Math.random() - 0.5) * 3, c.y);
      this.smokeLayer.addChild(s);
      this.smoke.push({ s, life: 0, max: 3.5 + Math.random() * 2, vx: 3 + wind * 22 + (Math.random() - 0.5) * 3, vy: -14 - Math.random() * 6 });
    }
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const p = this.smoke[i]!;
      p.life += dt;
      const t = p.life / p.max;
      if (t >= 1) {
        p.s.destroy();
        this.smoke.splice(i, 1);
        continue;
      }
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      p.vy *= 1 - dt * 0.25;
      const size = (0.06 + t * 0.3) / S;
      p.s.scale.set(size * 1.3, size);
      p.s.alpha = Math.min(1, t * 6) * (1 - t) * 0.42;
    }
  }

  private updateEmbers(dt: number): void {
    const o = this.emberOrigin;
    if (!o) return;
    if (this.embers.length < 14 && Math.random() < dt * 8) {
      const s = frameSprite(this.atlas.get('blob'));
      s.anchor.set(0.5);
      s.tint = 0xffa040;
      s.blendMode = 'add';
      s.scale.set(0.035);
      this.glows.addChild(s);
      this.embers.push({ s, life: 0, vx: (Math.random() - 0.5) * 10, vy: -18 - Math.random() * 18 });
      s.position.set(o.x + (Math.random() - 0.5) * 14, o.y);
    }
    for (let i = this.embers.length - 1; i >= 0; i--) {
      const e = this.embers[i]!;
      e.life += dt;
      e.s.visible = true;
      e.s.x += (e.vx + Math.sin(this.time * 3 + i) * 6) * dt;
      e.s.y += e.vy * dt;
      e.s.alpha = Math.max(0, 1 - e.life / 1.6);
      if (e.life > 1.6) {
        e.s.destroy();
        this.embers.splice(i, 1);
      }
    }
  }

  private measure(): void {
    const now = performance.now();
    const work = now - this.frameStart;
    const a = this.statsAcc;
    a.frames++;
    a.work += work;
    a.worst = Math.max(a.worst, this.app.ticker.deltaMS);
    if (!a.since) a.since = now;
    if (now - a.since >= 1000) {
      this.stats.fps = Math.round((a.frames * 1000) / (now - a.since));
      this.stats.workMs = Math.round((a.work / a.frames) * 100) / 100;
      this.stats.worstMs = Math.round(a.worst);
      a.frames = 0;
      a.work = 0;
      a.worst = 0;
      a.since = now;
      this.onStats?.(this.stats);
    }
  }

  /* ---------- input helpers ---------- */

  /** Screen (CSS pixels in the canvas) to world pixels. */
  screenToWorld(px: number, py: number): Vec2 {
    return { x: (px - this.world.x) / this.scale, y: (py - this.world.y) / this.scale };
  }

  /** World pixels to screen (CSS pixels in the canvas). */
  worldToScreen(wx: number, wy: number): Vec2 {
    return { x: wx * this.scale + this.world.x, y: wy * this.scale + this.world.y };
  }

  /**
   * The ground point under a tap, taking relief into account: the front-most tile whose top surface
   * covers the tap wins, and the point is exact (not the tile center).
   */
  pick(px: number, py: number): Vec2 | null {
    const w = this.screenToWorld(px, py);
    const g = this.session.grid;
    const order: [number, number][] = [];
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++) if (g.floor[r * g.cols + c]) order.push([r, c]);
    order.sort((a, b) => b[0] + b[1] - (a[0] + a[1]) || levelOf(g, b[0], b[1]) - levelOf(g, a[0], a[1]));
    for (const [r, c] of order) {
      let z = levelOf(g, r, c);
      let p = toWorld(w.x, w.y, z);
      if (g.stair[r * g.cols + c] || g.slope[r * g.cols + c]) {
        for (let i = 0; i < 3; i++) {
          z = surfaceAt(g, Math.min(c + 0.999, Math.max(c, p.x)), Math.min(r + 0.999, Math.max(r, p.y)));
          p = toWorld(w.x, w.y, z);
        }
      }
      const [pr, pc] = tileOf(p.x, p.y);
      if (pr === r && pc === c) return p;
    }
    return null;
  }

  /** Screen position (CSS pixels) of a tap target (a little above the ground for people and props). */
  screenOfTarget(t: Target): Vec2 {
    if (t.kind === 'self' || t.kind === 'actor') {
      // Where the body is drawn (a rider sits up on the saddle), so a tap there hits them.
      const who = t.kind === 'self' ? this.session.player : this.session.actors.find((a) => a.id === t.id);
      const view = who && this.actors.find((v) => v.actor === who);
      if (view?.root.visible) {
        const b = view.body.getBounds();
        return { x: b.x + b.width / 2, y: b.y + b.height * 0.6 };
      }
    }
    const p = t.kind === 'self' ? this.session.player : t.kind === 'floor' ? t : this.session.pointOf(t);
    if (!p) return { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
    const s = this.screenOf(p.x, p.y);
    return { x: s.x, y: s.y - (t.kind === 'item' || t.kind === 'floor' ? 0 : 30 * this.scale) };
  }

  /** Screen position (CSS pixels) of a ground point, for tests and tap helpers. */
  screenOf(x: number, y: number): Vec2 {
    const z = surfaceAt(this.session.grid, x, y);
    const s = toScreen(x, y, z);
    return this.worldToScreen(s.x, s.y);
  }

  setZoom(z: number): void {
    this.zoomEase = null;
    this.zoom = Math.max(0.45, Math.min(2.6, z));
  }

  /* ---------- game feel (next steps, the slice) ---------- */

  /** Less motion: no shake, no squash (the reduced-motion toggle, or the system's own setting). */
  calm = false;
  /** Burning down: candles and the hearth fire, 0 (out) .. 1 (fresh). */
  readonly lightLevels = { candle: 1, fire: 1 };
  /** Body cues on the player: shivering (0..1) and a limp. */
  cues = { shiver: 0, limp: false };
  private shakeT = 0;
  private shakeAmp = 0;
  private freezeT = 0;
  private readonly squashes = new Map<Actor, number>();
  private puffs: { s: Sprite; life: number; max: number; vx: number; vy: number; grow: number; alpha: number }[] = [];

  private levelOf(kind: string): number {
    if (/hearth|fire/.test(kind)) return this.lightLevels.fire;
    if (/candle/.test(kind)) return this.lightLevels.candle;
    return 1;
  }

  /**
   * Living light: the ambient light multiplied over the place (from the sky, the hour and, indoors, the openings).
   * Eased, so dusk falls instead of jumping.
   */
  setAmbient(color: number, instant = false): void {
    const from = this.ambientNow ?? hexNum(this.place.vibe.ambient);
    const k = instant ? 1 : 0.25;
    const ch = (sh: number) => {
      const a = (from >> sh) & 255;
      const b = (color >> sh) & 255;
      return Math.round(a + (b - a) * k) << sh;
    };
    const next = ch(16) | ch(8) | ch(0);
    if (next === this.ambientNow) return;
    this.ambientNow = next;
    if (this.ambientG) this.ambientG.tint = next;
    const bg = hexNum(this.place.vibe.background);
    const mul = (sh: number) => Math.round((((bg >> sh) & 255) * ((next >> sh) & 255)) / 255) << sh;
    this.app.renderer.background.color = mul(16) | mul(8) | mul(0);
    this.lightsDirty = true;
  }

  /** The ambient light now, as a number (for tests and reports). */
  get ambient(): number {
    return this.ambientNow ?? hexNum(this.place.vibe.ambient);
  }

  /** A light the player carries (null: none). It follows them around. */
  setCarriedLight(def: LightDef | null): void {
    const key = def ? `${def.color}:${def.radius}:${def.intensity}` : '';
    if (key === this.carriedKey) return;
    this.carriedKey = key;
    if (this.carried) {
      this.carried.glow?.destroy();
      const i = this.lights.indexOf(this.carried);
      if (i >= 0) this.lights.splice(i, 1);
      this.carried = null;
    }
    if (def) {
      const p = this.session.player;
      const z = p.z + def.heightM / LEVEL_M;
      this.carried = this.addLight(def, toScreen(p.x, p.y, z), -1, 'carried', z);
    }
    this.lightsDirty = true;
  }

  /** The weather to show over the map (outdoors only). */
  setWeather(now: Omit<WeatherNow, 'ambient'>): void {
    this.weatherNow = now;
  }

  /** The finishing pass's look (grading, vignette, body states); the flash and tilt come from here. */
  setPost(p: PostState): void {
    this.postState = p;
  }

  get postNow(): PostState {
    return this.postState;
  }

  /** The sun outdoors (null indoors): its share of the daylight casts shadows from houses, rocks and trees. */
  setSun(sun: { az: number; alt: number; share: number } | null): void {
    const a = this.sunNow;
    if (!sun && !a) return;
    if (a && sun && Math.abs(a.az - sun.az) < 0.5 && Math.abs(a.alt - sun.alt) < 0.5 && Math.abs(a.share - sun.share) < 0.01) return;
    this.sunNow = sun;
    this.lightsDirty = true;
  }

  get carriedLight(): boolean {
    return !!this.carried;
  }

  /** Change how far the candles and the fire have burned down. */
  setLightLevels(candle: number, fire: number): void {
    const c = Math.max(0, Math.min(1, candle));
    const f = Math.max(0, Math.min(1, fire));
    if (Math.abs(c - this.lightLevels.candle) < 0.01 && Math.abs(f - this.lightLevels.fire) < 0.01) return;
    this.lightLevels.candle = c;
    this.lightLevels.fire = f;
    this.lightsDirty = true;
  }

  /** A hit lands: the world stops for a moment and the camera shakes. */
  hit(strength = 1): void {
    this.freezeT = Math.max(this.freezeT, 0.06 + 0.04 * strength);
    if (this.calm) return;
    this.shakeAmp = Math.max(this.shakeAmp, 4 + 4 * strength);
    this.shakeT = Math.max(this.shakeT, 0.25);
  }

  /** Squash and stretch on landing. */
  squash(a: Actor): void {
    if (!this.calm) this.squashes.set(a, 0.22);
  }

  /** A puff of dust (landing), breath fog (cold) or smoke at a point on the ground (meters, z in levels). */
  puff(x: number, y: number, z: number, kind: 'dust' | 'breath', n = 1): void {
    const at = toScreen(x, y, z);
    for (let i = 0; i < n; i++) {
      const s = frameSprite(this.atlas.get('blob'));
      s.anchor.set(0.5);
      s.tint = kind === 'dust' ? 0xb39a7a : 0xeef4ff;
      s.scale.set(kind === 'dust' ? 0.05 : 0.035);
      const lift = kind === 'breath' ? 52 * (this.session.player.heightM / 1.7) : 2;
      s.position.set(at.x + (Math.random() - 0.5) * 10, at.y - lift);
      const alpha = kind === 'dust' ? 0.55 : 0.4;
      s.alpha = alpha;
      this.glows.addChild(s);
      const dir = kind === 'dust' ? (i / Math.max(1, n)) * Math.PI * 2 : 0;
      this.puffs.push({
        s,
        life: 0,
        max: kind === 'dust' ? 0.5 : 1.1,
        vx: kind === 'dust' ? Math.cos(dir) * 26 : (this.session.player.flip ? -1 : 1) * 10,
        vy: kind === 'dust' ? Math.sin(dir) * 8 - 4 : -8,
        grow: kind === 'dust' ? 0.09 : 0.06,
        alpha,
      });
    }
  }

  private updateJuice(dt: number): { x: number; y: number } {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i]!;
      p.life += dt;
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      p.s.scale.set(p.s.scale.x + p.grow * dt);
      p.s.alpha = Math.max(0, p.alpha * (1 - p.life / p.max));
      if (p.life >= p.max) {
        p.s.destroy();
        this.puffs.splice(i, 1);
      }
    }
    for (const [a, t] of this.squashes) {
      const left = t - dt;
      if (left <= 0) this.squashes.delete(a);
      else this.squashes.set(a, left);
    }
    if (this.shakeT <= 0) return { x: 0, y: 0 };
    this.shakeT -= dt;
    const k = Math.max(0, this.shakeT / 0.25);
    return { x: (Math.random() - 0.5) * 2 * this.shakeAmp * k, y: (Math.random() - 0.5) * 2 * this.shakeAmp * k };
  }

  /** Ease the zoom from `from` to `to` over `seconds` (the opening shot: the camera eases in). */
  easeZoom(from: number, to: number, seconds: number): void {
    this.zoom = from;
    this.zoomEase = { from, to, t: 0, dur: Math.max(0.1, seconds) };
  }
  private zoomEase: { from: number; to: number; t: number; dur: number } | null = null;

  resize(): void {
    this.app.resize();
  }

  destroy(): void {
    this.app.ticker.stop();
    this.lightTexture?.destroy(true);
    this.fieldTex?.destroy(true);
    this.weather?.destroy();
    this.app.destroy({ removeView: true }, { children: true });
    for (const v of this.actors) v.sheet.destroy();
    for (const t of this.itemTextures.values()) t.texture.destroy(true);
    for (const t of this.vehicleTextures.values()) t.texture.destroy(true);
    for (const t of this.critterTextures.values()) t.texture.destroy(true);
    if (!this.sharedAtlas) this.atlas.destroy();
  }
}

export const ISO_TILE = { w: TILE_W, h: TILE_H };
