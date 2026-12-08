/**
 * Isometric game module (track G), loaded on demand: PixiJS and the painted assets are only fetched
 * when the player opens the game view, so SillyTavern's startup stays light.
 */
export { gameBack, mountGame } from './GameScreen';
export type { GameHandle, GameOptions } from './GameScreen';
export { playerSpec } from './chibi/fromWorld';
export type { ChibiSpec } from './chibi/spec';
export type { GameBridge, GameShip, GameVehicle, ShipState } from './GameScreen';
export type { PlaceLayout } from './session';
export type { CaptionLine, GameCaption, GameStory } from './Captions';
