import { registerMiniGame } from './framework';
import { lockpicking } from './lockpicking';

export * from './framework';
export * from './lockpicking';

registerMiniGame(lockpicking);
