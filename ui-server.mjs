#!/usr/bin/env node

import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { Unzip, UnzipInflate, UnzipPassThrough } from 'fflate';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDiagnostics } from './diagnostics.mjs';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const HOST = '127.0.0.1';
const DEFAULT_PORT = 4173;
const DEFAULT_COMPILE_TIMEOUT_MS = 180_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_ASSET_BYTES = 15 * 1024 * 1024;
const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 200_000;
const PDFJS_DIR = path.join(ROOT_DIR, 'node_modules', 'pdfjs-dist', 'build');
const activeTexbuildChildren = new Set();

const TEXT_EXTENSIONS = new Set([
  '.tex', '.bib', '.sty', '.cls', '.bst', '.def', '.cfg', '.txt', '.md', '.csv', '.json',
]);

const ASSET_MIME_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.pdf', 'application/pdf'],
  ['.eps', 'application/postscript'],
]);

function defaultProjectsDir() {
  if (process.env.TEXSMITH_PROJECTS_DIR) return process.env.TEXSMITH_PROJECTS_DIR;
  if (process.env.TEXSMITH_PROJECT_DIR) return path.dirname(path.resolve(process.env.TEXSMITH_PROJECT_DIR));
  return path.join(ROOT_DIR, 'projects');
}

const STARTER_SOURCE = `\\documentclass{article}

\\begin{document}
Hello from TeXsmith.
\\end{document}
`;

const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }],
  ['/logo.png', { file: 'logo.png', type: 'image/png' }],
]);

const VENDOR_FILES = new Map([
  ['/vendor/pdf.mjs', { file: 'pdf.mjs', type: 'text/javascript; charset=utf-8' }],
  ['/vendor/pdf.worker.mjs', { file: 'pdf.worker.mjs', type: 'text/javascript; charset=utf-8' }],
]);

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendFile(res, filePath, contentType, headers = {}) {
  const data = readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(data);
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        const error = new Error('Request body is too large');
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve(body ? JSON.parse(body) : {});
      } catch {
        const error = new Error('Invalid JSON body');
        error.statusCode = 400;
        reject(error);
      }
    });

    req.on('error', reject);
  });
}

function validateSource(source) {
  if (typeof source !== 'string') {
    const error = new Error('source must be a string');
    error.statusCode = 400;
    throw error;
  }
  if (Buffer.byteLength(source, 'utf8') > MAX_BODY_BYTES) {
    const error = new Error('source is too large');
    error.statusCode = 413;
    throw error;
  }
}

function readRawBody(req, limit = MAX_ASSET_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        const error = new Error('Asset file is too large');
        error.statusCode = 413;
        reject(error);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) return;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', reject);
  });
}

function saveSource(projectDir, source, fileName = 'main.tex') {
  const targetFile = path.join(projectDir, fileName);
  const targetDir = path.dirname(targetFile);
  mkdirSync(targetDir, { recursive: true });
  const baseName = path.basename(fileName);
  const tempFile = path.join(targetDir, `.${baseName}.tmp-${process.pid}-${Date.now()}`);

  try {
    writeFileSync(tempFile, source, 'utf8');
    renameSync(tempFile, targetFile);
  } catch (error) {
    rmSync(tempFile, { force: true });
    throw error;
  }
}

function fileExtension(name) {
  return path.extname(name).toLowerCase();
}

function isAllowedTextFile(name) {
  return TEXT_EXTENSIONS.has(fileExtension(name));
}

function isAllowedAssetFile(name) {
  return ASSET_MIME_TYPES.has(fileExtension(name));
}

const MAX_ZIP_EXPANDED_BYTES = 50 * 1024 * 1024;

function zipError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function readZipEntries(zipBuffer) {
  const entries = [];
  const unzip = new Unzip((file) => {
    entries.push({
      name: file.name,
      originalSize: file.originalSize,
    });
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);
  unzip.push(zipBuffer, true);
  const attributes = readZipEntryAttributes(zipBuffer);
  if (attributes.length !== entries.length) {
    throw new Error('ZIP central directory does not match its entries');
  }
  entries.forEach((entry, index) => {
    entry.attrs = attributes[index];
  });
  return entries;
}

function readZipEntryAttributes(zipBuffer) {
  const eocdSignature = 0x06054b50;
  const zip64LocatorSignature = 0x07064b50;
  const centralHeaderSignature = 0x02014b50;
  const minimumEocdOffset = Math.max(0, zipBuffer.length - 22 - 0xffff);
  let eocdOffset = -1;

  for (let offset = zipBuffer.length - 22; offset >= minimumEocdOffset; offset -= 1) {
    if (zipBuffer.readUInt32LE(offset) !== eocdSignature) continue;
    const commentLength = zipBuffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === zipBuffer.length) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('ZIP end-of-directory record is missing');

  let entryCount = zipBuffer.readUInt16LE(eocdOffset + 10);
  let centralOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (entryCount === 0xffff || centralOffset === 0xffffffff) {
    const locatorOffset = eocdOffset - 20;
    if (locatorOffset < 0 || zipBuffer.readUInt32LE(locatorOffset) !== zip64LocatorSignature) {
      throw new Error('ZIP64 locator is missing');
    }
    const zip64OffsetBig = zipBuffer.readBigUInt64LE(locatorOffset + 8);
    if (zip64OffsetBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('ZIP64 directory is too large');
    }
    const zip64Offset = Number(zip64OffsetBig);
    if (zipBuffer.readUInt32LE(zip64Offset) !== 0x06064b50) {
      throw new Error('ZIP64 end-of-directory record is invalid');
    }
    const zip64EntryCount = zipBuffer.readBigUInt64LE(zip64Offset + 32);
    const zip64CentralOffset = zipBuffer.readBigUInt64LE(zip64Offset + 48);
    if (
      zip64EntryCount > BigInt(Number.MAX_SAFE_INTEGER)
      || zip64CentralOffset > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      throw new Error('ZIP64 directory is too large');
    }
    entryCount = Number(zip64EntryCount);
    centralOffset = Number(zip64CentralOffset);
  }

  const attributes = [];
  let offset = centralOffset;
  for (let index = 0; index < entryCount; index += 1) {
    if (
      offset + 46 > zipBuffer.length
      || zipBuffer.readUInt32LE(offset) !== centralHeaderSignature
    ) {
      throw new Error('ZIP central directory entry is invalid');
    }
    const filenameLength = zipBuffer.readUInt16LE(offset + 28);
    const extraLength = zipBuffer.readUInt16LE(offset + 30);
    const commentLength = zipBuffer.readUInt16LE(offset + 32);
    attributes.push(zipBuffer.readUInt32LE(offset + 38));
    offset += 46 + filenameLength + extraLength + commentLength;
  }
  return attributes;
}

function zipEntryParts(name) {
  return name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
}

function isSafeZipParts(parts) {
  return parts.length > 0
    && parts[0] !== 'build'
    && parts[0] !== '__MACOSX'
    && parts.every((segment) => (
      segment !== '.'
      && segment !== '..'
      && !segment.startsWith('.')
      && !segment.includes('\\')
      && !segment.includes('\0')
    ));
}

function extractZipToProject(zipBuffer, targetDir) {
  let entries;
  try {
    entries = readZipEntries(zipBuffer);
  } catch (cause) {
    throw zipError(`Invalid ZIP archive: ${cause.message}`);
  }

  const fileEntries = entries.filter((entry) => !entry.name.endsWith('/'));
  const firstSegments = new Set();
  for (const entry of fileEntries) {
    const parts = zipEntryParts(entry.name);
    if (parts.length && parts[0] !== '__MACOSX' && !parts[0].startsWith('.')) {
      firstSegments.add(parts[0]);
    }
  }
  const stripRoot = firstSegments.size === 1
    && fileEntries.every((entry) => (
      entry.name.startsWith('__MACOSX')
      || entry.name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').includes('/')
    ));

  const allowedExtensions = new Set([...TEXT_EXTENSIONS, ...ASSET_MIME_TYPES.keys()]);
  let skipped = 0;
  let declaredTotalBytes = 0;
  for (const entry of fileEntries) {
    if (((entry.attrs >>> 16) & 0xf000) === 0xa000) {
      skipped += 1;
      continue;
    }

    const rawParts = zipEntryParts(entry.name);
    if (!isSafeZipParts(rawParts)) {
      skipped += 1;
      continue;
    }
    const parts = stripRoot && rawParts.length > 1 ? rawParts.slice(1) : rawParts;
    if (!isSafeZipParts(parts)) {
      skipped += 1;
      continue;
    }

    const extension = path.extname(parts.at(-1)).toLowerCase();
    if (!allowedExtensions.has(extension)) {
      skipped += 1;
      continue;
    }

    const target = path.resolve(targetDir, ...parts);
    const relative = path.relative(path.resolve(targetDir), target);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      skipped += 1;
      continue;
    }
    entry.target = target;

    if (Number.isFinite(entry.originalSize)) {
      declaredTotalBytes += entry.originalSize;
      if (declaredTotalBytes > MAX_ZIP_EXPANDED_BYTES) {
        throw zipError('ZIP expands beyond the 50 MB safety limit');
      }
    }
  }

  const extracted = [];
  let actualTotalBytes = 0;
  let extractionError = null;
  let entryIndex = 0;
  const unzip = new Unzip((file) => {
    const entry = entries[entryIndex];
    entryIndex += 1;
    if (!entry?.target) return;

    const chunks = [];
    let fileBytes = 0;
    file.ondata = (error, chunk, final) => {
      if (error) {
        extractionError = zipError(`Invalid ZIP entry "${entry.name}": ${error.message}`);
        file.terminate();
        return;
      }

      fileBytes += chunk.length;
      actualTotalBytes += chunk.length;
      if (actualTotalBytes > MAX_ZIP_EXPANDED_BYTES) {
        extractionError = zipError('ZIP expands beyond the 50 MB safety limit');
        file.terminate();
        return;
      }
      chunks.push(Buffer.from(chunk));
      if (final) {
        extracted.push({ target: entry.target, data: Buffer.concat(chunks, fileBytes) });
      }
    };
    try {
      file.start();
    } catch (cause) {
      extractionError = zipError(`Could not extract ZIP entry "${entry.name}": ${cause.message}`);
    }
  });
  unzip.register(UnzipPassThrough);
  unzip.register(UnzipInflate);
  try {
    unzip.push(zipBuffer, true);
  } catch (cause) {
    throw zipError(`Invalid ZIP archive: ${cause.message}`);
  }
  if (extractionError) throw extractionError;

  mkdirSync(targetDir, { recursive: true });
  for (const entry of extracted) {
    mkdirSync(path.dirname(entry.target), { recursive: true });
    writeFileSync(entry.target, entry.data);
  }
  return { uploaded: extracted.length, skipped };
}

function resolveFolder(projectDir, folderName) {
  if (typeof folderName !== 'string' || !folderName || folderName.includes('\0') || folderName.includes('\\') || folderName.startsWith('/')) {
    const error = new Error('Invalid folder name');
    error.statusCode = 400;
    throw error;
  }
  const normalized = folderName.replace(/\/+/g, '/').replace(/\/$/, '');
  if (!normalized || normalized.trim() !== normalized) {
    const error = new Error('Invalid folder name');
    error.statusCode = 400;
    throw error;
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) {
    const error = new Error('Invalid folder name');
    error.statusCode = 400;
    throw error;
  }
  if (segments[0] === 'build') {
    const error = new Error('build/ is managed by the compiler');
    error.statusCode = 400;
    throw error;
  }
  const dir = path.resolve(projectDir);
  const folderPath = path.resolve(dir, ...segments);
  const relative = path.relative(dir, folderPath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    const error = new Error('Invalid folder name');
    error.statusCode = 400;
    throw error;
  }
  return { name: segments.join('/'), path: folderPath };
}

function resolveFile(projectDir, fileName, { allowAssets = false } = {}) {
  const raw = fileName === null || fileName === undefined || fileName === '' ? 'main.tex' : fileName;
  if (typeof raw !== 'string' || raw.includes('\0') || raw.includes('\\') || raw.startsWith('/')) {
    const error = new Error('Invalid file name');
    error.statusCode = 400;
    throw error;
  }

  const normalized = raw.replace(/\/+/g, '/');
  if (normalized.trim() !== normalized || normalized.endsWith('/')) {
    const error = new Error('Invalid file name');
    error.statusCode = 400;
    throw error;
  }

  const segments = normalized.split('/');
  if (segments.length === 0 || segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) {
    const error = new Error('Invalid file name');
    error.statusCode = 400;
    throw error;
  }
  if (segments[0] === 'build') {
    const error = new Error('Files inside build/ are managed by the compiler');
    error.statusCode = 400;
    throw error;
  }

  const allowed = allowAssets
    ? (isAllowedTextFile(normalized) || isAllowedAssetFile(normalized))
    : isAllowedTextFile(normalized);
  if (!allowed) {
    const error = new Error(`Unsupported file type: ${fileExtension(normalized) || '(none)'}`);
    error.statusCode = 400;
    throw error;
  }

  const dir = path.resolve(projectDir);
  const filePath = path.resolve(dir, ...segments);
  const relative = path.relative(dir, filePath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    const error = new Error('Invalid file name');
    error.statusCode = 400;
    throw error;
  }

  return { name: segments.join('/'), path: filePath };
}

function validateProjectName(projectName) {
  if (
    typeof projectName !== 'string' ||
    projectName === '' ||
    projectName.trim() !== projectName ||
    projectName === '.' ||
    projectName === '..' ||
    projectName.startsWith('.') ||
    projectName.includes('\0') ||
    /[\\/]/.test(projectName)
  ) {
    const error = new Error('Invalid project name');
    error.statusCode = 400;
    throw error;
  }
}

function isRegularFile(filePath) {
  try {
    return lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isRealDirectory(dir) {
  try {
    return lstatSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function pathExists(filePath) {
  try {
    lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function getMtimeMs(filePath) {
  try {
    return lstatSync(filePath).mtimeMs;
  } catch {
    return null;
  }
}

function listProjectFiles(dir, baseDir = dir) {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (dir === baseDir && entry.name === 'build') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listProjectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      const rel = path.relative(baseDir, fullPath).split(path.sep).join('/');
      if (isAllowedTextFile(rel) || isAllowedAssetFile(rel)) {
        files.push(rel);
      }
    }
  }
  return files.sort((a, b) => {
    if (a === b) return 0;
    if (a === 'main.tex') return -1;
    if (b === 'main.tex') return 1;
    return a.localeCompare(b);
  });
}

function ensureProject(projectDir) {
  mkdirSync(projectDir, { recursive: true });
  const mainFile = path.join(projectDir, 'main.tex');
  if (!existsSync(mainFile)) {
    saveSource(projectDir, STARTER_SOURCE);
  }
  return mainFile;
}

const VALID_ENGINES = new Set(['pdflatex', 'xelatex', 'lualatex']);

function parseEngine(engine) {
  if (engine === undefined || engine === null || engine === '') return 'pdflatex';
  if (typeof engine !== 'string' || !VALID_ENGINES.has(engine)) {
    const error = new Error(`Invalid engine: ${engine}`);
    error.statusCode = 400;
    throw error;
  }
  return engine;
}

const MAX_HISTORY_SNAPSHOTS = 50;
const AUTO_SNAPSHOT_INTERVAL_MS = 30_000;
const HISTORY_ID_RE = /^[A-Za-z0-9_-]+$/;

function historyDirForFile(projectDir, relFile) {
  const safeKey = Buffer.from(relFile, 'utf8').toString('base64url');
  return path.join(projectDir, '.history', safeKey);
}

function listHistorySnapshots(projectDir, relFile) {
  const dir = historyDirForFile(projectDir, relFile);
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => {
      const id = entry.name.slice(0, -5);
      try {
        const data = JSON.parse(readFileSync(path.join(dir, entry.name), 'utf8'));
        return {
          id,
          createdAt: data.createdAt || '',
          label: data.label || '',
          size: typeof data.source === 'string' ? Buffer.byteLength(data.source, 'utf8') : 0,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return entries;
}

function writeHistorySnapshot(projectDir, relFile, source, { label = '', throttleMs = 0 } = {}) {
  const dir = historyDirForFile(projectDir, relFile);
  mkdirSync(dir, { recursive: true });

  if (throttleMs > 0) {
    const existing = listHistorySnapshots(projectDir, relFile);
    if (existing.length > 0) {
      const latestMs = Date.parse(existing[0].createdAt);
      if (Number.isFinite(latestMs) && Date.now() - latestMs < throttleMs) {
        return null;
      }
      try {
        const latestData = JSON.parse(readFileSync(path.join(dir, `${existing[0].id}.json`), 'utf8'));
        if (latestData.source === source) return null;
      } catch {
        // Proceed with writing snapshot.
      }
    }
  }

  const now = Date.now();
  const id = `${now}-${Math.random().toString(36).slice(2, 6)}`;
  const payload = {
    id,
    file: relFile,
    createdAt: new Date(now).toISOString(),
    label: String(label || '').trim().slice(0, 80),
    source,
  };
  writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(payload), 'utf8');

  const all = listHistorySnapshots(projectDir, relFile);
  if (all.length > MAX_HISTORY_SNAPSHOTS) {
    for (const stale of all.slice(MAX_HISTORY_SNAPSHOTS)) {
      rmSync(path.join(dir, `${stale.id}.json`), { force: true });
    }
  }
  return {
    id: payload.id,
    createdAt: payload.createdAt,
    label: payload.label,
    size: Buffer.byteLength(source, 'utf8'),
  };
}

function readHistorySnapshot(projectDir, relFile, id) {
  if (typeof id !== 'string' || !HISTORY_ID_RE.test(id)) {
    const error = new Error('Invalid snapshot id');
    error.statusCode = 400;
    throw error;
  }
  const filePath = path.join(historyDirForFile(projectDir, relFile), `${id}.json`);
  if (!isRegularFile(filePath)) return null;
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

const OUTLINE_COMMAND_RE = /\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/;
const OUTLINE_LABEL_RE = /\\label\s*\{([^}]+)\}/;
const OUTLINE_LEVELS = new Map([
  ['part', 0],
  ['chapter', 0],
  ['section', 1],
  ['subsection', 2],
  ['subsubsection', 3],
  ['paragraph', 4],
]);
const MAX_SEARCH_RESULTS = 200;

function searchProjectFiles(projectDir, query, caseSensitive = false) {
  const needle = caseSensitive ? query : query.toLowerCase();
  const results = [];
  for (const rel of listProjectFiles(projectDir)) {
    if (!isAllowedTextFile(rel)) continue;
    const fullPath = path.join(projectDir, rel);
    let content = '';
    try {
      content = readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      if (hay.includes(needle)) {
        results.push({
          file: rel,
          line: i + 1,
          text: lines[i].trim().slice(0, 180),
        });
        if (results.length >= MAX_SEARCH_RESULTS) return results;
      }
    }
  }
  return results;
}

function extractProjectOutline(projectDir) {
  const items = [];
  for (const rel of listProjectFiles(projectDir)) {
    if (!rel.endsWith('.tex')) continue;
    const fullPath = path.join(projectDir, rel);
    let content = '';
    try {
      content = readFileSync(fullPath, 'utf8');
    } catch {
      continue;
    }
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (trimmed.startsWith('%')) continue;
      const heading = OUTLINE_COMMAND_RE.exec(raw);
      if (heading) {
        items.push({
          file: rel,
          line: i + 1,
          kind: 'heading',
          command: heading[1],
          level: OUTLINE_LEVELS.get(heading[1]) ?? 1,
          title: heading[2].trim(),
        });
        continue;
      }
      const label = OUTLINE_LABEL_RE.exec(raw);
      if (label) {
        items.push({
          file: rel,
          line: i + 1,
          kind: 'label',
          command: 'label',
          level: 3,
          title: label[1].trim(),
        });
      }
    }
  }
  return items;
}

function parseSynctexOutput(stdout, projectDir) {
  const result = {};
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (key === 'Page') result.page = Number.parseInt(value, 10);
    else if (key === 'x') result.x = Number.parseFloat(value);
    else if (key === 'y') result.y = Number.parseFloat(value);
    else if (key === 'Line') result.line = Number.parseInt(value, 10);
    else if (key === 'Input') {
      const resolvedProject = path.resolve(projectDir);
      const resolvedInput = path.resolve(value);
      const relative = path.relative(resolvedProject, resolvedInput);
      result.file = relative && !relative.startsWith('..') && !path.isAbsolute(relative)
        ? relative.split(path.sep).join('/')
        : path.basename(value);
    }
  }
  return result;
}

function runSynctex(args, { cwd, env }) {
  return spawnSync('synctex', args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 5000,
  });
}

function checkEngineAvailable(engine, env) {
  const probe = spawnSync(engine, ['--version'], {
    env,
    stdio: 'ignore',
    timeout: 3000,
  });
  return !probe.error && probe.status === 0;
}

const WINDOWS_TEX_INSTALL_CMD =
  'winget install --id MiKTeX.MiKTeX -e';
const LINUX_TEX_INSTALL_CMD =
  'sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-pictures texlive-science texlive-publishers texlive-bibtex-extra texlive-lang-english texlive-xetex texlive-luatex';

function readAppVersion() {
  for (const candidate of [
    path.join(ROOT_DIR, 'VERSION'),
    path.join(ROOT_DIR, 'package.json'),
  ]) {
    try {
      const raw = readFileSync(candidate, 'utf8').trim();
      if (candidate.endsWith('VERSION') && raw) return raw;
      if (candidate.endsWith('package.json')) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.version === 'string' && parsed.version.trim()) {
          return parsed.version.trim();
        }
      }
    } catch {
      // Try next fallback.
    }
  }
  return '0.0.0';
}

function texInstallInfo(platform = process.platform) {
  if (platform === 'win32') {
    return {
      platform,
      canAutoInstall: true,
      installCommand: WINDOWS_TEX_INSTALL_CMD,
      includesNote:
        'Installs MiKTeX with automatic on-the-fly package & font install enabled (covers IEEEtran, acmart, algorithmic, fontawesome5, biblatex, and extra fonts). No Strawberry Perl or latexmk required.',
    };
  }
  return {
    platform,
    canAutoInstall: false,
    installCommand: LINUX_TEX_INSTALL_CMD,
    includesNote:
      'Includes pdfLaTeX/XeLaTeX/LuaLaTeX, extra fonts (fontawesome5, etc.), IEEE/ACM formats (IEEEtran, acmart), science/algorithms (algorithmic, siunitx), biblatex, and TikZ.',
  };
}

function runCommandAsync(command, args, { env, timeoutMs = 10 * 60_000, onOutput = null } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      env,
      windowsHide: false,
    });
    let output = '';
    let settled = false;

    const append = (chunk) => {
      output += chunk.toString('utf8');
      if (output.length > 50_000) {
        output = output.slice(-50_000);
      }
      if (typeof onOutput === 'function') {
        onOutput(output);
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      append(Buffer.from(`\ntexsmith: Command timed out after ${timeoutMs}ms.\n`));
      killProcessTree(child, 'SIGTERM');
      finish(124);
    }, timeoutMs);

    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status: status ?? 1, output: output.trim() });
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', (error) => {
      append(Buffer.from(`${error.message}\n`));
      finish(error.code === 'ENOENT' ? 127 : 1);
    });
    child.on('close', (code) => finish(code));
  });
}

async function runWindowsTexInstall(env, { onProgress = () => {} } = {}) {
  const outputs = [];
  const step = {
    label: 'Installing MiKTeX (1/2)... Do not close TeXsmith.',
    pkg: 'MiKTeX.MiKTeX',
    args: ['install', '--id', 'MiKTeX.MiKTeX', '-e', '--accept-package-agreements', '--accept-source-agreements'],
  };
  const header = `> winget ${step.args.join(' ')}\n`;
  onProgress({ step: step.label, output: header });
  const result = await runCommandAsync('winget', step.args, {
    env,
    onOutput: (chunk) => {
      onProgress({ step: step.label, output: `${header}${chunk}` });
    },
  });
  outputs.push(`${header}${result.output || '(no output)'}`);
  if (result.status !== 0) {
    return {
      ok: false,
      failedPackage: step.pkg,
      output: outputs.join('\n\n'),
    };
  }

  const findMiktexTool = (exeName) => {
    const candidates = [];
    if (env.LOCALAPPDATA) {
      candidates.push(path.join(env.LOCALAPPDATA, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64', `${exeName}.exe`));
    }
    if (env.ProgramFiles) {
      candidates.push(path.join(env.ProgramFiles, 'MiKTeX', 'miktex', 'bin', 'x64', `${exeName}.exe`));
    }
    return candidates.find((candidate) => existsSync(candidate)) || exeName;
  };

  // Enable silent on-the-fly installation for missing fonts, IEEEtran, algorithmic, etc.
  const autoStep = 'Enabling automatic package & font installation (2/2)...';
  onProgress({ step: autoStep, output: [...outputs, `> ${autoStep}`].join('\n\n') });
  const initexmfCmd = findMiktexTool('initexmf');
  const autoInstallResult = await runCommandAsync(
    initexmfCmd,
    ['--set-config-value', '[MPM]AutoInstall=1'],
    { env, timeoutMs: 30_000 },
  );
  if (autoInstallResult.status === 0) {
    outputs.push('> Enabled MiKTeX on-the-fly package & font auto-install (AutoInstall=1).');
  } else {
    outputs.push(
      `> Note: Could not configure MiKTeX AutoInstall automatically (${autoInstallResult.output || `exit ${autoInstallResult.status}`}).\n  After restarting, open MiKTeX Console -> Settings -> set "Install missing packages on-the-fly" to "Yes".`,
    );
  }

  return { ok: true, output: outputs.join('\n\n') };
}

function detectEngines(env) {
  return {
    pdflatex: checkEngineAvailable('pdflatex', env),
    xelatex: checkEngineAvailable('xelatex', env),
    lualatex: checkEngineAvailable('lualatex', env),
  };
}

const MANAGED_WINDOWS_DEPS = new Map([
  ['miktex', { id: 'miktex', name: 'MiKTeX', wingetId: 'MiKTeX.MiKTeX', description: 'Windows LaTeX distribution (bundles pdfLaTeX, XeLaTeX, LuaLaTeX, BibTeX, SyncTeX).' }],
  ['strawberry-perl', { id: 'strawberry-perl', name: 'Strawberry Perl (legacy)', wingetId: 'StrawberryPerl.StrawberryPerl', description: 'No longer required by TeXsmith. Safe to uninstall.' }],
  ['biber', { id: 'biber', name: 'Biber', miktexPkg: 'biber', description: 'Modern biblatex bibliography processor.' }],
  ['biblatex', { id: 'biblatex', name: 'biblatex', miktexPkg: 'biblatex', description: 'Flexible bibliography & citation package.' }],
  ['fontawesome5', { id: 'fontawesome5', name: 'FontAwesome 5', miktexPkg: 'fontawesome5', description: 'Icons used by modern resumes & CVs.' }],
  ['ieeetran', { id: 'ieeetran', name: 'IEEEtran', miktexPkg: 'ieeetran', description: 'IEEE conference & journal paper class.' }],
  ['acmart', { id: 'acmart', name: 'acmart', miktexPkg: 'acmart', description: 'ACM conference & journal paper class.' }],
  ['algorithms', { id: 'algorithms', name: 'algorithms', miktexPkg: 'algorithms', description: 'algorithmic & algorithm environments.' }],
  ['moderncv', { id: 'moderncv', name: 'moderncv', miktexPkg: 'moderncv', description: 'Modern curriculum vitae / resume class.' }],
  ['pgf', { id: 'pgf', name: 'TikZ / PGF', miktexPkg: 'pgf', description: 'Vector diagrams, charts & plots.' }],
  ['booktabs', { id: 'booktabs', name: 'booktabs', miktexPkg: 'booktabs', description: 'Publication-quality table rules.' }],
  ['geometry', { id: 'geometry', name: 'geometry', miktexPkg: 'geometry', description: 'Flexible page margins & layout.' }],
  ['hyperref', { id: 'hyperref', name: 'hyperref', miktexPkg: 'hyperref', description: 'Clickable links, PDF bookmarks & TOC.' }],
  ['enumitem', { id: 'enumitem', name: 'enumitem', miktexPkg: 'enumitem', description: 'Customizable bullet & numbered lists.' }],
  ['titlesec', { id: 'titlesec', name: 'titlesec', miktexPkg: 'titlesec', description: 'Custom section & chapter headings.' }],
  ['siunitx', { id: 'siunitx', name: 'siunitx', miktexPkg: 'siunitx', description: 'SI units & aligned numeric tables.' }],
  ['tcolorbox', { id: 'tcolorbox', name: 'tcolorbox', miktexPkg: 'tcolorbox', description: 'Colored callout boxes & frames.' }],
  ['cleveref', { id: 'cleveref', name: 'cleveref', miktexPkg: 'cleveref', description: 'Smart automatic cross-references (\\cref).' }],
  ['pgfplots', { id: 'pgfplots', name: 'pgfplots', miktexPkg: 'pgfplots', description: 'High-quality 2D/3D plots & graphs.' }],
  ['listings', { id: 'listings', name: 'listings', miktexPkg: 'listings', description: 'Syntax-formatted source code blocks.' }],
]);

function findMiktexTool(exeName, env) {
  const candidates = [];
  if (env.LOCALAPPDATA) {
    candidates.push(path.join(env.LOCALAPPDATA, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64', `${exeName}.exe`));
  }
  if (env.ProgramFiles) {
    candidates.push(path.join(env.ProgramFiles, 'MiKTeX', 'miktex', 'bin', 'x64', `${exeName}.exe`));
  }
  return candidates.find((candidate) => existsSync(candidate)) || exeName;
}

function checkToolAvailable(tool, env, args = ['--version']) {
  const probe = spawnSync(tool, args, {
    env,
    stdio: 'ignore',
    timeout: 3000,
    windowsHide: true,
  });
  return !probe.error && probe.status === 0;
}

function detectWindowsPackageInstalled(id, env) {
  if (process.platform !== 'win32') return false;
  if (id === 'miktex') {
    const paths = [];
    if (env.LOCALAPPDATA) paths.push(path.join(env.LOCALAPPDATA, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64', 'miktex.exe'));
    if (env.ProgramFiles) paths.push(path.join(env.ProgramFiles, 'MiKTeX', 'miktex', 'bin', 'x64', 'miktex.exe'));
    return paths.some((p) => existsSync(p)) || checkToolAvailable('pdflatex', env);
  }
  if (id === 'strawberry-perl') {
    return existsSync('C:\\Strawberry\\perl\\bin\\perl.exe') || checkToolAvailable('perl', env, ['-v']);
  }
  return false;
}

function checkMiktexPackageInstalled(pkgName, env) {
  if (process.platform !== 'win32') return false;
  const kpse = findMiktexTool('kpsewhich', env);
  const probeFiles = {
    biblatex: 'biblatex.sty',
    fontawesome5: 'fontawesome5.sty',
    ieeetran: 'IEEEtran.cls',
    acmart: 'acmart.cls',
    algorithms: 'algorithmic.sty',
    moderncv: 'moderncv.cls',
    pgf: 'tikz.sty',
    booktabs: 'booktabs.sty',
    geometry: 'geometry.sty',
    hyperref: 'hyperref.sty',
    enumitem: 'enumitem.sty',
    titlesec: 'titlesec.sty',
    siunitx: 'siunitx.sty',
    tcolorbox: 'tcolorbox.sty',
    cleveref: 'cleveref.sty',
    pgfplots: 'pgfplots.sty',
    listings: 'listings.sty',
  };
  const file = probeFiles[pkgName];
  if (!file) return false;
  const probe = spawnSync(kpse, [file], { env, encoding: 'utf8', timeout: 3000, windowsHide: true });
  return !probe.error && probe.status === 0 && Boolean(probe.stdout?.trim());
}

function detectDependencies(env) {
  const isWin = process.platform === 'win32';
  const miktexPresent = isWin && detectWindowsPackageInstalled('miktex', env);
  const tools = [
    { id: 'pdflatex', name: 'pdfLaTeX', description: 'Standard LaTeX compiler engine (bundled in MiKTeX)', installed: checkEngineAvailable('pdflatex', env), canManage: false, installVia: isWin ? 'miktex' : null },
    { id: 'xelatex', name: 'XeLaTeX', description: 'Unicode & system-font engine (UI default, bundled in MiKTeX)', installed: checkEngineAvailable('xelatex', env), canManage: false, installVia: isWin ? 'miktex' : null },
    { id: 'lualatex', name: 'LuaLaTeX', description: 'Modern Lua-powered LaTeX engine (bundled in MiKTeX)', installed: checkEngineAvailable('lualatex', env), canManage: false, installVia: isWin ? 'miktex' : null },
    { id: 'bibtex', name: 'BibTeX', description: 'Classic bibliography processor (bundled in MiKTeX)', installed: checkToolAvailable('bibtex', env, ['--version']), canManage: false, installVia: isWin ? 'miktex' : null },
    { id: 'biber', name: 'Biber', description: 'Modern biblatex bibliography processor', installed: checkToolAvailable('biber', env, ['--version']), canManage: isWin && miktexPresent },
    { id: 'synctex', name: 'SyncTeX', description: 'Editor ↔ PDF jump support (bundled in MiKTeX)', installed: checkToolAvailable('synctex', env, ['--version']) || checkToolAvailable('synctex', env, ['help']), canManage: false, installVia: isWin ? 'miktex' : null },
  ];

  const managed = [];
  if (isWin) {
    for (const dep of MANAGED_WINDOWS_DEPS.values()) {
      if (dep.wingetId) {
        managed.push({
          id: dep.id,
          name: dep.name,
          description: dep.description,
          wingetId: dep.wingetId,
          installed: detectWindowsPackageInstalled(dep.id, env),
          canManage: true,
        });
      } else if (dep.miktexPkg && dep.id !== 'biber') {
        managed.push({
          id: dep.id,
          name: dep.name,
          description: dep.description,
          installed: miktexPresent ? checkMiktexPackageInstalled(dep.miktexPkg, env) : false,
          canManage: miktexPresent,
        });
      }
    }
  }
  return { tools, managed };
}

async function runWindowsDependencyAction(dep, action, env, { onProgress = () => {} } = {}) {
  const outputs = [];
  const runStep = async (stepLabel, cmd, args) => {
    const header = `> ${cmd} ${args.join(' ')}\n`;
    onProgress({ step: stepLabel, output: [...outputs, header].join('\n\n') });
    const res = await runCommandAsync(cmd, args, {
      env,
      onOutput: (chunk) => {
        onProgress({ step: stepLabel, output: [...outputs, `${header}${chunk}`].join('\n\n') });
      },
    });
    outputs.push(`${header}${res.output || '(no output)'}`);
    return res;
  };

  if (dep.miktexPkg) {
    const miktexCmd = findMiktexTool('miktex', env);
    if (action === 'uninstall' || action === 'reinstall') {
      const label = action === 'reinstall' ? `Removing ${dep.name} (1/2)...` : `Removing ${dep.name}...`;
      const res = await runStep(label, miktexCmd, ['packages', 'remove', dep.miktexPkg]);
      if (action === 'uninstall') {
        return { ok: res.status === 0, output: outputs.join('\n\n') };
      }
      if (res.status !== 0) {
        outputs.push('> Note: Remove reported a non-zero exit; continuing with install.');
      }
    }
    if (action === 'install' || action === 'reinstall') {
      const label = action === 'reinstall' ? `Installing ${dep.name} (2/2)...` : `Installing ${dep.name}...`;
      const res = await runStep(label, miktexCmd, ['packages', 'install', dep.miktexPkg]);
      return { ok: res.status === 0, output: outputs.join('\n\n') };
    }
    return { ok: false, output: `Unsupported action: ${action}` };
  }

  if (action === 'uninstall' || action === 'reinstall') {
    const label = action === 'reinstall' ? `Uninstalling ${dep.name} (1/2)...` : `Uninstalling ${dep.name}...`;
    const res = await runStep(label, 'winget', ['uninstall', '--id', dep.wingetId, '-e', '--accept-source-agreements']);
    if (action === 'uninstall') {
      return { ok: res.status === 0, output: outputs.join('\n\n') };
    }
    if (res.status !== 0) {
      outputs.push('> Note: Uninstall reported a non-zero exit; continuing with install.');
    }
  }

  if (action === 'install' || action === 'reinstall') {
    if (dep.id === 'miktex') {
      const res = await runWindowsTexInstall(env, {
        onProgress: ({ step, output }) => {
          onProgress({ step, output: [...outputs, output].filter(Boolean).join('\n\n') });
        },
      });
      return { ok: res.ok, output: [...outputs, res.output].filter(Boolean).join('\n\n') };
    }
    const label = action === 'reinstall' ? `Installing ${dep.name} (2/2)...` : `Installing ${dep.name}...`;
    const res = await runStep(label, 'winget', ['install', '--id', dep.wingetId, '-e', '--accept-package-agreements', '--accept-source-agreements']);
    return { ok: res.status === 0, output: outputs.join('\n\n') };
  }

  return { ok: false, output: `Unsupported action: ${action}` };
}

function parseTimeoutMs(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_COMPILE_TIMEOUT_MS;
}

function buildJobName(entry = 'main.tex') {
  return path.basename(entry || 'main.tex', '.tex');
}

function buildOutputPaths(projectDir, entry = 'main.tex') {
  const job = buildJobName(entry);
  const buildDir = path.join(projectDir, 'build');
  return {
    job,
    pdfPath: path.join(buildDir, `${job}.pdf`),
    logPath: path.join(buildDir, `${job}.log`),
    synctexPath: path.join(buildDir, `${job}.synctex.gz`),
  };
}

function resolveProjectEntry(projectDir, requestedEntry, fallbackFile = null) {
  if (requestedEntry) {
    return resolveFile(projectDir, requestedEntry).name;
  }
  const mainPath = path.join(projectDir, 'main.tex');
  if (isRegularFile(mainPath)) return 'main.tex';
  if (fallbackFile && fallbackFile.endsWith('.tex') && isRegularFile(path.join(projectDir, fallbackFile))) {
    return fallbackFile;
  }
  const firstTex = listProjectFiles(projectDir).find((file) => file.endsWith('.tex'));
  return firstTex || 'main.tex';
}

function collectProjectDiagnostics(projectDir, output, entry = 'main.tex') {
  const { logPath } = buildOutputPaths(projectDir, entry);
  let logText = '';
  if (existsSync(logPath)) {
    try {
      logText = readFileSync(logPath, 'utf8');
    } catch {
      logText = '';
    }
  }
  const merged = [output, logText].filter(Boolean).join('\n');
  return parseDiagnostics(merged, { projectDir });
}

function safeDownloadFilename(projectName) {
  const safe = String(projectName || 'main').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return `${safe || 'main'}.pdf`;
}

function killProcessTree(child, signal) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      windowsHide: true,
    });
    if (!result.error && result.status === 0) return;
  }
  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall through to direct child kill.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Process already exited.
  }
}

function runTexbuild({ projectDir, texbuildPath, env, args = [], timeoutMs = DEFAULT_COMPILE_TIMEOUT_MS, onOutput = null }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(process.execPath, [texbuildPath, projectDir, ...args], {
      cwd: ROOT_DIR,
      env,
      detached: process.platform !== 'win32',
    });
    activeTexbuildChildren.add(child);
    let output = '';
    let settled = false;
    let timedOut = false;

    const append = (chunk) => {
      output += chunk.toString('utf8');
      if (output.length > MAX_OUTPUT_CHARS) {
        output = output.slice(-MAX_OUTPUT_CHARS);
      }
      if (typeof onOutput === 'function') {
        onOutput(output);
      }
    };

    const timer = timeoutMs > 0
      ? setTimeout(() => {
        if (settled) return;
        timedOut = true;
        append(Buffer.from(`\ntexsmith: Compile timed out after ${timeoutMs}ms.\n`));
        killProcessTree(child, 'SIGTERM');
        setTimeout(() => {
          if (!settled) killProcessTree(child, 'SIGKILL');
        }, 1000).unref();
      }, timeoutMs)
      : null;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      activeTexbuildChildren.delete(child);
      if (timer) clearTimeout(timer);
      resolve({
        ok,
        timedOut,
        output: output.trim(),
        durationMs: Date.now() - startedAt,
      });
    };

    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (error) => {
      append(Buffer.from(`${error.message}\n`));
      finish(false);
    });
    child.on('close', (code) => finish(!timedOut && code === 0));
  });
}

export function createUiServer({
  projectsDir = defaultProjectsDir(),
  projectDir = process.env.TEXSMITH_PROJECT_DIR || path.join(projectsDir, 'main'),
  texbuildPath = path.join(ROOT_DIR, 'texbuild'),
  uiDir = path.join(ROOT_DIR, 'ui'),
  pdfjsDir = PDFJS_DIR,
  env = process.env,
  compileTimeoutMs = parseTimeoutMs(env.TEXSMITH_COMPILE_TIMEOUT_MS),
  onRestart = null,
} = {}) {
  const resolvedProjectsDir = path.resolve(projectsDir);
  const resolvedProjectDir = path.resolve(projectDir);
  const resolvedTexbuildPath = path.resolve(texbuildPath);
  const resolvedUiDir = path.resolve(uiDir);
  const resolvedPdfjsDir = path.resolve(pdfjsDir);
  const defaultProjectName = path.basename(resolvedProjectDir);
  let compiling = false;
  let liveCompileOutput = '';
  let liveCompileStartedAt = 0;
  let installingTex = false;
  let texInstallState = {
    running: false,
    ok: null,
    step: '',
    output: '',
    error: null,
    needsRestart: false,
  };

  function projectLabel(dir) {
    const relative = path.relative(ROOT_DIR, dir);
    return relative && !relative.startsWith('..') ? relative : dir;
  }

  function resolveProjectDir(projectName) {
    validateProjectName(projectName);
    const dir = path.resolve(resolvedProjectsDir, projectName);
    if (path.dirname(dir) !== resolvedProjectsDir) {
      const error = new Error('Invalid project name');
      error.statusCode = 400;
      throw error;
    }
    return dir;
  }

  function resolveProject(projectName) {
    if (projectName === null || projectName === undefined || projectName === '') {
      return { name: defaultProjectName, dir: resolvedProjectDir };
    }
    return { name: projectName, dir: resolveProjectDir(projectName) };
  }

  function listProjects() {
    mkdirSync(resolvedProjectsDir, { recursive: true });
    const readProjects = () => readdirSync(resolvedProjectsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => {
        const dir = path.join(resolvedProjectsDir, entry.name);
        return {
          name: entry.name,
          label: projectLabel(dir),
          files: listProjectFiles(dir),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    let projects = readProjects();
    if (path.dirname(resolvedProjectDir) === resolvedProjectsDir) {
      const hasDefault = projects.some((project) => project.name === defaultProjectName);
      if (projects.length === 0 || (hasDefault && !existsSync(path.join(resolvedProjectDir, 'main.tex')))) {
        ensureProject(resolvedProjectDir);
        projects = readProjects();
      }
    }
    return projects;
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const { pathname } = url;
    const method = req.method ?? 'GET';

    if (method === 'GET' && pathname === '/vendor/codemirror.mjs') {
      const filePath = path.join(resolvedUiDir, 'vendor', 'codemirror.mjs');
      if (!existsSync(filePath)) {
        sendJson(res, 503, { ok: false, error: 'Editor bundle is missing. Run npm run build:editor.' });
        return;
      }
      sendFile(res, filePath, 'text/javascript; charset=utf-8');
      return;
    }

    if (method === 'GET' && VENDOR_FILES.has(pathname)) {
      const entry = VENDOR_FILES.get(pathname);
      const filePath = path.join(resolvedPdfjsDir, entry.file);
      if (!existsSync(filePath)) {
        sendJson(res, 503, { ok: false, error: 'PDF.js is not installed. Run npm install.' });
        return;
      }
      sendFile(res, filePath, entry.type);
      return;
    }

    if (method === 'GET' && STATIC_FILES.has(pathname)) {
      const entry = STATIC_FILES.get(pathname);
      sendFile(res, path.join(resolvedUiDir, entry.file), entry.type);
      return;
    }

    if (method === 'GET' && pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/api/version' && method === 'GET') {
      sendJson(res, 200, { ok: true, version: readAppVersion() });
      return;
    }

    if (pathname === '/api/engines' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        engines: detectEngines(env),
        ...texInstallInfo(process.platform),
      });
      return;
    }

    if (pathname === '/api/dependencies' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        ...texInstallInfo(process.platform),
        ...detectDependencies(env),
        busy: installingTex,
      });
      return;
    }

    if (pathname === '/api/dependencies/action' && method === 'POST') {
      const info = texInstallInfo(process.platform);
      if (!info.canAutoInstall) {
        sendJson(res, 501, {
          ok: false,
          error: 'Managing packages from the UI is only supported on Windows.',
          installCommand: info.installCommand,
        });
        return;
      }
      const body = await readJsonBody(req);
      const dep = MANAGED_WINDOWS_DEPS.get(String(body.id || ''));
      const action = String(body.action || '');
      if (!dep || !new Set(['install', 'reinstall', 'uninstall']).has(action)) {
        sendJson(res, 400, { ok: false, error: 'Invalid dependency id or action.' });
        return;
      }
      if (installingTex) {
        sendJson(res, 409, { ok: false, error: 'Another dependency operation is already running.' });
        return;
      }
      installingTex = true;
      texInstallState = {
        running: true,
        ok: null,
        step: `Starting ${action} for ${dep.name}...`,
        output: '',
        error: null,
        needsRestart: false,
      };
      sendJson(res, 202, { ok: true, started: true, ...texInstallState });

      runWindowsDependencyAction(dep, action, env, {
        onProgress: ({ step, output }) => {
          texInstallState.step = step;
          texInstallState.output = output;
        },
      })
        .then((result) => {
          texInstallState = {
            running: false,
            ok: result.ok,
            step: result.ok ? `${dep.name} ${action} finished.` : `${dep.name} ${action} failed.`,
            output: result.output,
            error: result.ok ? null : `${dep.name} ${action} failed. Check the log below.`,
            needsRestart: result.ok,
          };
        })
        .catch((error) => {
          texInstallState = {
            running: false,
            ok: false,
            step: `${dep.name} ${action} failed.`,
            output: texInstallState.output,
            error: error.message || 'Dependency action failed unexpectedly.',
            needsRestart: false,
          };
        })
        .finally(() => {
          installingTex = false;
        });
      return;
    }

    if (pathname === '/api/install-tex/status' && method === 'GET') {
      const payload = { ...texInstallState };
      if (!texInstallState.running) {
        payload.engines = detectEngines(env);
      }
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/install-tex' && method === 'POST') {
      const info = texInstallInfo(process.platform);
      if (!info.canAutoInstall) {
        sendJson(res, 501, {
          ok: false,
          error: 'Automatic install is only supported on Windows. Run the command manually.',
          installCommand: info.installCommand,
        });
        return;
      }
      if (installingTex) {
        sendJson(res, 409, { ok: false, error: 'A LaTeX installation is already running.' });
        return;
      }
      installingTex = true;
      texInstallState = {
        running: true,
        ok: null,
        step: 'Starting MiKTeX installer...',
        output: '',
        error: null,
        needsRestart: false,
      };
      sendJson(res, 202, { ok: true, started: true, ...texInstallState });

      runWindowsTexInstall(env, {
        onProgress: ({ step, output }) => {
          texInstallState.step = step;
          texInstallState.output = output;
        },
      })
        .then((result) => {
          const engines = detectEngines(env);
          const hasAnyEngine = Boolean(engines.pdflatex || engines.xelatex || engines.lualatex);
          texInstallState = {
            running: false,
            ok: result.ok,
            step: result.ok ? 'Finished!' : 'Installation failed',
            output: result.output,
            error: result.ok
              ? null
              : `Failed while installing ${result.failedPackage}. You can run the command manually in PowerShell.`,
            needsRestart: result.ok && !hasAnyEngine,
          };
        })
        .catch((error) => {
          texInstallState = {
            running: false,
            ok: false,
            step: 'Installation failed',
            output: texInstallState.output,
            error: error.message || 'Installer failed unexpectedly.',
            needsRestart: false,
          };
        })
        .finally(() => {
          installingTex = false;
        });
      return;
    }

    if (pathname === '/api/projects' && method === 'GET') {
      const projects = listProjects();
      const defaultProject = projects.some((project) => project.name === defaultProjectName)
        ? defaultProjectName
        : projects[0]?.name || defaultProjectName;
      sendJson(res, 200, { projects, defaultProject });
      return;
    }

    if (pathname === '/api/projects' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = body.name;
      const dir = resolveProjectDir(name);
      mkdirSync(resolvedProjectsDir, { recursive: true });
      if (pathExists(dir)) {
        sendJson(res, 409, { ok: false, error: `Project already exists: ${name}` });
        return;
      }
      try {
        mkdirSync(dir);
      } catch (error) {
        if (error.code === 'EEXIST') {
          sendJson(res, 409, { ok: false, error: `Project already exists: ${name}` });
          return;
        }
        throw error;
      }
      if (!body.empty) {
        ensureProject(dir);
      }
      sendJson(res, 201, {
        ok: true,
        project: {
          name,
          label: projectLabel(dir),
          files: listProjectFiles(dir),
        },
      });
      return;
    }

    if (pathname === '/api/project' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      let file = resolveFile(project.dir, url.searchParams.get('file'));
      if (file.name === 'main.tex') {
        file = { name: 'main.tex', path: ensureProject(project.dir) };
      } else if (!isRegularFile(file.path)) {
        sendJson(res, 404, { ok: false, error: `File not found: ${file.name}` });
        return;
      }
      const entry = resolveProjectEntry(project.dir, url.searchParams.get('entry'), file.name);
      sendJson(res, 200, {
        name: project.name,
        label: projectLabel(project.dir),
        file: file.name,
        entry,
        source: readFileSync(file.path, 'utf8'),
        mtimeMs: getMtimeMs(file.path),
        hasPdf: existsSync(buildOutputPaths(project.dir, entry).pdfPath),
      });
      return;
    }

    if (pathname === '/api/project' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const project = resolveProject(url.searchParams.get('project'));
      const file = resolveFile(project.dir, url.searchParams.get('file'));
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }
      const body = await readJsonBody(req);
      const source = body.source === undefined ? '' : body.source;
      validateSource(source);
      if (pathExists(file.path)) {
        sendJson(res, 409, { ok: false, error: `File already exists: ${file.name}` });
        return;
      }
      try {
        mkdirSync(path.dirname(file.path), { recursive: true });
        writeFileSync(file.path, source, { encoding: 'utf8', flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') {
          sendJson(res, 409, { ok: false, error: `File already exists: ${file.name}` });
          return;
        }
        throw error;
      }
      sendJson(res, 201, { ok: true, name: project.name, file: file.name, mtimeMs: getMtimeMs(file.path) });
      return;
    }

    if (pathname === '/api/project' && method === 'PUT') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const project = resolveProject(url.searchParams.get('project'));
      const file = resolveFile(project.dir, url.searchParams.get('file'));
      const body = await readJsonBody(req);
      validateSource(body.source);
      if (body.expectedMtimeMs !== undefined && body.expectedMtimeMs !== null) {
        const currentMtime = getMtimeMs(file.path);
        if (currentMtime !== null && Math.abs(currentMtime - Number(body.expectedMtimeMs)) > 1) {
          sendJson(res, 409, {
            ok: false,
            error: `File was modified on disk: ${file.name}`,
            conflict: true,
            mtimeMs: currentMtime,
          });
          return;
        }
      }
      if (isRegularFile(file.path)) {
        try {
          const previousSource = readFileSync(file.path, 'utf8');
          if (previousSource !== body.source) {
            writeHistorySnapshot(project.dir, file.name, previousSource, {
              label: 'Auto-snapshot',
              throttleMs: AUTO_SNAPSHOT_INTERVAL_MS,
            });
          }
        } catch {
          // Best-effort snapshot; do not block save.
        }
      }
      saveSource(project.dir, body.source, file.name);
      sendJson(res, 200, { ok: true, name: project.name, file: file.name, mtimeMs: getMtimeMs(file.path) });
      return;
    }

    if (pathname === '/api/asset' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      const file = resolveFile(project.dir, url.searchParams.get('file'), { allowAssets: true });
      if (!isRegularFile(file.path)) {
        sendJson(res, 404, { ok: false, error: `File not found: ${file.name}` });
        return;
      }
      const ext = fileExtension(file.name);
      const contentType = ASSET_MIME_TYPES.get(ext) || 'text/plain; charset=utf-8';
      sendFile(res, file.path, contentType);
      return;
    }

    if (pathname === '/api/asset' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const project = resolveProject(url.searchParams.get('project'));
      const file = resolveFile(project.dir, url.searchParams.get('file'), { allowAssets: true });
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }
      const data = await readRawBody(req, MAX_ASSET_BYTES);
      if (pathExists(file.path)) {
        sendJson(res, 409, { ok: false, error: `File already exists: ${file.name}` });
        return;
      }
      try {
        mkdirSync(path.dirname(file.path), { recursive: true });
        writeFileSync(file.path, data, { flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') {
          sendJson(res, 409, { ok: false, error: `File already exists: ${file.name}` });
          return;
        }
        throw error;
      }
      sendJson(res, 201, { ok: true, name: project.name, file: file.name, size: data.length });
      return;
    }

    if (pathname === '/api/import-zip' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const rawName = (url.searchParams.get('project') ?? '').trim();
      const dir = resolveProjectDir(rawName);
      mkdirSync(resolvedProjectsDir, { recursive: true });
      if (pathExists(dir)) {
        sendJson(res, 409, { ok: false, error: `Project already exists: ${rawName}` });
        return;
      }
      const zipBuffer = await readRawBody(req, MAX_ZIP_BYTES);
      if (!zipBuffer.length) {
        sendJson(res, 400, { ok: false, error: 'Empty ZIP file' });
        return;
      }
      let summary;
      try {
        summary = extractZipToProject(zipBuffer, dir);
      } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
      const files = listProjectFiles(dir);
      if (!files.length) {
        rmSync(dir, { recursive: true, force: true });
        sendJson(res, 400, { ok: false, error: 'No supported LaTeX or asset files found in ZIP.' });
        return;
      }
      sendJson(res, 201, {
        ok: true,
        project: {
          name: rawName,
          label: projectLabel(dir),
          files,
        },
        uploaded: summary.uploaded,
        skipped: summary.skipped,
      });
      return;
    }

    if (pathname === '/api/folder' && method === 'DELETE') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const project = resolveProject(url.searchParams.get('project'));
      const folder = resolveFolder(project.dir, url.searchParams.get('folder'));
      if (!isRealDirectory(folder.path)) {
        sendJson(res, 404, { ok: false, error: `Folder not found: ${folder.name}` });
        return;
      }
      const allTex = listProjectFiles(project.dir).filter((f) => f.endsWith('.tex'));
      const remainingTex = allTex.filter((f) => !f.startsWith(`${folder.name}/`));
      if (allTex.length > 0 && remainingTex.length === 0) {
        sendJson(res, 400, { ok: false, error: 'Cannot delete the folder containing the last .tex file' });
        return;
      }
      rmSync(folder.path, { recursive: true, force: true });
      sendJson(res, 200, { ok: true, name: project.name, folder: folder.name });
      return;
    }

    if (pathname === '/api/rename-folder' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const body = await readJsonBody(req);
      const project = resolveProject(body.project);
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }
      const srcFolder = resolveFolder(project.dir, body.folder);
      const dstFolder = resolveFolder(project.dir, body.newFolder);
      if (!isRealDirectory(srcFolder.path)) {
        sendJson(res, 404, { ok: false, error: `Folder not found: ${srcFolder.name}` });
        return;
      }
      if (srcFolder.name === dstFolder.name) {
        sendJson(res, 200, { ok: true, name: project.name, folder: dstFolder.name });
        return;
      }
      if (dstFolder.name.startsWith(`${srcFolder.name}/`)) {
        sendJson(res, 400, { ok: false, error: 'Cannot move a folder into itself' });
        return;
      }
      if (pathExists(dstFolder.path)) {
        sendJson(res, 409, { ok: false, error: `Folder already exists: ${dstFolder.name}` });
        return;
      }
      mkdirSync(path.dirname(dstFolder.path), { recursive: true });
      renameSync(srcFolder.path, dstFolder.path);
      sendJson(res, 200, { ok: true, name: project.name, folder: dstFolder.name, previousFolder: srcFolder.name });
      return;
    }

    if (pathname === '/api/rename' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const body = await readJsonBody(req);
      const project = resolveProject(body.project);
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }

      if (body.file === undefined || body.file === null || body.file === '') {
        const newName = body.newName;
        const nextDir = resolveProjectDir(newName);
        if (newName === project.name) {
          sendJson(res, 200, { ok: true, name: newName });
          return;
        }
        if (pathExists(nextDir)) {
          sendJson(res, 409, { ok: false, error: `Project already exists: ${newName}` });
          return;
        }
        renameSync(project.dir, nextDir);
        sendJson(res, 200, { ok: true, name: newName, previousName: project.name, label: projectLabel(nextDir) });
        return;
      }

      const sourceFile = resolveFile(project.dir, body.file, { allowAssets: true });
      const targetFile = resolveFile(project.dir, body.newFile, { allowAssets: true });
      if (sourceFile.name === 'main.tex') {
        sendJson(res, 400, { ok: false, error: 'Cannot rename main.tex' });
        return;
      }
      if (!isRegularFile(sourceFile.path)) {
        sendJson(res, 404, { ok: false, error: `File not found: ${sourceFile.name}` });
        return;
      }
      if (sourceFile.name === targetFile.name) {
        sendJson(res, 200, { ok: true, name: project.name, file: targetFile.name });
        return;
      }
      if (pathExists(targetFile.path)) {
        sendJson(res, 409, { ok: false, error: `File already exists: ${targetFile.name}` });
        return;
      }
      mkdirSync(path.dirname(targetFile.path), { recursive: true });
      renameSync(sourceFile.path, targetFile.path);
      sendJson(res, 200, { ok: true, name: project.name, file: targetFile.name, previousFile: sourceFile.name });
      return;
    }

    if (pathname === '/api/project' && method === 'DELETE') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const projectName = url.searchParams.get('project');
      if (!projectName) {
        sendJson(res, 400, { ok: false, error: 'Project name is required' });
        return;
      }
      const project = resolveProject(projectName);
      if (!url.searchParams.has('file')) {
        if (!isRealDirectory(project.dir)) {
          sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
          return;
        }
        if (listProjects().length <= 1) {
          sendJson(res, 400, { ok: false, error: 'Cannot delete the last project' });
          return;
        }
        rmSync(project.dir, { recursive: true, force: true });
        sendJson(res, 200, { ok: true, name: project.name });
        return;
      }

      const file = resolveFile(project.dir, url.searchParams.get('file'), { allowAssets: true });
      if (file.name.endsWith('.tex')) {
        const texFiles = listProjectFiles(project.dir).filter((name) => name.endsWith('.tex'));
        if (texFiles.length <= 1 && texFiles[0] === file.name) {
          sendJson(res, 400, { ok: false, error: 'Cannot delete the last .tex file in a project' });
          return;
        }
      }
      if (!isRegularFile(file.path)) {
        sendJson(res, 404, { ok: false, error: `File not found: ${file.name}` });
        return;
      }
      rmSync(file.path, { force: true });
      sendJson(res, 200, { ok: true, name: project.name, file: file.name });
      return;
    }

    if (pathname === '/api/compile/status' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        compiling,
        output: liveCompileOutput,
        elapsedMs: compiling && liveCompileStartedAt > 0 ? Date.now() - liveCompileStartedAt : 0,
      });
      return;
    }

    if (pathname === '/api/compile' && method === 'POST') {
      if (compiling) {
        const message = 'A compile is already running.';
        sendJson(res, 409, { ok: false, error: message, output: message });
        return;
      }

      compiling = true;
      liveCompileOutput = '';
      liveCompileStartedAt = Date.now();
      try {
        const body = await readJsonBody(req);
        const project = resolveProject(body.project);
        const file = resolveFile(project.dir, body.file);
        if (body.source !== undefined) {
          validateSource(body.source);
          saveSource(project.dir, body.source, file.name);
        }
        const entry = resolveProjectEntry(project.dir, body.entry, file.name);
        if (!isRegularFile(path.join(project.dir, entry))) {
          ensureProject(project.dir);
        }

        const engine = parseEngine(body.engine);
        const args = [];
        if (entry !== 'main.tex') args.push('--entry', entry);
        if (engine !== 'pdflatex') args.push('--engine', engine);
        const result = await runTexbuild({
          projectDir: project.dir,
          texbuildPath: resolvedTexbuildPath,
          env,
          args,
          timeoutMs: compileTimeoutMs,
          onOutput: (text) => {
            liveCompileOutput = text;
          },
        });
        const diagnostics = result.timedOut
          ? [{ severity: 'error', file: null, line: null, message: `Compile timed out after ${compileTimeoutMs}ms.`, excerpt: '' }]
          : collectProjectDiagnostics(project.dir, result.output, entry);
        sendJson(res, 200, {
          ...result,
          diagnostics,
          name: project.name,
          file: file.name,
          entry,
          hasPdf: existsSync(buildOutputPaths(project.dir, entry).pdfPath),
        });
      } finally {
        compiling = false;
      }
      return;
    }

    if (pathname === '/api/clean' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const body = await readJsonBody(req);
      const project = resolveProject(body.project);
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }
      const result = await runTexbuild({
        projectDir: project.dir,
        texbuildPath: resolvedTexbuildPath,
        env,
        args: ['--clean'],
        timeoutMs: compileTimeoutMs,
      });
      sendJson(res, result.ok ? 200 : 500, {
        ok: result.ok,
        output: result.output,
        name: project.name,
        hasPdf: existsSync(path.join(project.dir, 'build', 'main.pdf')),
      });
      return;
    }

    if (pathname === '/api/history' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      const file = resolveFile(project.dir, url.searchParams.get('file'));
      const id = url.searchParams.get('id');
      if (id) {
        const snapshot = readHistorySnapshot(project.dir, file.name, id);
        if (!snapshot) {
          sendJson(res, 404, { ok: false, error: 'Snapshot not found' });
          return;
        }
        sendJson(res, 200, { ok: true, snapshot });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        file: file.name,
        snapshots: listHistorySnapshots(project.dir, file.name),
      });
      return;
    }

    if (pathname === '/api/history' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const body = await readJsonBody(req);
      const project = resolveProject(body.project);
      const file = resolveFile(project.dir, body.file);
      if (!isRegularFile(file.path)) {
        sendJson(res, 404, { ok: false, error: `File not found: ${file.name}` });
        return;
      }
      const source = readFileSync(file.path, 'utf8');
      const snapshot = writeHistorySnapshot(project.dir, file.name, source, {
        label: body.label || 'Manual snapshot',
      });
      sendJson(res, 201, { ok: true, snapshot });
      return;
    }

    if (pathname === '/api/history/restore' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'A compile is already running.' });
        return;
      }
      const body = await readJsonBody(req);
      const project = resolveProject(body.project);
      const file = resolveFile(project.dir, body.file);
      const snapshot = readHistorySnapshot(project.dir, file.name, body.id);
      if (!snapshot || typeof snapshot.source !== 'string') {
        sendJson(res, 404, { ok: false, error: 'Snapshot not found' });
        return;
      }
      if (isRegularFile(file.path)) {
        const current = readFileSync(file.path, 'utf8');
        if (current !== snapshot.source) {
          writeHistorySnapshot(project.dir, file.name, current, { label: 'Before restore' });
        }
      }
      saveSource(project.dir, snapshot.source, file.name);
      sendJson(res, 200, {
        ok: true,
        name: project.name,
        file: file.name,
        source: snapshot.source,
        mtimeMs: getMtimeMs(file.path),
      });
      return;
    }

    if (pathname === '/api/search' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }
      const q = (url.searchParams.get('q') ?? '').trim();
      if (!q) {
        sendJson(res, 200, { ok: true, query: '', results: [] });
        return;
      }
      const caseSensitive = url.searchParams.get('case') === '1';
      sendJson(res, 200, {
        ok: true,
        query: q,
        results: searchProjectFiles(project.dir, q, caseSensitive),
      });
      return;
    }

    if (pathname === '/api/outline' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      if (!isRealDirectory(project.dir)) {
        sendJson(res, 404, { ok: false, error: `Project not found: ${project.name}` });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        items: extractProjectOutline(project.dir),
      });
      return;
    }

    if (pathname === '/api/synctex/forward' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      const file = resolveFile(project.dir, url.searchParams.get('file'));
      const line = Number.parseInt(url.searchParams.get('line') ?? '1', 10);
      if (!Number.isInteger(line) || line < 1) {
        sendJson(res, 400, { ok: false, error: 'Invalid line number' });
        return;
      }
      const entry = resolveProjectEntry(project.dir, url.searchParams.get('entry'), file.name);
      const { pdfPath, synctexPath } = buildOutputPaths(project.dir, entry);
      if (!existsSync(pdfPath) || !existsSync(synctexPath)) {
        sendJson(res, 404, { ok: false, error: 'No SyncTeX data yet. Recompile first.' });
        return;
      }
      const proc = runSynctex(
        ['view', '-i', `${line}:1:${file.path}`, '-o', pdfPath],
        { cwd: project.dir, env },
      );
      if (proc.error?.code === 'ENOENT') {
        sendJson(res, 503, { ok: false, error: 'synctex CLI is not installed.' });
        return;
      }
      if (proc.status !== 0) {
        sendJson(res, 404, { ok: false, error: 'No matching PDF position found.' });
        return;
      }
      const parsed = parseSynctexOutput(proc.stdout, project.dir);
      if (!Number.isInteger(parsed.page) || parsed.page < 1) {
        sendJson(res, 404, { ok: false, error: 'No matching PDF position found.' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        page: parsed.page,
        x: Number.isFinite(parsed.x) ? parsed.x : 0,
        y: Number.isFinite(parsed.y) ? parsed.y : 0,
      });
      return;
    }

    if (pathname === '/api/synctex/inverse' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      const page = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
      const x = Number.parseFloat(url.searchParams.get('x') ?? '0');
      const y = Number.parseFloat(url.searchParams.get('y') ?? '0');
      if (!Number.isInteger(page) || page < 1 || !Number.isFinite(x) || !Number.isFinite(y)) {
        sendJson(res, 400, { ok: false, error: 'Invalid SyncTeX coordinates' });
        return;
      }
      const entry = resolveProjectEntry(project.dir, url.searchParams.get('entry'));
      const { pdfPath, synctexPath } = buildOutputPaths(project.dir, entry);
      if (!existsSync(pdfPath) || !existsSync(synctexPath)) {
        sendJson(res, 404, { ok: false, error: 'No SyncTeX data yet. Recompile first.' });
        return;
      }
      const proc = runSynctex(
        ['edit', '-o', `${page}:${x}:${y}:${pdfPath}`],
        { cwd: project.dir, env },
      );
      if (proc.error?.code === 'ENOENT') {
        sendJson(res, 503, { ok: false, error: 'synctex CLI is not installed.' });
        return;
      }
      if (proc.status !== 0) {
        sendJson(res, 404, { ok: false, error: 'No matching source line found.' });
        return;
      }
      const parsed = parseSynctexOutput(proc.stdout, project.dir);
      if (!parsed.file || !Number.isInteger(parsed.line) || parsed.line < 1) {
        sendJson(res, 404, { ok: false, error: 'No matching source line found.' });
        return;
      }
      sendJson(res, 200, { ok: true, file: parsed.file, line: parsed.line });
      return;
    }

    if (pathname === '/api/pdf' && method === 'GET') {
      const project = resolveProject(url.searchParams.get('project'));
      const entry = resolveProjectEntry(project.dir, url.searchParams.get('entry'));
      const { pdfPath } = buildOutputPaths(project.dir, entry);
      if (!existsSync(pdfPath)) {
        sendJson(res, 404, { ok: false, error: 'No PDF yet. Compile first.' });
        return;
      }
      const download = url.searchParams.get('download') === '1';
      sendFile(res, pdfPath, 'application/pdf', download
        ? { 'Content-Disposition': `attachment; filename="${safeDownloadFilename(project.name)}"` }
        : {});
      return;
    }

    if (pathname === '/api/restart' && method === 'POST') {
      if (compiling) {
        sendJson(res, 409, { ok: false, error: 'Cannot restart while a compile is running.' });
        return;
      }
      if (typeof onRestart !== 'function') {
        sendJson(res, 501, { ok: false, error: 'Restart is only supported when running ui-server.mjs directly.' });
        return;
      }
      sendJson(res, 200, { ok: true, restarting: true });
      setTimeout(() => onRestart(), 80);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  }

  return createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, error.statusCode || 500, {
        ok: false,
        error: error.message || 'Internal server error',
      });
    });
  });
}

function normalizeEntryPath(filePath) {
  let normalized = path.resolve(filePath);
  if (process.platform === 'win32') {
    if (normalized.startsWith('\\\\?\\UNC\\')) {
      normalized = `\\\\${normalized.slice(8)}`;
    } else if (normalized.startsWith('\\\\?\\')) {
      normalized = normalized.slice(4);
    }
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

const isDirectRun =
  process.argv[1] && normalizeEntryPath(process.argv[1]) === normalizeEntryPath(fileURLToPath(import.meta.url));
const desktopMode = process.env.TEXSMITH_DESKTOP === '1' || process.argv.includes('--desktop');

if (isDirectRun) {
  const rawPort = process.env.PORT ?? String(DEFAULT_PORT);
  const port = Number(rawPort);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error(`texsmith: Invalid PORT: ${rawPort}`);
    process.exitCode = 2;
  } else {
    const server = createUiServer({
      onRestart: () => {
        if (desktopMode) return;
        server.closeAllConnections?.();
        server.close(() => {
          const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
            cwd: ROOT_DIR,
            env: process.env,
            stdio: 'inherit',
            detached: true,
          });
          child.unref();
          process.exit(0);
        });
      },
    });
    server.on('error', (error) => {
      console.error(`texsmith: Could not start UI server: ${error.message}`);
      process.exitCode = 1;
    });
    const shutdown = () => {
      for (const child of activeTexbuildChildren) {
        killProcessTree(child, 'SIGTERM');
      }
      server.close();
      server.closeAllConnections?.();
    };
    process.once('SIGTERM', shutdown);
    server.listen(port, HOST, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      console.log(`TeXsmith UI: http://${HOST}:${actualPort}`);
      console.log('Press Ctrl+C to stop.');
    });
  }
}
