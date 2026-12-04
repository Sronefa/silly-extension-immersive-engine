// Placeholder art for the narrator card and the player persona (painted from assets/src/*.svg by
// scripts/render-art.mjs). Loaded as a lazy chunk, only when the engine installs or updates its content.
import narrator from '../../assets/narrator.png';
import player from '../../assets/player.png';
import type { ContentArt } from './install';

export const ART: ContentArt = { narrator, player };
