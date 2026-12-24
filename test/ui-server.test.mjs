import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { createUiServer } from '../ui-server.mjs';

function createFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'texsmith-ui-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const projectDir = path.join(root, 'projects', 'main');
  const binDir = path.join(root, 'bin');
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(
    path.join(binDir, 'pdflatex'),
    `#!/bin/sh
mkdir -p build
if [ "\${FAKE_TEX_FAIL:-0}" = "1" ]; then
  echo "! Undefined control sequence." >&2
  exit 1
fi
printf '%%PDF-1.4 fake\\n' > build/main.pdf
exit 0
`,
  );
  chmodSync(path.join(binDir, 'pdflatex'), 0o755);

  return {
    projectDir,
    projectsDir: path.join(root, 'projects'),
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

test('lists projects under the projects directory', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'demo source\n');
  writeFileSync(path.join(demoDir, 'appendix.tex'), 'appendix\n');
  writeFileSync(path.join(demoDir, 'chapter.tex'), 'chapter\n');
  writeFileSync(path.join(demoDir, 'notes.txt'), 'not tex\n');
  writeFileSync(path.join(demoDir, 'ignored.bin'), 'binary\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const response = await fetch(`${baseUrl}/api/projects`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.defaultProject, 'main');
  assert.deepEqual(data.projects.map((project) => project.name), ['demo', 'main']);
  assert.deepEqual(data.projects[0].files, ['main.tex', 'appendix.tex', 'chapter.tex', 'notes.txt']);
  assert.deepEqual(data.projects[1].files, ['main.tex']);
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

test('serves CodeMirror vendor bundle locally', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, env });

  const response = await fetch(`${baseUrl}/vendor/codemirror.mjs`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/javascript/);
  assert.ok((await response.text()).length > 10_000);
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

test('loads and saves a selected .tex file', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'main source\n');
  writeFileSync(path.join(demoDir, 'section.tex'), 'section source\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const loaded = await fetch(`${baseUrl}/api/project?project=demo&file=section.tex`).then((response) => response.json());
  assert.equal(loaded.file, 'section.tex');
  assert.equal(loaded.source, 'section source\n');

  const source = 'updated section\n';
  const saved = await fetch(`${baseUrl}/api/project?project=demo&file=section.tex`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  assert.equal(saved.status, 200);
  assert.equal(readFileSync(path.join(demoDir, 'section.tex'), 'utf8'), source);
  assert.equal(readFileSync(path.join(demoDir, 'main.tex'), 'utf8'), 'main source\n');

  const missing = await fetch(`${baseUrl}/api/project?project=demo&file=missing.tex`);
  assert.equal(missing.status, 404);
});

test('compiles main.tex after saving a selected file', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'main source\n');
  writeFileSync(path.join(demoDir, 'section.tex'), 'old section\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const response = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'demo', file: 'section.tex', source: 'new section\n' }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(readFileSync(path.join(demoDir, 'section.tex'), 'utf8'), 'new section\n');
  assert.equal(readFileSync(path.join(demoDir, 'main.tex'), 'utf8'), 'main source\n');
  assert.equal(existsSync(path.join(demoDir, 'build', 'main.pdf')), true);
});

test('loads, saves, compiles, and serves a selected project', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'demo source\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const loaded = await fetch(`${baseUrl}/api/project?project=demo`).then((response) => response.json());
  assert.equal(loaded.name, 'demo');
  assert.equal(loaded.source, 'demo source\n');

  const source = '\\documentclass{article}\n\\begin{document}\nDemo\n\\end{document}\n';
  const saved = await fetch(`${baseUrl}/api/project?project=demo`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source }),
  });
  assert.equal(saved.status, 200);
  assert.equal(readFileSync(path.join(demoDir, 'main.tex'), 'utf8'), source);

  const compiled = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'demo', source }),
  });
  assert.equal(compiled.status, 200);
  const compileData = await compiled.json();
  assert.equal(compileData.ok, true);
  assert.equal(compileData.name, 'demo');
  assert.equal(compileData.hasPdf, true);

  const pdf = await fetch(`${baseUrl}/api/pdf?project=demo`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');

  const defaultPdf = await fetch(`${baseUrl}/api/pdf`);
  assert.equal(defaultPdf.status, 404);
});

test('rejects invalid project names', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  for (const name of ['..%2Fescape', 'nested%2Fproject', '.hidden']) {
    const response = await fetch(`${baseUrl}/api/project?project=${name}`);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).ok, false);
  }

  const compiled = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: '../escape' }),
  });
  assert.equal(compiled.status, 400);
});

test('rejects invalid file names', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'main source\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  for (const file of ['..%2Fescape.tex', 'build%2Ffile.tex', '.hidden.tex', 'script.sh']) {
    const response = await fetch(`${baseUrl}/api/project?project=demo&file=${file}`);
    assert.equal(response.status, 400, file);
    assert.equal((await response.json()).ok, false);
  }

  const compiled = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'demo', file: '../escape.tex', source: 'x' }),
  });
  assert.equal(compiled.status, 400);
});

test('creates a project with starter main.tex', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const created = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'paper' }),
  });
  assert.equal(created.status, 201);
  const createdData = await created.json();
  assert.equal(createdData.ok, true);
  assert.equal(createdData.project.name, 'paper');
  assert.deepEqual(createdData.project.files, ['main.tex']);
  assert.match(readFileSync(path.join(projectsDir, 'paper', 'main.tex'), 'utf8'), /\\documentclass\{article\}/);

  const listed = await fetch(`${baseUrl}/api/projects`).then((response) => response.json());
  assert.deepEqual(listed.projects.map((project) => project.name), ['main', 'paper']);

  const duplicate = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'paper' }),
  });
  assert.equal(duplicate.status, 409);

  for (const name of ['', '../escape', '.hidden', 'nested/project']) {
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    assert.equal(response.status, 400, name);
  }
});

test('creates and deletes .tex files', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  mkdirSync(demoDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'main source\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const created = await fetch(`${baseUrl}/api/project?project=demo&file=section.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'section source\n' }),
  });
  assert.equal(created.status, 201);
  assert.equal(readFileSync(path.join(demoDir, 'section.tex'), 'utf8'), 'section source\n');

  const duplicate = await fetch(`${baseUrl}/api/project?project=demo&file=section.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '' }),
  });
  assert.equal(duplicate.status, 409);

  const empty = await fetch(`${baseUrl}/api/project?project=demo&file=empty.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(empty.status, 201);
  assert.equal(readFileSync(path.join(demoDir, 'empty.tex'), 'utf8'), '');

  const missingProject = await fetch(`${baseUrl}/api/project?project=missing&file=section.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '' }),
  });
  assert.equal(missingProject.status, 404);

  for (const file of ['..%2Fescape.tex', 'build%2Ffile.tex', '.hidden.tex', 'script.sh']) {
    const response = await fetch(`${baseUrl}/api/project?project=demo&file=${file}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: '' }),
    });
    assert.equal(response.status, 400, file);
  }

  const deleted = await fetch(`${baseUrl}/api/project?project=demo&file=section.tex`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(existsSync(path.join(demoDir, 'section.tex')), false);
  assert.equal(readFileSync(path.join(demoDir, 'main.tex'), 'utf8'), 'main source\n');

  // Delete main.tex when another .tex file exists
  await fetch(`${baseUrl}/api/project?project=demo&file=alt.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'alt\n' }),
  });
  const deleteMainWithAlt = await fetch(`${baseUrl}/api/project?project=demo&file=main.tex`, { method: 'DELETE' });
  assert.equal(deleteMainWithAlt.status, 200);
  assert.equal(existsSync(path.join(demoDir, 'main.tex')), false);
  assert.equal(existsSync(path.join(demoDir, 'alt.tex')), true);

  // Clean out any other .tex files so alt.tex is the last remaining .tex file
  const projData = await (await fetch(`${baseUrl}/api/projects`)).json();
  const demoFiles = projData.projects.find((p) => p.name === 'demo').files.filter((f) => f.endsWith('.tex') && f !== 'alt.tex');
  for (const extra of demoFiles) {
    await fetch(`${baseUrl}/api/project?project=demo&file=${encodeURIComponent(extra)}`, { method: 'DELETE' });
  }
  const deleteLast = await fetch(`${baseUrl}/api/project?project=demo&file=alt.tex`, { method: 'DELETE' });
  assert.equal(deleteLast.status, 400);
  assert.equal(existsSync(path.join(demoDir, 'alt.tex')), true);

  const deleteMissing = await fetch(`${baseUrl}/api/project?project=demo&file=missing.tex`, { method: 'DELETE' });
  assert.equal(deleteMissing.status, 404);
});

test('deletes projects and protects the last one', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const demoDir = path.join(projectsDir, 'demo');
  const paperDir = path.join(projectsDir, 'paper');
  mkdirSync(demoDir, { recursive: true });
  mkdirSync(paperDir, { recursive: true });
  writeFileSync(path.join(demoDir, 'main.tex'), 'demo source\n');
  writeFileSync(path.join(demoDir, 'notes.txt'), 'notes\n');
  writeFileSync(path.join(paperDir, 'main.tex'), 'paper source\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const deletedDefault = await fetch(`${baseUrl}/api/project?project=main`, { method: 'DELETE' });
  assert.equal(deletedDefault.status, 200);
  assert.equal(existsSync(projectDir), false);

  const deletedOther = await fetch(`${baseUrl}/api/project?project=paper`, { method: 'DELETE' });
  assert.equal(deletedOther.status, 200);
  assert.equal(existsSync(paperDir), false);

  const listAfterDelete = await fetch(`${baseUrl}/api/projects`).then((result) => result.json());
  assert.equal(listAfterDelete.defaultProject, 'demo');
  assert.deepEqual(listAfterDelete.projects.map((project) => project.name), ['demo']);

  const deleteLast = await fetch(`${baseUrl}/api/project?project=demo`, { method: 'DELETE' });
  assert.equal(deleteLast.status, 400);
  assert.equal(existsSync(demoDir), true);

  const emptyFile = await fetch(`${baseUrl}/api/project?project=demo&file=`, { method: 'DELETE' });
  assert.equal(emptyFile.status, 400);
  assert.equal(existsSync(demoDir), true);

  const missing = await fetch(`${baseUrl}/api/project?project=paper`, { method: 'DELETE' });
  assert.equal(missing.status, 404);

  const noName = await fetch(`${baseUrl}/api/project`, { method: 'DELETE' });
  assert.equal(noName.status, 400);

  const invalid = await fetch(`${baseUrl}/api/project?project=..%2Fescape`, { method: 'DELETE' });
  assert.equal(invalid.status, 400);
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

test('downloads PDF using the selected project name', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const paperDir = path.join(projectsDir, 'my-paper');
  mkdirSync(path.join(paperDir, 'build'), { recursive: true });
  writeFileSync(path.join(paperDir, 'main.tex'), '\\documentclass{article}\\begin{document}Hi\\end{document}\n');
  writeFileSync(path.join(paperDir, 'build', 'main.pdf'), '%PDF-1.4 paper\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const download = await fetch(`${baseUrl}/api/pdf?project=my-paper&download=1`);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-disposition'), 'attachment; filename="my-paper.pdf"');
});

test('returns diagnostics on compile failure', async (t) => {
  const { projectDir, env } = createFixture(t);
  const baseUrl = await startServer(t, {
    projectDir,
    env: { ...env, FAKE_TEX_FAIL: '1' },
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
  assert.ok(Array.isArray(data.diagnostics));
  assert.equal(data.diagnostics.length, 1);
  assert.equal(data.diagnostics[0].severity, 'error');
  assert.match(data.diagnostics[0].message, /Undefined control sequence/);
});

test('cleans a project build directory via POST /api/clean', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const buildDir = path.join(projectDir, 'build');
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(path.join(buildDir, 'main.pdf'), 'fake');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const response = await fetch(`${baseUrl}/api/clean`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main' }),
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.hasPdf, false);
  assert.equal(existsSync(buildDir), false);
});

test('times out a hung compile and releases the compile lock', async (t) => {
  const { projectDir, env } = createFixture(t);
  const slowBin = mkdtempSync(path.join(tmpdir(), 'texsmith-slow-bin-'));
  t.after(() => rmSync(slowBin, { recursive: true, force: true }));
  writeFileSync(
    path.join(slowBin, 'pdflatex'),
    '#!/bin/sh\nexec sleep 5\n',
  );
  chmodSync(path.join(slowBin, 'pdflatex'), 0o755);

  const baseUrl = await startServer(t, {
    projectDir,
    env: { ...env, PATH: `${slowBin}${path.delimiter}${process.env.PATH ?? ''}` },
    compileTimeoutMs: 150,
  });

  const first = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '\\documentclass{article}\\begin{document}Hi\\end{document}' }),
  });
  assert.equal(first.status, 200);
  const data = await first.json();
  assert.equal(data.ok, false);
  assert.equal(data.timedOut, true);
  assert.match(data.output, /timed out/i);

  // Lock should be released after timeout.
  const save = await fetch(`${baseUrl}/api/project`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'after timeout\n' }),
  });
  assert.equal(save.status, 200);
});

test('rejects POST and PUT /api/project while compiling', async (t) => {
  const { projectDir, env } = createFixture(t);
  const slowBin = mkdtempSync(path.join(tmpdir(), 'texsmith-lock-bin-'));
  t.after(() => rmSync(slowBin, { recursive: true, force: true }));
  writeFileSync(
    path.join(slowBin, 'pdflatex'),
    '#!/bin/sh\nsleep 0.4\nmkdir -p build\nprintf "%%PDF-1.4\\n" > build/main.pdf\n',
  );
  chmodSync(path.join(slowBin, 'pdflatex'), 0o755);

  const baseUrl = await startServer(t, {
    projectDir,
    env: { ...env, PATH: `${slowBin}${path.delimiter}${process.env.PATH ?? ''}` },
  });

  const compilePromise = fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '\\documentclass{article}\\begin{document}Hi\\end{document}' }),
  });

  await new Promise((resolve) => setTimeout(resolve, 60));

  const putRes = await fetch(`${baseUrl}/api/project`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'concurrent write' }),
  });
  assert.equal(putRes.status, 409);

  const postRes = await fetch(`${baseUrl}/api/project?project=main&file=extra.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'concurrent create' }),
  });
  assert.equal(postRes.status, 409);

  const compileRes = await compilePromise;
  assert.equal(compileRes.status, 200);
  assert.equal((await compileRes.json()).ok, true);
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

test('supports nested folders, non-tex text files, and rejects build/ or traversal', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const createNested = await fetch(`${baseUrl}/api/project?project=main&file=sections%2Fintro.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '\\section{Intro}\n' }),
  });
  assert.equal(createNested.status, 201);

  const createBib = await fetch(`${baseUrl}/api/project?project=main&file=refs.bib`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: '@article{a, title={A}}\n' }),
  });
  assert.equal(createBib.status, 201);

  const list = await (await fetch(`${baseUrl}/api/projects`)).json();
  assert.deepEqual(list.projects[0].files, ['main.tex', 'refs.bib', 'sections/intro.tex']);

  const badBuild = await fetch(`${baseUrl}/api/project?project=main&file=build%2Fmain.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'no' }),
  });
  assert.equal(badBuild.status, 400);

  const badTraversal = await fetch(`${baseUrl}/api/project?project=main&file=..%2Fescape.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'no' }),
  });
  assert.equal(badTraversal.status, 400);
});

test('uploads, serves, and deletes binary assets', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const upload = await fetch(`${baseUrl}/api/asset?project=main&file=figures%2Fplot.png`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: pngBytes,
  });
  assert.equal(upload.status, 201);
  assert.equal((await upload.json()).size, pngBytes.length);

  const dup = await fetch(`${baseUrl}/api/asset?project=main&file=figures%2Fplot.png`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: pngBytes,
  });
  assert.equal(dup.status, 409);

  const served = await fetch(`${baseUrl}/api/asset?project=main&file=figures%2Fplot.png`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), pngBytes);

  const list = await (await fetch(`${baseUrl}/api/projects`)).json();
  assert.ok(list.projects[0].files.includes('figures/plot.png'));

  const del = await fetch(`${baseUrl}/api/project?project=main&file=figures%2Fplot.png`, {
    method: 'DELETE',
  });
  assert.equal(del.status, 200);
  assert.equal(existsSync(path.join(projectDir, 'figures', 'plot.png')), false);
});

test('renames projects and moves files while protecting main.tex', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  await fetch(`${baseUrl}/api/project?project=main&file=draft.tex`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'draft\n' }),
  });

  const renameMain = await fetch(`${baseUrl}/api/rename`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', file: 'main.tex', newFile: 'root.tex' }),
  });
  assert.equal(renameMain.status, 400);

  const moveFile = await fetch(`${baseUrl}/api/rename`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', file: 'draft.tex', newFile: 'sections/final.tex' }),
  });
  assert.equal(moveFile.status, 200);
  assert.equal(existsSync(path.join(projectDir, 'sections', 'final.tex')), true);

  const renameProject = await fetch(`${baseUrl}/api/rename`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', newName: 'thesis' }),
  });
  assert.equal(renameProject.status, 200);
  assert.equal(existsSync(path.join(projectsDir, 'thesis', 'sections', 'final.tex')), true);
});

test('detects external file modifications via expectedMtimeMs', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const initial = await (await fetch(`${baseUrl}/api/project?project=main&file=main.tex`)).json();
  assert.equal(typeof initial.mtimeMs, 'number');

  // Simulate an external edit changing mtimeMs beyond tolerance.
  await new Promise((resolve) => setTimeout(resolve, 20));
  writeFileSync(path.join(projectDir, 'main.tex'), 'external edit\n');

  const conflict = await fetch(`${baseUrl}/api/project?project=main&file=main.tex`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'stale editor save\n', expectedMtimeMs: initial.mtimeMs }),
  });
  assert.equal(conflict.status, 409);
  const conflictData = await conflict.json();
  assert.equal(conflictData.conflict, true);
  assert.equal(readFileSync(path.join(projectDir, 'main.tex'), 'utf8'), 'external edit\n');
});

test('supports SyncTeX forward and inverse lookup endpoints', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const synctexBin = mkdtempSync(path.join(tmpdir(), 'texsmith-synctex-bin-'));
  t.after(() => rmSync(synctexBin, { recursive: true, force: true }));
  writeFileSync(
    path.join(synctexBin, 'synctex'),
    `#!/bin/sh
if [ "$1" = "view" ]; then
  printf 'Page:2\\nx:72.0\\ny:180.5\\n'
  exit 0
fi
if [ "$1" = "edit" ]; then
  printf 'Input:%s\\nLine:14\\n' "${path.join(projectDir, 'main.tex')}"
  exit 0
fi
exit 1
`,
  );
  chmodSync(path.join(synctexBin, 'synctex'), 0o755);

  mkdirSync(path.join(projectDir, 'build'), { recursive: true });
  writeFileSync(path.join(projectDir, 'main.tex'), '\\documentclass{article}\\begin{document}Hi\\end{document}\n');
  writeFileSync(path.join(projectDir, 'build', 'main.pdf'), '%PDF-1.4\n');
  writeFileSync(path.join(projectDir, 'build', 'main.synctex.gz'), 'fake');

  const baseUrl = await startServer(t, {
    projectDir,
    projectsDir,
    env: { ...env, PATH: `${synctexBin}${path.delimiter}${process.env.PATH ?? ''}` },
  });

  const forward = await fetch(`${baseUrl}/api/synctex/forward?project=main&file=main.tex&line=10`);
  assert.equal(forward.status, 200);
  const fData = await forward.json();
  assert.deepEqual(fData, { ok: true, page: 2, x: 72, y: 180.5 });

  const inverse = await fetch(`${baseUrl}/api/synctex/inverse?project=main&page=2&x=72&y=180.5`);
  assert.equal(inverse.status, 200);
  const iData = await inverse.json();
  assert.deepEqual(iData, { ok: true, file: 'main.tex', line: 14 });
});

test('searches across project files and extracts outline headings/labels', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  mkdirSync(path.join(projectDir, 'sections'), { recursive: true });
  writeFileSync(
    path.join(projectDir, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\n\\section{Introduction}\nHello quantum world.\n\\label{sec:intro}\n% \\section{Commented}\n\\end{document}\n',
  );
  writeFileSync(
    path.join(projectDir, 'sections', 'methods.tex'),
    '\\subsection{Quantum Setup}\nDetails here.\n',
  );
  writeFileSync(
    path.join(projectDir, 'refs.bib'),
    '@article{q1, title={Quantum Paper}}\n',
  );

  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const search = await (await fetch(`${baseUrl}/api/search?project=main&q=quantum`)).json();
  assert.equal(search.ok, true);
  assert.equal(search.results.length, 3);
  assert.deepEqual(
    search.results.map((r) => [r.file, r.line]),
    [['main.tex', 4], ['refs.bib', 1], ['sections/methods.tex', 1]],
  );

  const outline = await (await fetch(`${baseUrl}/api/outline?project=main`)).json();
  assert.equal(outline.ok, true);
  assert.deepEqual(
    outline.items.map((item) => [item.file, item.line, item.command, item.title]),
    [
      ['main.tex', 3, 'section', 'Introduction'],
      ['main.tex', 5, 'label', 'sec:intro'],
      ['sections/methods.tex', 1, 'subsection', 'Quantum Setup'],
    ],
  );
});

test('creates, lists, reads, and restores local file history snapshots', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  writeFileSync(path.join(projectDir, 'main.tex'), 'version 1\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const manual = await fetch(`${baseUrl}/api/history`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', file: 'main.tex', label: 'Initial' }),
  });
  assert.equal(manual.status, 201);
  const { snapshot } = await manual.json();
  assert.equal(snapshot.label, 'Initial');

  // Update file and restore snapshot
  await fetch(`${baseUrl}/api/project?project=main&file=main.tex`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'version 2\n' }),
  });

  const list = await (await fetch(`${baseUrl}/api/history?project=main&file=main.tex`)).json();
  assert.equal(list.ok, true);
  assert.equal(list.snapshots.length, 1);

  const detail = await (await fetch(`${baseUrl}/api/history?project=main&file=main.tex&id=${snapshot.id}`)).json();
  assert.equal(detail.snapshot.source, 'version 1\n');

  const restored = await fetch(`${baseUrl}/api/history/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', file: 'main.tex', id: snapshot.id }),
  });
  assert.equal(restored.status, 200);
  const rData = await restored.json();
  assert.equal(rData.source, 'version 1\n');
  assert.equal(readFileSync(path.join(projectDir, 'main.tex'), 'utf8'), 'version 1\n');
});

test('reports installed compiler engines via GET /api/engines', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const engineBin = mkdtempSync(path.join(tmpdir(), 'texsmith-engines-bin-'));
  t.after(() => rmSync(engineBin, { recursive: true, force: true }));
  writeFileSync(path.join(engineBin, 'pdflatex'), '#!/bin/sh\nexit 0\n');
  chmodSync(path.join(engineBin, 'pdflatex'), 0o755);

  const baseUrl = await startServer(t, {
    projectDir,
    projectsDir,
    env: { ...env, PATH: engineBin },
  });

  const data = await (await fetch(`${baseUrl}/api/engines`)).json();
  assert.equal(data.ok, true);
  assert.deepEqual(data.engines, { pdflatex: true, xelatex: false, lualatex: false });
  assert.equal(typeof data.platform, 'string');
  assert.equal(typeof data.canAutoInstall, 'boolean');
  assert.equal(typeof data.installCommand, 'string');

  const depsRes = await fetch(`${baseUrl}/api/dependencies`);
  assert.equal(depsRes.status, 200);
  const depsData = await depsRes.json();
  assert.equal(depsData.ok, true);
  assert.equal(Array.isArray(depsData.tools), true);
  assert.equal(Array.isArray(depsData.managed), true);
  assert.equal(depsData.tools.some((item) => item.id === 'pdflatex'), true);

  if (process.platform !== 'win32') {
    const depActionRes = await fetch(`${baseUrl}/api/dependencies/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'miktex', action: 'uninstall' }),
    });
    assert.equal(depActionRes.status, 501);
  }

  const versionRes = await fetch(`${baseUrl}/api/version`);
  assert.equal(versionRes.status, 200);
  const versionData = await versionRes.json();
  assert.equal(versionData.ok, true);
  assert.equal(versionData.version, readFileSync(path.join(process.cwd(), 'VERSION'), 'utf8').trim());

  const statusRes = await fetch(`${baseUrl}/api/install-tex/status`);
  assert.equal(statusRes.status, 200);
  const statusData = await statusRes.json();
  assert.equal(statusData.running, false);

  if (process.platform !== 'win32') {
    const installRes = await fetch(`${baseUrl}/api/install-tex`, { method: 'POST' });
    assert.equal(installRes.status, 501);
  }
});

test('creates empty project without fake main.tex when empty=true', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const create = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'imported', empty: true }),
  });
  assert.equal(create.status, 201);
  assert.equal(existsSync(path.join(projectsDir, 'imported', 'main.tex')), false);
});

test('renames and deletes whole folders while protecting the last .tex file', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  mkdirSync(path.join(projectDir, 'sections'), { recursive: true });
  writeFileSync(path.join(projectDir, 'main.tex'), 'root\n');
  writeFileSync(path.join(projectDir, 'sections', 'intro.tex'), 'intro\n');
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const badIntoSelf = await fetch(`${baseUrl}/api/rename-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', folder: 'sections', newFolder: 'sections/sub' }),
  });
  assert.equal(badIntoSelf.status, 400);

  const renamed = await fetch(`${baseUrl}/api/rename-folder`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project: 'main', folder: 'sections', newFolder: 'chapters' }),
  });
  assert.equal(renamed.status, 200);
  assert.equal(existsSync(path.join(projectDir, 'chapters', 'intro.tex')), true);
  assert.equal(existsSync(path.join(projectDir, 'sections')), false);

  const deleted = await fetch(`${baseUrl}/api/folder?project=main&folder=chapters`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(existsSync(path.join(projectDir, 'chapters')), false);

  // Protect deleting folder containing the only .tex file
  rmSync(path.join(projectDir, 'main.tex'));
  mkdirSync(path.join(projectDir, 'only'), { recursive: true });
  writeFileSync(path.join(projectDir, 'only', 'paper.tex'), 'paper\n');
  const blocked = await fetch(`${baseUrl}/api/folder?project=main&folder=only`, { method: 'DELETE' });
  assert.equal(blocked.status, 400);
  assert.equal(existsSync(path.join(projectDir, 'only', 'paper.tex')), true);
});

test('imports a ZIP archive as a new project safely', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const zipBytes = zipSync({
    'paper/resume.tex': strToU8('\\documentclass{article}\\begin{document}Hi\\end{document}\n'),
    'paper/sections/intro.tex': strToU8('\\section{Intro}\n'),
    'paper/build/stale.pdf': strToU8('ignore'),
    '../escape.tex': strToU8('bad'),
    '__MACOSX/._resume.tex': strToU8('bad'),
    'paper/link.tex': [strToU8('target'), { attrs: 0o120777 << 16, os: 3 }],
  });

  const baseUrl = await startServer(t, { projectDir, projectsDir, env });
  const res = await fetch(`${baseUrl}/api/import-zip?project=from-zip`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: zipBytes,
  });
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.uploaded, 2);
  assert.ok(data.skipped >= 3);
  assert.deepEqual(data.project.files, ['resume.tex', 'sections/intro.tex']);
  assert.equal(existsSync(path.join(projectsDir, 'from-zip', 'main.tex')), false);
  assert.equal(existsSync(path.join(projectsDir, 'escape.tex')), false);
  assert.equal(existsSync(path.join(projectsDir, 'from-zip', 'link.tex')), false);
});

test('rejects an invalid ZIP archive without creating a project', async (t) => {
  const { projectDir, projectsDir, env } = createFixture(t);
  const baseUrl = await startServer(t, { projectDir, projectsDir, env });

  const response = await fetch(`${baseUrl}/api/import-zip?project=broken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: Buffer.from('not a zip archive'),
  });
  assert.equal(response.status, 400);
  assert.equal(existsSync(path.join(projectsDir, 'broken')), false);
});
