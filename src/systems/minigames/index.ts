import { registerMiniGame } from './framework';
import { lockpicking } from './lockpicking';
import { STEALTH_GAMES } from '../stealth/games';
import { CRAFT_GAMES } from '../crafting/games';
import { ENDURANCE_GAMES, MIND_GAMES } from '../endurance/games';

export * from './framework';
export * from './lockpicking';

registerMiniGame(lockpicking);
// W6: the attention, crafting and gathering, endurance and mind families.
for (const g of [...STEALTH_GAMES, ...CRAFT_GAMES, ...ENDURANCE_GAMES, ...MIND_GAMES]) registerMiniGame(g as Parameters<typeof registerMiniGame>[0]);
