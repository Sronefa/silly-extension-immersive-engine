import { describe, expect, it } from 'vitest';
import { BUZZ, GameAudio, ambienceFor, musicNotes } from '../../src/game/audio';
import { parseSettings } from '../../src/settings';

describe('sound and touch', () => {
  it('sounds like the place: an inn fills with voices and fire, outdoors the wind and rain', () => {
    const full = ambienceFor({ outside: false, tavern: true, patrons: 5, fire: 0.8, rain: 1, wind: 1 });
    const quiet = ambienceFor({ outside: false, tavern: true, patrons: 0, fire: 0, rain: 0, wind: 0 });
    expect(full.crowd).toBe(1);
    expect(quiet.crowd).toBeLessThan(0.2);
    expect(full.fire).toBe(0.8);
    expect(full.rain).toBeLessThan(1);
    const out = ambienceFor({ outside: true, tavern: false, patrons: 5, fire: 1, rain: 0.6, wind: 0 });
    expect(out).toEqual({ crowd: 0, fire: 0, wind: 0.25, rain: 0.6 });
    expect(ambienceFor({ outside: false, tavern: false, patrons: 5, fire: 1, rain: 0, wind: 0 }).crowd).toBe(0);
  });

  it('plays quiet pentatonic music, lower when sad', () => {
    expect(musicNotes('calm')).toHaveLength(6);
    expect(musicNotes('sad')[0]).toBeLessThan(musicNotes('calm')[0]!);
    expect(BUZZ.heart).toEqual([35, 110, 50]);
  });

  it('stays silent without a browser audio device, and sound defaults are on with voices off', () => {
    const a = new GameAudio();
    a.wake();
    a.play('door');
    a.setAmbience({ crowd: 1, fire: 1, wind: 0, rain: 0 });
    expect(a.running).toBe(false);
    expect(a.ambience.crowd).toBe(1);
    expect(a.recent).toEqual([]);
    a.destroy();
    const g = parseSettings({}).game;
    expect(g).toMatchObject({ sound: true, music: true, haptics: true, voices: false, volume: 0.6 });
  });
});
