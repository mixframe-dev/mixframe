/**
 * Runs every case in both engines and says where they differ.
 *   npm run test:reference                 all of them
 *   ONLY="cut|track" npm run test:reference
 * Pictures of each go to test/reference/out. The other engine marks its pictures; those pixels are left out of the comparison.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { open } from './open.mjs';

const { page, close } = await open();
const out = new URL('./out/', import.meta.url);
const only = process.env.ONLY && new RegExp(process.env.ONLY);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const { cases, marked } = await page.evaluate(() => window.about());
console.log(`The mark covers ${marked.toFixed(1)}% of the picture, which is not compared\n`);
let same = 0;
let differ = 0;
let chosen = 0;
const notes = [];
for (const c of cases) {
  if (only && !only.test(c.name)) {
    continue;
  }
  const r = await page.evaluate((n) => window.compare(n), c.name);
  if (!r.ok && c.differs) {
    chosen++;
    console.log(`chosen  ${c.name}\n        ${c.differs}`);
  } else if (r.ok) {
    same++;
    console.log(`same    ${c.name}${r.note ? `  (${r.note})` : ''}`);
  } else {
    differ++;
    console.log(`DIFFER  ${c.name}\n        ${r.why.join('\n        ')}`);
    notes.push(c.name);
  }
  for (const [k, url] of Object.entries(r.pictures ?? {})) {
    writeFileSync(
      new URL(`${c.name.replace(/[^\w]+/g, '-')}-${k}.png`, out),
      Buffer.from(url.split(',')[1], 'base64'),
    );
  }
}
console.log(`\n${same} the same, ${chosen} different on purpose, ${differ} different`);
await close();
process.exit(differ && process.env.STRICT ? 1 : 0);
