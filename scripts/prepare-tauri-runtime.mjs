import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binaryDir = path.join(rootDir, 'src-tauri', 'binaries');
const runtimePath = path.join(binaryDir, 'node-runtime.exe');
const metadataPath = path.join(binaryDir, 'node-runtime.json');
const runtimeSize = statSync(process.execPath).size;
const metadata = JSON.stringify({
  platform: process.platform,
  arch: process.arch,
  version: process.version,
  executable: process.execPath,
  size: runtimeSize,
});

mkdirSync(binaryDir, { recursive: true });
if (
  !existsSync(runtimePath)
  || !existsSync(metadataPath)
  || readFileSync(metadataPath, 'utf8') !== metadata
  || statSync(runtimePath).size !== runtimeSize
) {
  copyFileSync(process.execPath, runtimePath);
  if (process.platform !== 'win32') {
    chmodSync(runtimePath, 0o755);
  }
  writeFileSync(metadataPath, metadata);
  console.log(`Prepared bundled Node runtime: ${runtimePath}`);
} else {
  console.log(`Using prepared Node runtime: ${runtimePath}`);
}
