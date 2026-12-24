import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const versionPath = path.join(rootDir, 'VERSION');
const version = readFileSync(versionPath, 'utf8').trim();
const checkOnly = process.argv.includes('--check');

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`Invalid VERSION "${version}". Expected semver like 0.1.0 or 0.2.0-beta.1.`);
  process.exit(1);
}

const updates = [
  {
    file: 'package.json',
    transform(content) {
      const data = JSON.parse(content);
      if (data.version === version) return content;
      data.version = version;
      return `${JSON.stringify(data, null, 2)}\n`;
    },
  },
  {
    file: 'src-tauri/tauri.conf.json',
    transform(content) {
      const data = JSON.parse(content);
      if (data.version === version) return content;
      data.version = version;
      return `${JSON.stringify(data, null, 2)}\n`;
    },
  },
  {
    file: 'src-tauri/Cargo.toml',
    transform(content) {
      const next = content.replace(
        /(\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m,
        `$1${version}$2`,
      );
      if (!/(\[package\][\s\S]*?^version\s*=\s*")[^"]+(")/m.test(content)) {
        throw new Error('Could not find version field in [package] section of src-tauri/Cargo.toml');
      }
      return next;
    },
  },
];

let outOfSync = 0;
for (const entry of updates) {
  const fullPath = path.join(rootDir, entry.file);
  const current = readFileSync(fullPath, 'utf8');
  const next = entry.transform(current);
  if (next !== current) {
    outOfSync += 1;
    if (checkOnly) {
      console.error(`Out of sync: ${entry.file} (expected ${version})`);
    } else {
      writeFileSync(fullPath, next, 'utf8');
      console.log(`Updated ${entry.file} -> ${version}`);
    }
  }
}

if (checkOnly && outOfSync > 0) {
  console.error(`Run "npm run version:sync" to update ${outOfSync} file(s) to ${version}.`);
  process.exit(1);
}

if (outOfSync === 0) {
  console.log(`All version files are in sync: ${version}`);
}
