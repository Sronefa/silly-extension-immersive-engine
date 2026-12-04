import { describe, expect, it } from 'vitest';
import { lastTurn, reportName } from '../../src/ui/report';

const m = (name: string, isUser: boolean, text: string, isSystem = false) => ({ name, isUser, isSystem, text });

describe('this felt off', () => {
  it('keeps the last turn: the player’s last message and what came after it', () => {
    const chat = [m('Narrator', false, 'Old reply'), m('Aren', true, 'I sit down.'), m('Narrator', false, 'The chair creaks.'), m('', false, 'hidden', true)];
    expect(lastTurn(chat)).toEqual([
      { name: 'Aren', isUser: true, text: 'I sit down.' },
      { name: 'Narrator', isUser: false, text: 'The chair creaks.' },
    ]);
    // No player message yet: the last two.
    expect(lastTurn([m('Narrator', false, 'a'), m('Narrator', false, 'b'), m('Narrator', false, 'c')]).map((x) => x.text)).toEqual(['b', 'c']);
  });

  it('names the file by the time it was made', () => {
    expect(reportName(new Date('2026-12-04T19:05:07Z'))).toBe('immersive-report-2026-12-04-19-05-07.json');
  });
});
