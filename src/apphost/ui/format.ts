const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/**
 * Story text to safe HTML, the way roleplay chats show it: *actions* in italics, "speech" as quotes, **bold**,
 * blank lines as paragraphs. Everything is escaped first, so a reply can never inject markup.
 */
export function storyHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((para) => {
      let h = escapeHtml(para);
      h = h.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
      h = h.replace(/\*([^*\n]+)\*/g, '<em>$1</em>');
      h = h.replace(/&quot;([^\n]*?)&quot;/g, '<q>$1</q>');
      h = h.replace(/[“]([^\n]*?)[”]/g, '<q>$1</q>');
      h = h.replace(/\n/g, '<br>');
      return `<p>${h}</p>`;
    })
    .join('');
}
