#!/usr/bin/env node
/**
 * Bundle modular src/ files into single-file radio.html (pure LF, zero dependencies).
 * Supports dual variants:
 *   --variant lab     (includes shared modules + src/online/ modules)
 *   --variant public  (includes shared modules ONLY; strips all @include-optional directives)
 *
 * Usage:
 *   node scripts/build-radio.mjs [--variant lab|public] [--src src] [--out radio.html]
 *   node scripts/build-radio.mjs [--variant lab|public] --check
 */
import fs from 'node:fs';
import { releaseFor } from './release.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function getArg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const isCheck = process.argv.includes('--check');
const srcDir = path.resolve(rootDir, getArg('--src', 'src'));
const outPath = path.resolve(rootDir, getArg('--out', 'radio.html'));
const hasOnlineDir = fs.existsSync(path.join(srcDir, 'online'));
const variantArg = getArg('--variant', hasOnlineDir ? 'lab' : 'public').toLowerCase();

if (variantArg !== 'lab' && variantArg !== 'public') {
  console.error(`[build-radio] Invalid --variant "${variantArg}" (expected "lab" or "public")`);
  process.exit(1);
}

const tplPath = path.join(srcDir, 'index.template.html');
if (!fs.existsSync(tplPath)) {
  console.error(`[build-radio] Missing template: ${tplPath}`);
  process.exit(1);
}

let includeCount = 0;
let optionalIncluded = 0;
let optionalStripped = 0;

function expandDirectives(content, depth = 0) {
  if (depth > 8) throw new Error('Include recursion depth exceeded');
  return content.replace(/<!-- @(include-optional|include) ([^\s]+) -->/g, (_, kind, rel) => {
    const normalizedRel = rel.replace(/\\/g, '/');
    if (kind === 'include-optional') {
      if (variantArg === 'public') {
        optionalStripped++;
        return '';
      }
      const modPath = path.join(srcDir, normalizedRel);
      if (!fs.existsSync(modPath)) {
        throw new Error(`Missing lab optional module: ${modPath}`);
      }
      includeCount++;
      optionalIncluded++;
      const modText = fs.readFileSync(modPath, 'utf8').replace(/\r\n/g, '\n');
      return expandDirectives(modText, depth + 1);
    }
    if (variantArg === 'public' && normalizedRel.startsWith('online/')) {
      throw new Error(`Public variant must not @include online module: ${normalizedRel}`);
    }
    const modPath = path.join(srcDir, normalizedRel);
    if (!fs.existsSync(modPath)) {
      throw new Error(`Missing included module: ${modPath}`);
    }
    includeCount++;
    const modText = fs.readFileSync(modPath, 'utf8').replace(/\r\n/g, '\n');
    return expandDirectives(modText, depth + 1);
  });
}

const template = fs.readFileSync(tplPath, 'utf8').replace(/\r\n/g, '\n');
const { APP_VERSION } = releaseFor(variantArg);
let bundled = expandDirectives(template, 0).replaceAll('__FENG_APP_VERSION__', APP_VERSION);
if (variantArg === 'public') {
  bundled = bundled.replace(
    '<!-- WEB_MANIFEST -->',
    '<!-- WEB_MANIFEST --><link rel="manifest" href="./manifest.json" data-worker="./sw.js" /><!-- /WEB_MANIFEST -->'
  );
}

if (variantArg === 'public') {
  const leakedMarkers = [
    'OnlineBridge.enabled = true',
    '// FENG LAB ONLINE CLOUD SOURCES START',
    '// KUGOU DIRECT CLIENT',
    '// NETEASE CLOUD MUSIC DIRECT CLIENT',
    '// QQ MUSIC DIRECT CLIENT',
    'extractCloudReleaseYear',
    'pluginModalIds',
    '<!-- @include-optional'
  ].filter((marker) => bundled.includes(marker));
  if (leakedMarkers.length > 0) {
    console.error(`[build-radio] FAIL: public build contains forbidden online markers: ${leakedMarkers.join(', ')}`);
    process.exit(1);
  }
}

const bundledHash = crypto.createHash('sha256').update(bundled).digest('hex');

if (isCheck) {
  if (!fs.existsSync(outPath)) {
    console.error(`[build-radio] --check FAILED: ${outPath} does not exist`);
    process.exit(1);
  }
  const existing = fs.readFileSync(outPath, 'utf8');
  const existingHash = crypto.createHash('sha256').update(existing).digest('hex');
  if (existing !== bundled) {
    console.error(`[build-radio] --check FAILED (${variantArg}): ${outPath} (${existingHash.slice(0, 12)}) != bundled src/ (${bundledHash.slice(0, 12)})`);
    if (existing.replace(/\r\n/g, '\n') === bundled) {
      console.error('[build-radio] HINT: only CRLF vs LF line endings differ. Ensure .gitattributes enforces eol=lf or run: git config core.autocrlf false && git checkout -- radio.html');
    }
    process.exit(1);
  }
  console.log(`[build-radio] --check PASSED (variant=${variantArg}): ${includeCount} modules match radio.html byte-for-byte (SHA-256 ${bundledHash.slice(0, 16)})`);
  process.exit(0);
}

fs.writeFileSync(outPath, bundled, 'utf8');
console.log(`[build-radio] Bundled ${includeCount} modules (variant=${variantArg}, optional=${optionalIncluded} included / ${optionalStripped} stripped) -> ${outPath} (${bundled.split('\n').length} lines, SHA-256 ${bundledHash.slice(0, 16)})`);
