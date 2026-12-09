// Bundle a world pack folder into one .ieworld.json file the app can import.
//   node scripts/pack-world.mjs <folder> [out.ieworld.json]
// Folder layout (docs/WORLD_PACKS.md):
//   world.json      manifest (format "immersive-engine-world", version 1, id, name, narrator, start, modules...)
//   lore/*.json     arrays of entries { keys, content, constant?, order?, comment? }
//   lore/*.md       one entry per file: an optional first line "keys: a, b, c" (or "constant"), then the text
//   art/cover.*     picker picture; art/title.* title screen picture (png, jpg or webp)
//   sound/*         music and ambience (ogg, mp3), by file name
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
const dataUrl = (file) => `data:${MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'};base64,${readFileSync(file).toString('base64')}`;
// Windows editors (Notepad, older Excel exports) may start UTF-8 files with a byte order mark, which JSON.parse and
// the "keys:" line both trip on.
const readText = (file) => readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const files = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => !f.startsWith('.')).sort() : []);

export function packWorld(folder) {
  const world = JSON.parse(readText(join(folder, 'world.json')));
  if (world.format !== 'immersive-engine-world') throw new Error('world.json: format must be "immersive-engine-world"');
  const lore = [...(world.lore ?? [])];
  for (const f of files(join(folder, 'lore'))) {
    const path = join(folder, 'lore', f);
    if (f.endsWith('.json')) {
      const j = JSON.parse(readText(path));
      lore.push(...(Array.isArray(j) ? j : (j.entries ?? [])));
    } else if (f.endsWith('.md') || f.endsWith('.txt')) {
      const text = readText(path).replace(/\r\n/g, '\n');
      const [first, ...rest] = text.split('\n');
      const m = /^keys:\s*(.*)$/i.exec(first ?? '');
      const constant = /^constant\s*$/i.test(first ?? '');
      lore.push({
        comment: basename(f, extname(f)),
        keys: m ? m[1].split(',').map((k) => k.trim()).filter(Boolean) : [],
        constant: constant || undefined,
        content: (m || constant ? rest.join('\n') : text).trim(),
        order: 100,
      });
    }
  }
  const art = { ...(world.art ?? {}) };
  for (const f of files(join(folder, 'art'))) {
    const name = basename(f, extname(f));
    if (name === 'cover' || name === 'title') art[name] = dataUrl(join(folder, 'art', f));
  }
  const sound = { ...(world.sound ?? {}) };
  for (const f of files(join(folder, 'sound'))) sound[basename(f, extname(f))] = dataUrl(join(folder, 'sound', f));
  return { ...world, lore, art, sound };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.argv[2];
  if (!folder) {
    console.error('usage: node scripts/pack-world.mjs <folder> [out.ieworld.json]');
    process.exit(1);
  }
  const pack = packWorld(folder);
  const out = process.argv[3] ?? `${pack.id}.ieworld.json`;
  writeFileSync(out, JSON.stringify(pack));
  console.log(`${out}: ${pack.name}, ${pack.lore.length} lore entries`);
}
