import { describe, expect, it } from 'vitest';
import packJson from '../../packs/fantasy/iso/pack.json';
import tavernJson from '../../packs/fantasy/iso/places/tavern.json';
import { parsePack, parsePlace } from '../../src/game/pack';
import { PlaceSession } from '../../src/game/session';
import { nextHint } from '../../src/game/hints';
import type { HintId } from '../../src/game/hints';
import { readingSeconds } from '../../src/game/Captions';
import { captionLines, openingLine } from '../../src/ui/game';

const pack = parsePack(packJson);
const tavern = parsePlace(tavernJson, pack);

describe('first-time hints', () => {
  it('starts with walking, then the nearest new kind of thing, each once', () => {
    const s = new PlaceSession(tavern, pack);
    const shown = new Set<HintId>();
    expect(nextHint(s, shown)?.id).toBe('walk');
    shown.add('walk');
    // Beside the door at row 12, column 0.
    s.placePlayer(1.2, 12.5);
    const h = nextHint(s, shown);
    expect(h?.id).toBe('door');
    expect(h?.target).toMatchObject({ kind: 'prop' });
    shown.add('door');
    expect(nextHint(s, shown)?.id).not.toBe('door');
  });

  it('shows nothing when nothing new is near', () => {
    const s = new PlaceSession(tavern, pack);
    const all = new Set<HintId>(['walk', 'door', 'person', 'item']);
    expect(nextHint(s, all)).toBeNull();
  });
});

describe('captions', () => {
  it('turns a tagged reply into narration and spoken lines without tags or markup', () => {
    const lines = captionLines('The fire *crackles*.\n[Mira|warm] "Welcome in, traveller." She wipes a mug.');
    expect(lines).toEqual([
      { speaker: null, text: 'The fire crackles.' },
      { speaker: 'Mira', text: 'Welcome in, traveller.' },
      { speaker: null, text: 'She wipes a mug.' },
    ]);
  });

  it('takes the first sentence of the narration for the opening shot', () => {
    const line = openingLine('The fire has burned down to a red eye in the ash. Somewhere a shutter knocks. You wait.');
    expect(line).toEqual([{ speaker: null, text: 'The fire has burned down to a red eye in the ash.' }]);
  });

  it('leaves a caption up long enough to read', () => {
    expect(readingSeconds([{ speaker: null, text: 'Short.' }])).toBe(6);
    expect(readingSeconds([{ speaker: null, text: 'word '.repeat(80) }])).toBe(22);
    expect(readingSeconds([{ speaker: null, text: 'word '.repeat(400) }])).toBe(30);
  });
});
