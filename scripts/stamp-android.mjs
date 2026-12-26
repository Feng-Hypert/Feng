import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../android/app/', import.meta.url)));
const { APP_VERSION, BUNDLE_ID, BUILD_NUM, URL_SCHEME } = process.env;
assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
assert.match(BUILD_NUM, /^[1-9]\d*$/);
assert.match(URL_SCHEME, /^[a-z][a-z0-9]*$/);

if (process.argv.includes('--check-output')) {
  const metadata = JSON.parse(fs.readFileSync('build/outputs/apk/release/output-metadata.json'));
  assert.equal(metadata.applicationId, BUNDLE_ID);
  assert.ok(metadata.elements.length);
  for (const apk of metadata.elements) {
    assert.equal(apk.versionName, APP_VERSION);
    assert.equal(String(apk.versionCode), BUILD_NUM);
  }
} else {
  const gradle = fs.readFileSync('build.gradle', 'utf8');
  assert.equal(gradle.match(/applicationId\s+"([^"]+)"/)?.[1], BUNDLE_ID);
  assert.equal(gradle.match(/versionCode\s+\d+/g)?.length, 1);
  assert.equal(gradle.match(/versionName\s+"[^"]*"/g)?.length, 1);
  fs.writeFileSync('build.gradle', gradle
    .replace(/versionCode\s+\d+/, 'versionCode ' + BUILD_NUM)
    .replace(/versionName\s+"[^"]*"/, 'versionName "' + APP_VERSION + '"'));
  fs.writeFileSync('src/main/res/values/feng_scheme.xml',
    '<resources><string name="feng_url_scheme">' + URL_SCHEME + '</string></resources>\n');
  const manifest = 'src/main/AndroidManifest.xml';
  const xml = fs.readFileSync(manifest, 'utf8');
  assert.equal(xml.match(/<\/activity>/g)?.length, 1);
  const scheme = 'android:scheme="' + URL_SCHEME + '"';
  if (!xml.includes(scheme)) {
    const deepLink = [
      '    <intent-filter>',
      '                <action android:name="android.intent.action.VIEW" />',
      '                <category android:name="android.intent.category.DEFAULT" />',
      '                <category android:name="android.intent.category.BROWSABLE" />',
      '                <data ' + scheme + ' />',
      '            </intent-filter>',
      '        </activity>'
    ].join('\n');
    fs.writeFileSync(manifest, xml.replace('</activity>', deepLink));
  }
}
console.log('Android release', BUNDLE_ID, APP_VERSION, BUILD_NUM, URL_SCHEME);
