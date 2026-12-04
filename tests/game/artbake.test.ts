import { describe, expect, it } from 'vitest';
import { BAKE_LIST, bakePrompt, bakedKey, fitInto, solidBox } from '../../src/game/artbake';

describe('real art for the slice', () => {
  it('asks for one isometric object on a plain background, sized by how tall it is', () => {
    const chair = bakePrompt('chair', { name: 'chair', material: 'pine', heightM: 0.95 }, ['anime']);
    expect(chair.prompt).toContain('isometric game asset, a single chair made of pine');
    expect(chair.prompt).toContain('anime style');
    expect(chair.prompt).toContain('plain pure white background');
    expect(chair.negative).toContain('multiple objects');
    expect(chair).toMatchObject({ width: 640, height: 512 });
    const hearth = bakePrompt('hearth', { name: 'hearth', material: 'fieldstone', heightM: 2.2 }, []);
    expect(hearth.prompt).toContain('burning fire');
    expect(hearth).toMatchObject({ width: 512, height: 768 });
    expect(BAKE_LIST[0]).toBe('counter');
    expect(bakedKey('fantasy', 'chair')).toBe('game-art:fantasy:chair');
  });

  it('finds the solid pixels of an image', () => {
    const w = 4;
    const h = 3;
    const data = new Uint8ClampedArray(w * h * 4);
    data[(1 * w + 2) * 4 + 3] = 255;
    data[(2 * w + 1) * 4 + 3] = 255;
    expect(solidBox(data, w, h)).toEqual({ x: 1, y: 1, w: 2, h: 2 });
    expect(solidBox(new Uint8ClampedArray(w * h * 4), w, h)).toBeNull();
  });

  it('stands the image where the drawn thing stood, as tall, never much wider', () => {
    // A drawing 40 wide and 80 tall at (10, 20): a slim image is as tall, on its bottom centre.
    expect(fitInto({ x: 10, y: 20, w: 40, h: 80 }, { w: 10, h: 40 })).toEqual({ x: 20, y: 20, w: 20, h: 80 });
    // A square one would be 80 wide: held to 54, standing on the same bottom.
    expect(fitInto({ x: 10, y: 20, w: 40, h: 80 }, { w: 30, h: 30 })).toEqual({ x: 3, y: 46, w: 54, h: 54 });
    // A wide image is held to a third wider than the drawing, still on its bottom.
    const wide = fitInto({ x: 0, y: 0, w: 100, h: 50 }, { w: 400, h: 100 });
    expect(wide.w).toBeCloseTo(135);
    expect(wide.y + wide.h).toBeCloseTo(50);
    expect(wide.x + wide.w / 2).toBeCloseTo(50);
  });
});
