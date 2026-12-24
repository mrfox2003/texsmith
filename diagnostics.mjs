import path from 'node:path';

const FILE_LINE_ERROR_RE = /^\.?\/?([^:\r\n]+\.(?:tex|sty|cls|bib|cfg|def|fd|ltx)):(\d+):\s*(.+)$/;
const CLASSIC_ERROR_RE = /^!\s+(.+)$/;
const ERROR_LINE_RE = /^l\.(\d+)\s*(.*)$/;
const LATEX_WARNING_RE = /^(LaTeX|Package\s+[^\s]+|Class\s+[^\s]+)\s+Warning:\s*(.+)$/i;
const WARNING_LINE_RE = /on input line (\d+)\.?/i;
const BOX_WARNING_RE = /^(Overfull|Underfull)\s+(\\[hv]box\b.*)$/i;
const BOX_LINES_RE = /lines?\s+(\d+)(?:--\d+)?/i;
const UNDEFINED_REF_RE = /Reference\s+[`']([^']+)'\s+on page\s+\S+\s+undefined(?:\s+on input line (\d+))?/i;
const UNDEFINED_CITE_RE = /Citation\s+[`']([^']+)'\s+on page\s+\S+\s+undefined(?:\s+on input line (\d+))?/i;
const FILE_STACK_TOKEN_RE = /\(([^()\r\n]+?\.(?:tex|sty|cls|bib))\b/g;

const MISSING_FILE_ERROR_RE = /File\s+[`']([^']+\.(?:sty|cls|def|fd|cfg))'\s+not found/i;
const LINUX_TEX_INSTALL_COMMAND =
  'sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-pictures texlive-science texlive-publishers texlive-bibtex-extra texlive-lang-english texlive-xetex texlive-luatex';

const TEXLIVE_PACKAGE_HINTS = new Map([
  // texlive-fonts-extra
  ['fontawesome.sty', 'texlive-fonts-extra'],
  ['fontawesome5.sty', 'texlive-fonts-extra'],
  ['libertine.sty', 'texlive-fonts-extra'],
  ['fira.sty', 'texlive-fonts-extra'],
  ['inconsolata.sty', 'texlive-fonts-extra'],
  ['newtxtext.sty', 'texlive-fonts-extra'],
  ['newtxmath.sty', 'texlive-fonts-extra'],
  ['newpxtext.sty', 'texlive-fonts-extra'],
  ['newpxmath.sty', 'texlive-fonts-extra'],
  ['sourcesanspro.sty', 'texlive-fonts-extra'],
  ['sourcecodepro.sty', 'texlive-fonts-extra'],
  ['ebgaramond.sty', 'texlive-fonts-extra'],
  ['roboto.sty', 'texlive-fonts-extra'],
  ['lato.sty', 'texlive-fonts-extra'],
  ['opensans.sty', 'texlive-fonts-extra'],
  ['montserrat.sty', 'texlive-fonts-extra'],
  ['inter.sty', 'texlive-fonts-extra'],
  // texlive-latex-extra
  ['moderncv.cls', 'texlive-latex-extra'],
  ['titlesec.sty', 'texlive-latex-extra'],
  ['enumitem.sty', 'texlive-latex-extra'],
  ['tcolorbox.sty', 'texlive-latex-extra'],
  ['siunitx.sty', 'texlive-latex-extra'],
  ['algorithm2e.sty', 'texlive-latex-extra'],
  ['algpseudocode.sty', 'texlive-latex-extra'],
  ['cleveref.sty', 'texlive-latex-extra'],
  ['csquotes.sty', 'texlive-latex-extra'],
  ['wrapfig.sty', 'texlive-latex-extra'],
  ['multirow.sty', 'texlive-latex-extra'],
  ['makecell.sty', 'texlive-latex-extra'],
  // texlive-science
  ['algorithmic.sty', 'texlive-science'],
  ['algorithm.sty', 'texlive-science'],
  ['algpseudocode.sty', 'texlive-science'],
  ['algorithm2e.sty', 'texlive-science'],
  ['siunitx.sty', 'texlive-science'],
  // texlive-publishers
  ['ieeetran.cls', 'texlive-publishers'],
  ['acmart.cls', 'texlive-publishers'],
  // texlive-bibtex-extra
  ['biblatex.sty', 'texlive-bibtex-extra'],
  // Engine-specific packages
  ['luatexbase.sty', 'texlive-luatex'],
  ['fontspec.sty', 'texlive-xetex texlive-luatex'],
]);

export function texInstallationInstructions(platform = process.platform) {
  if (platform === 'win32') {
    return 'Install MiKTeX or TeX Live and ensure pdflatex/xelatex is available on PATH.';
  }
  if (platform === 'linux') {
    return `Install TeX Live:\n  ${LINUX_TEX_INSTALL_COMMAND}`;
  }
  return 'Install TeX Live and ensure pdflatex/xelatex is available on PATH.';
}

function hintForMessage(message, platform) {
  if (/Unicode character\s+.+\(U\+[0-9A-F]+\)/i.test(message)) {
    return 'Replace pasted Unicode subscripts/symbols with LaTeX math (e.g. $T_{\\mathrm{max}}$) or switch engine to XeLaTeX/LuaLaTeX.';
  }
  const match = MISSING_FILE_ERROR_RE.exec(message);
  if (!match) return '';
  const missingFile = match[1].toLowerCase();
  const pkg = TEXLIVE_PACKAGE_HINTS.get(missingFile);
  if (platform === 'win32') {
    return `Install the missing TeX package "${match[1]}" with MiKTeX Console or TeX Live Manager.`;
  }
  if (platform === 'linux') {
    if (pkg) return `Install with: sudo apt install -y ${pkg}`;
    return `Install the missing TeX package providing "${match[1]}" (e.g. sudo apt install -y texlive-latex-extra texlive-fonts-extra).`;
  }
  return `Install the missing TeX package "${match[1]}" using your TeX distribution's package manager.`;
}

function normalizeFilePath(rawFile, projectDir) {
  if (!rawFile) return null;
  const cleaned = rawFile.trim().replace(/^["']|["']$/g, '').replace(/^\.\//, '');
  if (!cleaned) return null;
  if (!projectDir) return cleaned;

  const resolvedProject = path.resolve(projectDir);
  const resolvedFile = path.isAbsolute(cleaned)
    ? path.resolve(cleaned)
    : path.resolve(resolvedProject, cleaned);
  const relative = path.relative(resolvedProject, resolvedFile);
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    return relative.split(path.sep).join('/');
  }
  return cleaned;
}

function dedupeDiagnostics(items) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = `${item.severity}|${item.file ?? ''}|${item.line ?? ''}|${item.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
}

const SYSTEM_TEX_PATH_RE = /(?:^|\/)(?:texmf-dist|texlive|miktex)\//i;
const WARNING_STOP_RE = /^(?:!|Latexmk:|Output written|Transcript written|Collected error|Runaway|See the )/i;

function pickActiveProjectFile(fileStack, projectDir) {
  for (let i = fileStack.length - 1; i >= 0; i -= 1) {
    const candidate = fileStack[i];
    if (SYSTEM_TEX_PATH_RE.test(candidate)) continue;
    return normalizeFilePath(candidate, projectDir);
  }
  return fileStack.length ? normalizeFilePath(fileStack[fileStack.length - 1], projectDir) : null;
}

function trackCurrentFile(line, fileStack) {
  let match;
  FILE_STACK_TOKEN_RE.lastIndex = 0;
  while ((match = FILE_STACK_TOKEN_RE.exec(line)) !== null) {
    fileStack.push(match[1]);
  }
  // Pop heuristically when closing parens exceed opening parens on the line.
  const opens = (line.match(/\(/g) || []).length;
  const closes = (line.match(/\)/g) || []).length;
  let pops = closes - opens;
  while (pops > 0 && fileStack.length > 0) {
    fileStack.pop();
    pops -= 1;
  }
}

export function parseDiagnostics(text, { projectDir = '', platform = process.platform } = {}) {
  if (!text || typeof text !== 'string') return [];

  const lines = text.split(/\r?\n/);
  const diagnostics = [];
  const fileStack = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) continue;

    // 1. -file-line-error format: ./main.tex:12: Undefined control sequence.
    const fileLineMatch = FILE_LINE_ERROR_RE.exec(trimmed);
    if (fileLineMatch) {
      const file = normalizeFilePath(fileLineMatch[1], projectDir);
      const lineNum = Number.parseInt(fileLineMatch[2], 10);
      const message = fileLineMatch[3].trim();
      let excerpt = '';
      if (i + 1 < lines.length && lines[i + 1].trim() && !lines[i + 1].startsWith('!')) {
        excerpt = lines[i + 1].trim().slice(0, 200);
      }
      const hint = hintForMessage(message, platform);
      diagnostics.push({
        severity: 'error',
        file,
        line: Number.isFinite(lineNum) ? lineNum : null,
        message,
        excerpt,
        ...(hint && { hint }),
      });
      continue;
    }

    // 2. Classic TeX error: ! Undefined control sequence. followed eventually by l.12 ...
    const classicMatch = CLASSIC_ERROR_RE.exec(trimmed);
    if (classicMatch) {
      const message = classicMatch[1].trim();
      let lineNum = null;
      let excerpt = '';
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j += 1) {
        const nextTrimmed = lines[j].trim();
        const errLineMatch = ERROR_LINE_RE.exec(nextTrimmed);
        if (errLineMatch) {
          lineNum = Number.parseInt(errLineMatch[1], 10);
          excerpt = errLineMatch[2].trim().slice(0, 200);
          break;
        }
        if (FILE_LINE_ERROR_RE.test(nextTrimmed) || CLASSIC_ERROR_RE.test(nextTrimmed)) {
          break;
        }
      }
      const activeFile = pickActiveProjectFile(fileStack, projectDir);
      const hint = hintForMessage(message, platform);
      diagnostics.push({
        severity: 'error',
        file: activeFile,
        line: Number.isFinite(lineNum) ? lineNum : null,
        message,
        excerpt,
        ...(hint && { hint }),
      });
      continue;
    }

    // 3. LaTeX / Package / Class warnings (may continue onto next line with "on input line N.")
    const warningMatch = LATEX_WARNING_RE.exec(trimmed);
    if (warningMatch) {
      let message = `${warningMatch[1]} Warning: ${warningMatch[2].trim()}`;
      let lookahead = i + 1;
      while (!message.endsWith('.') && lookahead < Math.min(lines.length, i + 3)) {
        const cont = lines[lookahead].trim();
        if (!cont || WARNING_STOP_RE.test(cont) || LATEX_WARNING_RE.test(cont) || BOX_WARNING_RE.test(cont)) {
          break;
        }
        if (WARNING_LINE_RE.test(cont) || /^[A-Za-z(]/.test(cont)) {
          message += ` ${cont}`;
          lookahead += 1;
          if (cont.endsWith('.')) break;
        } else {
          break;
        }
      }
      const lineMatch = WARNING_LINE_RE.exec(message);
      const lineNum = lineMatch ? Number.parseInt(lineMatch[1], 10) : null;
      const activeFile = pickActiveProjectFile(fileStack, projectDir);

      let kind = 'warning';
      if (UNDEFINED_REF_RE.test(message) || UNDEFINED_CITE_RE.test(message)) {
        kind = 'warning';
      }

      diagnostics.push({
        severity: kind,
        file: activeFile,
        line: Number.isFinite(lineNum) ? lineNum : null,
        message: message.slice(0, 300),
        excerpt: '',
      });
      continue;
    }

    // 4. Overfull / Underfull box warnings
    const boxMatch = BOX_WARNING_RE.exec(trimmed);
    if (boxMatch) {
      const boxLineMatch = BOX_LINES_RE.exec(trimmed);
      const lineNum = boxLineMatch ? Number.parseInt(boxLineMatch[1], 10) : null;
      const activeFile = pickActiveProjectFile(fileStack, projectDir);
      diagnostics.push({
        severity: 'warning',
        file: activeFile,
        line: Number.isFinite(lineNum) ? lineNum : null,
        message: trimmed.slice(0, 300),
        excerpt: '',
      });
      continue;
    }

    trackCurrentFile(line, fileStack);
  }

  return dedupeDiagnostics(diagnostics);
}
