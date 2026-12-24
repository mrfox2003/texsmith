import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDiagnostics, texInstallationInstructions } from '../diagnostics.mjs';

test('parses file-line-error entries', () => {
  const input = [
    './main.tex:12: Undefined control sequence.',
    'l.12 \\boguscommand',
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], {
    severity: 'error',
    file: 'main.tex',
    line: 12,
    message: 'Undefined control sequence.',
    excerpt: 'l.12 \\boguscommand',
  });
});

test('parses classic TeX errors with active file from log stack', () => {
  const input = [
    '(./main.tex (./chapter1.tex',
    '! Missing $ inserted.',
    '<inserted text>',
    '                $',
    'l.42 x_1 + x_2',
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 1);
  assert.equal(items[0].severity, 'error');
  assert.equal(items[0].file, 'chapter1.tex');
  assert.equal(items[0].line, 42);
  assert.equal(items[0].message, 'Missing $ inserted.');
  assert.equal(items[0].excerpt, 'x_1 + x_2');
});

test('parses LaTeX warnings, undefined references, and package warnings', () => {
  const input = [
    '(./main.tex',
    "LaTeX Warning: Reference `fig:missing' on page 2 undefined on input line 19.",
    'Package hyperref Warning: Token not allowed in a PDF string',
    'on input line 7.',
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 2);
  assert.equal(items[0].severity, 'warning');
  assert.equal(items[0].file, 'main.tex');
  assert.equal(items[0].line, 19);
  assert.match(items[0].message, /Reference `fig:missing'/);
  assert.equal(items[1].severity, 'warning');
  assert.equal(items[1].line, 7);
  assert.match(items[1].message, /Package hyperref Warning:/);
});

test('parses overfull and underfull hbox warnings', () => {
  const input = [
    '(./main.tex',
    'Overfull \\hbox (14.2pt too wide) in paragraph at lines 30--35',
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 1);
  assert.equal(items[0].severity, 'warning');
  assert.equal(items[0].file, 'main.tex');
  assert.equal(items[0].line, 30);
  assert.match(items[0].message, /Overfull \\hbox/);
});

test('deduplicates identical diagnostics from merged stdout and log', () => {
  const input = [
    './main.tex:5: Undefined control sequence.',
    './main.tex:5: Undefined control sequence.',
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 1);
});

test('returns empty array for clean or empty input', () => {
  assert.deepEqual(parseDiagnostics(''), []);
  assert.deepEqual(parseDiagnostics('Output written on build/main.pdf (1 page).'), []);
});

test('skips system texmf paths and stops warning continuation at Latexmk lines', () => {
  const input = [
    '(./main.tex (/usr/share/texlive/texmf-dist/tex/latex/titlesec/titlesec.sty',
    "LaTeX Warning: File `photo.jpg' not found on input line 47.",
    'Latexmk: Using bibtex to make bibliography file(s).',
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 1);
  assert.equal(items[0].file, 'main.tex');
  assert.equal(items[0].line, 47);
  assert.equal(items[0].message, "LaTeX Warning: File `photo.jpg' not found on input line 47.");
});

test('attaches install hint for missing fontawesome5.sty', () => {
  const input = [
    "(./main.tex",
    "! LaTeX Error: File `fontawesome5.sty' not found.",
    "l.20 \\RequirePackage{fontawesome5}",
  ].join('\n');

  const items = parseDiagnostics(input, { projectDir: '/tmp/proj' });
  assert.equal(items.length, 1);
  assert.equal(items[0].severity, 'error');
  assert.equal(items[0].hint, 'Install with: sudo apt install -y texlive-fonts-extra');
});

test('uses Windows TeX package guidance when parsing diagnostics for Windows', () => {
  const input = "! LaTeX Error: File `fontawesome5.sty' not found.";
  const items = parseDiagnostics(input, { platform: 'win32' });

  assert.equal(items.length, 1);
  assert.equal(
    items[0].hint,
    'Install the missing TeX package "fontawesome5.sty" with MiKTeX Console or TeX Live Manager.',
  );
});

test('provides platform-specific TeX distribution installation instructions', () => {
  assert.match(texInstallationInstructions('win32'), /MiKTeX or TeX Live/);
  assert.match(texInstallationInstructions('linux'), /sudo apt install -y texlive-latex-base/);
});
