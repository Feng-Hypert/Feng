import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const config = JSON.parse(fs.readFileSync(new URL('./release.json', import.meta.url)));

export function releaseFor(variant, options = {}, source = config) {
  if (!['lab', 'public'].includes(variant)) throw new Error('Invalid variant: ' + variant);
  const version = source.versions[variant];
  if (typeof version !== 'string' || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version)) {
    throw new Error('Expected a numeric major.minor.patch version for ' + variant);
  }
  const separate = options.coexist === true;
  // Java package components cannot use the keyword 'public'.
  const suffix = separate ? (variant === 'lab' ? '.lab' : '.pub') : '';
  const id = options.bundleId || source.bundleId + suffix;
  const group = options.appGroup || source.appGroup + suffix;
  const scheme = source.scheme + (separate ? variant : '');
  // Values are passed through GITHUB_ENV, Gradle, PlistBuddy and XML.
  const reserved = /^(abstract|assert|boolean|break|byte|case|catch|char|class|const|continue|default|do|double|else|enum|extends|false|final|finally|float|for|goto|if|implements|import|instanceof|int|interface|long|native|new|null|package|private|protected|public|return|short|static|strictfp|super|switch|synchronized|this|throw|throws|transient|true|try|void|volatile|while)$/;
  if (id.split('.').some(part => reserved.test(part)) || id.length > 248 || !/^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)+$/.test(id)) {
    throw new Error('Invalid cross-platform bundle ID');
  }
  if (group.length > 255 || !/^group(?:\.[A-Za-z0-9-]+)+$/.test(group)) throw new Error('Invalid App Group');
  if (!/^[a-z][a-z0-9]*$/.test(scheme)) throw new Error('Invalid URL scheme');
  if (separate) {
    const sibling = variant === 'lab' ? 'pub' : 'lab';
    for (const tag of ['', '.' + sibling]) {
      const base = source.bundleId + tag;
      if ([base, base + '.widget'].some(value => value.toLowerCase() === id.toLowerCase()) || group.toLowerCase() === (source.appGroup + tag).toLowerCase()) {
        throw new Error('Conflicting bundle ID or App Group in coexist mode');
      }
    }
  }
  return {
    APP_VERSION: version, BUNDLE_ID: id, WIDGET_BUNDLE_ID: id + '.widget',
    APP_GROUP: group, URL_SCHEME: scheme,
    APP_NAME: 'FENG MUSIC' + (separate ? (variant === 'lab' ? ' Lab' : ' Public') : '')
  };
}

export function buildEnvironment(variant, env) {
  if (!['', 'true', 'false'].includes(env.COEXIST || '')) throw new Error('Invalid coexist option');
  if (!/^[1-9]\d*$/.test(env.GITHUB_RUN_NUMBER || '') || Number(env.GITHUB_RUN_NUMBER) > 2100000000) {
    throw new Error('Invalid build number');
  }
  return {
    ...releaseFor(variant, {
      coexist: env.COEXIST === 'true', bundleId: env.INPUT_BUNDLE_ID, appGroup: env.INPUT_APP_GROUP
    }),
    BUILD_NUM: env.GITHUB_RUN_NUMBER
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const variant = process.argv[2] === '--variant' && process.argv[3];
  const values = buildEnvironment(variant, process.env);
  const text = Object.entries(values).map(([key, value]) => key + '=' + value + '\n').join('');
  if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, text);
  process.stdout.write(text);
}
