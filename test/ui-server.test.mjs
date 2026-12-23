import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createUiServer } from '../ui-server.mjs';

function createFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'texsmith-ui-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const projectDir = path.join(root, 'projects', 'main');
  const binDir = path.join(root, 'bin');
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(
    path.join(binDir, 'latexmk'),
    `#!/bin/sh
mkdir -p build
if [ "\${FAKE_LATEXMK_FAIL:-0}" = "1" ]; then
  echo "! Undefined control sequence." >&2
  exit 1
fi
printf '%%PDF-1.4 fake\\n' > build/main.pdf
exit 0
`,
  );
  chmodSync(path.join(binDir, 'latexmk'), 0o755);

  return {
    projectDir,
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    },
  };
}

async function startServer(t, options) {
  const server = createUiServer(options);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  });
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

test('serves the local UI', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });

  const response = await fetch(`${baseUrl}/`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(await response.text(), /TeXsmith/);
});

test('serves PDF.js vendor modules locally', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });

  for (const pathname of ['/vendor/pdf.mjs', '/vendor/pdf.worker.mjs']) {
    const response = await fetch(`${baseUrl}${pathname}`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/javascript/);
    assert.ok((await response.text()).length > 1000);
  }
});

test('reports a missing PDF.js dependency', async (t) => {
  const { projectDir, env } = createFixture(t);
  const emptyPdfjsDir = mkdtempSync(path.join(tmpdir(), 'texsmith-empty-pdfjs-'));
  t.after(() => rmSync(emptyPdfjsDir, { recursive: true, force: true }));
  const baseUrl = await startServer(t, { projectDir, env, pdfjsDir: emptyPdfjsDir });

  const response = await fetch(`${baseUrl}/vendor/pdf.mjs`);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /npm install/);
});

test('loads and creates main.tex', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });

  const response = await fetch(`${baseUrl}/api/project`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.match(data.source, /\\documentclass\{article\}/);
  assert.equal(data.hasPdf, false);
  assert.equal(existsSync(path.join(projectDir, 'main.tex')), true);
});

test('saves source to main.tex', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });
  const source = '\\documentclass{article}\n\\begin{document}\nSaved\n\\end{document}\n';

  const response = await fetch(`${baseUrl}/api/project`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);

  const loaded = await fetch(`${baseUrl}/api/project`).then((result) => result.json());
  assert.equal(loaded.source, source);
});

test('compiles and serves the PDF', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });
  const source = '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n';

  const response = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.match(data.output, /PDF:/);
  assert.equal(data.hasPdf, true);

  const pdf = await fetch(`${baseUrl}/api/pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(await pdf.text(), /%PDF-1\.4 fake/);

  const download = await fetch(`${baseUrl}/api/pdf?download=1`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="main.pdf"');
});

test('returns compiler output on failure', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, {
    projectDir,
    env: { ...env, FAKE_LATEXMK_FAIL: '1' },
  });

  const response = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '\\documentclass{article}\\begin{document}\\bad\\end{document}' }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.match(data.output, /Build failed/);
});

test('returns 404 before the first compile', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });

  const response = await fetch(`${baseUrl}/api/pdf`);
  assert.equal(response.status, 404);
});

test('rejects non-string source', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });

  const response = await fetch(`${baseUrl}/api/project`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 123 }),
  });
  assert.equal(response.status, 400);
  assert.equal((await response.json()).ok, false);
});
