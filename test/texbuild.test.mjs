import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const CLI = fileURLToPath(new URL('../texbuild', import.meta.url));

function createProject(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'texsmith-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const projectDir = path.join(root, 'demo');
  const binDir = path.join(root, 'bin');
  const argsFile = path.join(root, 'engine-args.txt');
  const logTraceFile = path.join(root, 'engine-trace.txt');
  mkdirSync(projectDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  writeFileSync(
    path.join(projectDir, 'main.tex'),
    '\\documentclass{article}\n\\begin{document}\nHello\n\\end{document}\n',
  );

  const engineScript = (name) => `#!/bin/sh
echo "${name}" >> "$FAKE_ENGINE_TRACE"
printf '%s\\n' "$@" > "$FAKE_ENGINE_ARGS"
mkdir -p build
if [ "\${FAKE_TEX_FAIL:-0}" = "1" ]; then
  echo "! Undefined control sequence." >&2
  exit 1
fi
JOB="\${6%.tex}"
if [ -z "$JOB" ]; then JOB="main"; fi
if [ "\${FAKE_WITH_BIBTEX:-0}" = "1" ] && [ ! -f "build/$JOB.bbl" ]; then
  printf '\\\\bibdata{refs}\\n\\\\bibstyle{plain}\\n' > "build/$JOB.aux"
  printf 'LaTeX Warning: There were undefined references.\\n' > "build/$JOB.log"
fi
printf '%%PDF-1.4 fake\\n' > "build/$JOB.pdf"
exit 0
`;

  for (const eng of ['pdflatex', 'xelatex', 'lualatex']) {
    const p = path.join(binDir, eng);
    writeFileSync(p, engineScript(eng));
    chmodSync(p, 0o755);
  }

  writeFileSync(
    path.join(binDir, 'bibtex'),
    `#!/bin/sh
echo "bibtex:$1" >> "$FAKE_ENGINE_TRACE"
printf '%% fake bbl\\n' > "$1.bbl"
exit 0
`,
  );
  chmodSync(path.join(binDir, 'bibtex'), 0o755);

  const env = {
    ...process.env,
    PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
    FAKE_ENGINE_ARGS: argsFile,
    FAKE_ENGINE_TRACE: logTraceFile,
  };

  return { projectDir, argsFile, logTraceFile, env };
}

function runCli(args, { cwd = process.cwd(), env = process.env } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    env,
    encoding: 'utf8',
  });
}

test('shows help', () => {
  const result = runCli(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage:/);
  assert.match(result.stdout, /--open/);
  assert.match(result.stdout, /--clean/);
});

test('compiles a project directly with safe engine options', (t) => {
  const { projectDir, argsFile, env } = createProject(t);
  const result = runCli([projectDir], { env });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PDF:/);
  assert.equal(existsSync(path.join(projectDir, 'build', 'main.pdf')), true);

  const args = readFileSync(argsFile, 'utf8').trim().split('\n');
  assert.deepEqual(args, [
    '-no-shell-escape',
    '-synctex=1',
    '-interaction=nonstopmode',
    '-file-line-error',
    '-output-directory=build',
    'main.tex',
  ]);
});

test('runs bibtex and reruns engine automatically for bibliography projects', (t) => {
  const { projectDir, logTraceFile, env } = createProject(t);
  const result = runCli([projectDir], { env: { ...env, FAKE_WITH_BIBTEX: '1' } });

  assert.equal(result.status, 0, result.stderr);
  const trace = readFileSync(logTraceFile, 'utf8').trim().split('\n');
  assert.deepEqual(trace, ['pdflatex', 'bibtex:main', 'pdflatex', 'pdflatex']);
});

test('reports a failed build and log path', (t) => {
  const { projectDir, env } = createProject(t);
  const result = runCli([projectDir], { env: { ...env, FAKE_TEX_FAIL: '1' } });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Build failed/);
  assert.match(result.stderr, /main\.log/);
});

test('cleans the build directory', (t) => {
  const { projectDir, env } = createProject(t);
  const buildDir = path.join(projectDir, 'build');
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(path.join(buildDir, 'main.pdf'), 'fake');

  const result = runCli([projectDir, '--clean'], { env });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(buildDir), false);
  assert.match(result.stdout, /Cleaned:/);
});

test('requires main.tex', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'texsmith-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const result = runCli([root]);

  assert.equal(result.status, 2);
  assert.match(result.stderr, /main\.tex not found/);
});

test('shows the TeX Live install hint when compiler engine is missing', (t) => {
  const { projectDir } = createProject(t);
  const emptyBin = path.join(path.dirname(projectDir), 'empty-bin');
  mkdirSync(emptyBin);

  const result = runCli([projectDir], {
    env: { ...process.env, PATH: emptyBin },
  });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /pdflatex not found/);
  assert.match(result.stderr, /texlive-latex-base/);
});

test('rejects unknown options', () => {
  const result = runCli(['--bogus']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown option/);
});

test('outputs machine-readable JSON with --json on success', (t) => {
  const { projectDir, env } = createProject(t);
  const result = runCli([projectDir, '--json'], { env });

  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.ok, true);
  assert.equal(data.exitCode, 0);
  assert.equal(typeof data.durationMs, 'number');
  assert.match(data.pdfPath, /main\.pdf$/);
  assert.match(data.logPath, /main\.log$/);
  assert.deepEqual(data.diagnostics, []);
});

test('outputs structured diagnostics with --json on failure', (t) => {
  const { projectDir, env } = createProject(t);
  const result = runCli([projectDir, '--json'], { env: { ...env, FAKE_TEX_FAIL: '1' } });

  assert.equal(result.status, 1);
  const data = JSON.parse(result.stdout);
  assert.equal(data.ok, false);
  assert.equal(data.exitCode, 1);
  assert.equal(data.diagnostics.length, 1);
  assert.equal(data.diagnostics[0].severity, 'error');
  assert.match(data.diagnostics[0].message, /Undefined control sequence/);
});

test('supports xelatex and lualatex engines with -no-shell-escape', (t) => {
  const { projectDir, argsFile, logTraceFile, env } = createProject(t);
  const xe = runCli([projectDir, '--engine', 'xelatex'], { env });
  assert.equal(xe.status, 0, xe.stderr);
  const xeArgs = readFileSync(argsFile, 'utf8').trim().split('\n');
  assert.equal(xeArgs[0], '-no-shell-escape');
  assert.match(readFileSync(logTraceFile, 'utf8'), /xelatex/);

  const lua = runCli([projectDir, '--engine=lualatex'], { env });
  assert.equal(lua.status, 0, lua.stderr);
  const luaArgs = readFileSync(argsFile, 'utf8').trim().split('\n');
  assert.equal(luaArgs[0], '-no-shell-escape');
  assert.match(readFileSync(logTraceFile, 'utf8'), /lualatex/);

  const bad = runCli([projectDir, '--engine', 'bogus'], { env });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Invalid engine/);
});

test('supports custom --entry file without requiring main.tex', (t) => {
  const { projectDir, argsFile, env } = createProject(t);
  rmSync(path.join(projectDir, 'main.tex'));
  writeFileSync(path.join(projectDir, 'resume.tex'), '\\documentclass{article}\\begin{document}CV\\end{document}\n');

  const result = runCli([projectDir, '--entry', 'resume.tex'], { env });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(path.join(projectDir, 'build', 'resume.pdf')), true);
  assert.equal(existsSync(path.join(projectDir, 'main.tex')), false);
  const args = readFileSync(argsFile, 'utf8').trim().split('\n');
  assert.equal(args[args.length - 1], 'resume.tex');
});
