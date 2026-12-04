import { chromium } from 'playwright'; import fs from 'node:fs';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 400, height: 600 } });
for (const n of ['narrator','player']) { await p.setContent(`<style>body{margin:0}</style>${fs.readFileSync(`assets/src/${n}.svg`,'utf8')}`); await p.screenshot({ path: `assets/${n}.png` }); }
await b.close();
