// Pages serves the tracked root files. Rebuild them with node tools/build-web.mjs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const check = process.argv.includes('--check');
execFileSync(process.execPath, ['scripts/build-radio.mjs', '--variant', 'public', ...(check ? ['--check'] : [])],
  { stdio: 'inherit' });
const css = execFileSync(process.execPath, ['node_modules/tailwindcss/lib/cli.js', '-i', '-',
  '--content', './radio.html', '--minify'], {
  input: '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n',
  encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit']
});
const html = fs.readFileSync('radio.html', 'utf8');
if (!html.includes('href="./app.css"') || html.includes('cdn.tailwindcss.com') || !css.includes('.hidden{')) {
  throw new Error('Expected local Tailwind stylesheet and utility classes');
}
const hash = createHash('sha256').update(html).update(css)
  .update(fs.readFileSync('manifest.json')).update(fs.readFileSync('icon-512.png')).digest('hex').slice(0, 20);
const worker = fs.readFileSync('sw.js', 'utf8');
const version = /const CACHE_NAME = CACHE_PREFIX \+ '[\w-]+';/;
if (!version.test(worker)) throw new Error('Missing cache version');
const updated = worker.replace(version, "const CACHE_NAME = CACHE_PREFIX + '" + hash + "';");
for (const [file, contents] of [['app.css', css], ['sw.js', updated]]) {
  if (check) {
    if (fs.readFileSync(file, 'utf8') !== contents) throw new Error('Stale ' + file + '. Run node tools/build-web.mjs');
  } else fs.writeFileSync(file, contents);
}
console.log('Public Web assets verified', hash);
