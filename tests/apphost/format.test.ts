import { describe, expect, it } from 'vitest';
import { storyHtml } from '../../src/apphost/ui/format';

describe('storyHtml', () => {
  it('escapes markup, and splits paragraphs written with Windows line ends too', () => {
    expect(storyHtml('<b>hi</b> *waves*')).toBe('<p>&lt;b&gt;hi&lt;/b&gt; <em>waves</em></p>');
    expect(storyHtml('One.\r\n\r\nTwo.\r\nThree.')).toBe('<p>One.</p><p>Two.<br>Three.</p>');
  });
});
