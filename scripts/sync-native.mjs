#!/usr/bin/env node
/**
 * Verify native Android Java & iOS Swift source modules and build-app.yml references.
 * Usage: node scripts/sync-native.mjs --check [--variant lab|public] [--yml build-app.yml] [--native native]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function getArg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const defaultYml = fs.existsSync(path.join(rootDir, '.github', 'workflows', 'build-app.yml'))
  ? path.join('.github', 'workflows', 'build-app.yml')
  : 'build-app.yml';
const ymlPath = path.resolve(rootDir, getArg('--yml', defaultYml));
const nativeDir = path.resolve(rootDir, getArg('--native', 'native'));
if (!fs.existsSync(ymlPath)) {
  console.error(`[sync-native] FAIL: workflow file not found: ${ymlPath} (pass --yml <path> if using a custom location)`);
  process.exit(1);
}
const explicitVariant = getArg('--variant', '');
const hasOptionalAuthFiles =
  fs.existsSync(path.join(nativeDir, 'ios/FengQQLogin.swift')) ||
  fs.existsSync(path.join(nativeDir, 'android/FengQQLogin.java'));
const variant = explicitVariant || (hasOptionalAuthFiles ? 'lab' : 'public');

if (variant !== 'lab' && variant !== 'public') {
  console.error(`[sync-native] FAIL: unknown --variant "${variant}" (expected lab or public)`);
  process.exit(1);
}

const CORE_FILES = [
  'android/MainActivity.java',
  'android/FengMusicWidgetProvider.java',
  'android/FengMediaKeepAliveService.java',
  'android/FengPlaybackEngine.java',
  'android/FengPlaybackQueue.java',
  'android/FengUsbNative.java',
  'android/FengUsbDescriptorParser.java',
  'android/FengUsbAudio.java',
  'android/cpp/CMakeLists.txt',
  'android/cpp/feng_usb_audio.cpp',
  'ios/AppDelegate.swift',
  'ios/FengWidget.swift'
];

const LAB_ONLY_FILES = [
  'android/FengQQLogin.java',
  'ios/FengQQLogin.swift'
];

const FILES = variant === 'lab' ? [...CORE_FILES, ...LAB_ONLY_FILES] : CORE_FILES;

function countBracesAndParens(code) {
  let braces = 0;
  let parens = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const nx = code[i + 1] || '';
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && nx === '/') { inBlockComment = false; i++; }
      continue;
    }
    if (inSingle) {
      if (ch === '\\') { i++; continue; }
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === '/' && nx === '/') { inLineComment = true; i++; continue; }
    if (ch === '/' && nx === '*') { inBlockComment = true; i++; continue; }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'" && !code.slice(i, i + 4).includes('(')) { inSingle = true; continue; }
    if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '(') parens++;
    else if (ch === ')') parens--;
  }
  return { braces, parens };
}

const ymlBuf = fs.readFileSync(ymlPath);
const yml = ymlBuf.toString('utf8');
if (yml.includes('\r\n')) {
  console.error(`[sync-native] FAIL: ${ymlPath} contains CRLF (ensure .gitattributes pins eol=lf or run: git config core.autocrlf false)`);
  process.exit(1);
}
if (ymlBuf.length >= 512 * 1024) {
  console.error(`[sync-native] FAIL: ${ymlPath} exceeds GitHub Actions 512 KB limit (${ymlBuf.length} bytes)`);
  process.exit(1);
}

let errors = 0;
if (variant === 'public') {
  for (const rel of LAB_ONLY_FILES) {
    if (fs.existsSync(path.join(nativeDir, rel))) {
      console.error(`[sync-native] FAIL: public variant must not include native/${rel}`);
      errors++;
    }
    if (yml.includes(`native/${rel}`)) {
      console.error(`[sync-native] FAIL: public workflow must not reference native/${rel}`);
      errors++;
    }
  }
}

for (const rel of FILES) {
  const full = path.join(nativeDir, rel);
  if (!fs.existsSync(full)) {
    console.error(`[sync-native] FAIL: missing native/${rel}`);
    errors++;
    continue;
  }
  const src = fs.readFileSync(full, 'utf8');
  if (src.includes('\r\n')) {
    console.error(`[sync-native] FAIL: native/${rel} contains CRLF (ensure .gitattributes pins eol=lf or run: git config core.autocrlf false)`);
    errors++;
  }
  if (!yml.includes(`native/${rel}`)) {
    console.error(`[sync-native] FAIL: ${path.basename(ymlPath)} does not reference native/${rel}`);
    errors++;
  }
  if (rel.endsWith('.txt')) {
    console.log(`[sync-native] PASS: native/${rel.padEnd(40)} cmake config verified (${src.split('\n').length - 1} lines)`);
    continue;
  }
  const { braces, parens } = countBracesAndParens(src);
  if (braces !== 0 || parens !== 0) {
    console.error(`[sync-native] FAIL: native/${rel} brace_diff=${braces} paren_diff=${parens}`);
    errors++;
  } else {
    console.log(`[sync-native] PASS: native/${rel.padEnd(40)} brace_diff=0 paren_diff=0 (${src.split('\n').length - 1} lines)`);
  }
}

if (errors > 0) process.exit(1);
console.log(`[sync-native] --check PASSED (variant=${variant}): all ${FILES.length} native files verified & ${path.basename(ymlPath)} is ${(ymlBuf.length / 1024).toFixed(2)} KB (< 512 KB limit)`);
