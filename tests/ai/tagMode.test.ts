import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { extractJsonObject, parseLoose, parseTags, tagInstructions } from '../../src/ai/tagMode';

describe('tag mode', () => {
  it('finds JSON in fences, prose and nested braces', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('Sure! Here: {"a":{"b":"}"}} hope it helps')).toEqual({ a: { b: '}' } });
    expect(extractJsonObject('no json')).toBeUndefined();
  });

  it('parses tags with coercion and repeats', () => {
    expect(parseTags('<mood>tense</mood>\n<minutes>20</minutes><ok>true</ok><who>Ana</who><who>Bo</who><list>[1,2]</list>')).toEqual({
      mood: 'tense',
      minutes: 20,
      ok: true,
      who: ['Ana', 'Bo'],
      list: [1, 2],
    });
  });

  it('prefers JSON, falls back to tags', () => {
    expect(parseLoose('{"x":1} <x>2</x>')).toEqual({ x: 1 });
    expect(parseLoose('<x>2</x>')).toEqual({ x: 2 });
    expect(parseLoose('nothing')).toBeUndefined();
  });

  it('lists the expected tags from a schema', () => {
    const text = tagInstructions(z.object({ minutes: z.number().describe('time passed'), mood: z.string() }));
    expect(text).toContain('<minutes>(number, time passed)</minutes>');
    expect(text).toContain('<mood>(string)</mood>');
  });
});
