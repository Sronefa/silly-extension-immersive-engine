/** PNG helpers for character cards (no host or DOM needed besides btoa/TextEncoder). */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Write a character card into a PNG the way SillyTavern does: a `tEXt` chunk with keyword `chara` holding the
 * card JSON as base64, inserted before IEND (any older `chara` chunk is dropped).
 */
export function embedCard(png: Uint8Array, card: unknown): Uint8Array {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  let iend: Uint8Array | null = null;
  for (let at = 8; at + 12 <= png.length; ) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const chunk = png.subarray(at, at + 12 + len);
    const keyword = type === 'tEXt' ? String.fromCharCode(...png.subarray(at + 8, at + 8 + Math.min(len, 5))) : '';
    if (type === 'IEND') iend = chunk;
    else if (!(type === 'tEXt' && keyword === 'chara')) parts.push(chunk);
    at += 12 + len;
  }
  if (!iend) throw new Error('Not a PNG image');
  const data = new TextEncoder().encode(`chara\0${base64Utf8(JSON.stringify(card))}`);
  const chunk = new Uint8Array(12 + data.length);
  const cv = new DataView(chunk.buffer);
  cv.setUint32(0, data.length);
  chunk.set(new TextEncoder().encode('tEXt'), 4);
  chunk.set(data, 8);
  cv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  parts.push(chunk, iend);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
