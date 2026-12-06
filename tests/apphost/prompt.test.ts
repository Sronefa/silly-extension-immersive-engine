import { describe, expect, it } from 'vitest';
import { buildPrompt, scanLore } from '../../src/apphost/prompt';
import type { NarratorCard } from '../../src/apphost/prompt';
import type { ChatMessage } from '../../src/host/types';

const card: NarratorCard = {
  name: 'Narrator',
  description: '{{char}} tells the story of {{user}}.',
  personality: '',
  scenario: '',
  firstMessage: '',
  example: '',
  systemPrompt: '',
  postHistory: '[Write the next beat.]',
  lore: [
    { keys: ['dragon'], content: 'Dragons are rare.', order: 2 },
    { keys: ['x'], content: 'Tone: grounded.', constant: true, order: 1 },
  ],
};
const msg = (id: number, isUser: boolean, text: string): ChatMessage => ({ id, isUser, isSystem: false, name: isUser ? 'Ari' : 'Narrator', text });

describe('the app prompt builder', () => {
  it('scans card lore by keyword in recent messages', () => {
    expect(scanLore(card, [msg(0, true, 'hello')])).toEqual(['Tone: grounded.']);
    expect(scanLore(card, [msg(0, true, 'A DRAGON!')])).toEqual(['Tone: grounded.', 'Dragons are rare.']);
  });

  it('puts the card on top, the chat in order, in-chat notes at their depth and the post-history note last', () => {
    const chat = [msg(0, false, 'Greeting'), msg(1, true, 'I wave'), msg(2, false, 'They wave back'), msg(3, true, 'I sit')];
    const ext = new Map([
      ['state', { text: 'STATE', options: { position: 'in-chat' as const, depth: 2, role: 'system' as const } }],
      ['fmt', { text: 'FORMAT', options: { position: 'in-chat' as const, depth: 0, role: 'system' as const } }],
      ['lore', { text: 'LORE', options: { position: 'in-prompt' as const } }],
    ]);
    const t = buildPrompt({ card, persona: { name: 'Ari', description: '' }, chat, extensions: ext, budget: 10000 });
    expect(t[0]!.role).toBe('system');
    expect(t[0]!.content).toContain('Narrator tells the story of Ari.');
    expect(t[0]!.content).toContain('LORE');
    expect(t.slice(1).map((x) => x.content)).toEqual(['Greeting', 'I wave', 'STATE', 'They wave back', 'I sit', 'FORMAT', '[Write the next beat.]']);
  });

  it('drops the oldest messages first when the budget is tight, always keeping the newest', () => {
    const chat = Array.from({ length: 40 }, (_, i) => msg(i, i % 2 === 1, `message number ${i} `.repeat(20)));
    const t = buildPrompt({ card, persona: { name: 'Ari', description: '' }, chat, extensions: new Map(), budget: 1200 });
    const story = t.filter((x) => x.role !== 'system');
    expect(story.length).toBeLessThan(40);
    expect(story.at(-1)!.content).toContain('message number 39');
    const tiny = buildPrompt({ card, persona: { name: 'Ari', description: '' }, chat, extensions: new Map(), budget: 10 });
    expect(tiny.filter((x) => x.role !== 'system')).toHaveLength(1);
  });

  it('adds a quiet instruction at the very end', () => {
    const t = buildPrompt({ card, persona: { name: 'Ari', description: '' }, chat: [msg(0, false, 'Hi')], extensions: new Map(), budget: 1000, instruction: 'Describe {{user}}.' });
    expect(t.at(-1)).toEqual({ role: 'system', content: 'Describe Ari.' });
  });
});

describe('the prompt report and the expert editor', () => {
  it('names every section with its place and tokens', async () => {
    const { buildPromptReport } = await import('../../src/apphost/prompt');
    const ext = new Map([['state', { text: 'STATE', options: { position: 'in-chat' as const, depth: 1, role: 'system' as const } }]]);
    const r = buildPromptReport({ card, persona: { name: 'Ari', description: 'Ari is the player.' }, chat: [msg(0, false, 'Hi'), msg(1, true, 'Yo')], extensions: ext, budget: 5000 });
    expect(r.sections.map((s) => s.id)).toEqual(['main', 'lore:card', 'description', 'persona', 'ext:state', 'postHistory']);
    expect(r.sections.find((s) => s.id === 'ext:state')).toMatchObject({ where: 'chat', depth: 1, label: 'The current state (engine)' });
    expect(r.kept).toBe(2);
    expect(r.dropped).toBe(0);
    expect(r.tokens).toBeGreaterThan(10);
  });

  it('uses edited texts and leaves out switched-off sections', async () => {
    const { buildPromptReport } = await import('../../src/apphost/prompt');
    const r = buildPromptReport({ card, persona: { name: 'Ari', description: 'P' }, chat: [msg(0, true, 'a dragon')], extensions: new Map(), budget: 5000, templates: { main: 'Narrate for {{user}}.', off: ['lore:card', 'persona'] } });
    expect(r.turns[0]!.content.startsWith('Narrate for Ari.')).toBe(true);
    expect(r.turns[0]!.content).not.toContain('Dragons are rare');
    expect(r.sections.some((s) => s.id === 'persona')).toBe(false);
  });
});
