# TeXsmith

**Local-first LaTeX studio for offline authoring.**

TeXsmith is a local-only LaTeX toolchain combining `texbuild` (a CLI wrapper around TeX Live and `latexmk`) with a polished local browser UI powered by CodeMirror 6 and PDF.js. Nothing is hosted or exposed beyond `127.0.0.1`.

## Requirements

- Node.js 20+ for running from source (desktop installers bundle Node.js)
- TeX Live with `latexmk` and pdfLaTeX (optional: XeLaTeX, LuaLaTeX, `synctex`)

Install the local dependencies:

```bash
npm install
```

Install TeX Live once on Ubuntu/Debian (includes fonts, BibTeX, science/algorithm packages, publisher classes, XeLaTeX, LuaLaTeX, and `latexmk`):

```bash
sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-pictures texlive-science texlive-publishers texlive-bibtex-extra texlive-lang-english texlive-xetex texlive-luatex latexmk
```

After installation, everything works completely offline.

## CLI Usage (`texbuild`)

```bash
./texbuild projects/main
./texbuild projects/main --entry paper.tex
./texbuild projects/main --engine xelatex
./texbuild projects/main --json
./texbuild projects/main --open
./texbuild projects/main --clean
./texbuild --help
```

Output goes to `<project-dir>/build/`:

```text
projects/main/
  main.tex
  build/
    main.pdf
    main.log
    main.synctex.gz
```

Options:

- `--entry <file>` Root `.tex` file to compile (default: `main.tex`). Outputs `build/<basename>.pdf` and `build/<basename>.log`.
- `--engine <name>` Compiler engine: `pdflatex` (default), `xelatex`, or `lualatex`.
- `--json` Print machine-readable JSON output with structured diagnostics.
- `--open` Open the compiled PDF after a successful build.
- `--clean` Remove the project's `build/` directory.
- `-h`, `--help` Show usage.

Run `npm link` once if you want `texbuild` available globally.

## Local UI

Start the local-only editor:

```bash
npm install
npm run build:editor
npm run ui
```

Open `http://127.0.0.1:4173`. The server binds to `127.0.0.1` only.

## Desktop App

The Tauri desktop app wraps the existing UI and launches a bundled Node runtime and local server. Users do not need Node.js installed, but must install TeX Live on Linux or MiKTeX/TeX Live on Windows. The server remains bound to `127.0.0.1`; project files are stored in the user's Documents folder under `TeXsmith/projects`.

For development, install Rust and the platform's Tauri prerequisites (GTK/WebKitGTK development libraries on Linux or the Windows C++ build tools), then run:

```bash
npm run app
```

Build installers on their native operating systems:

```bash
npm run build:app
```

- Linux builds produce an AppImage and Debian `.deb` package. Linux requires GTK/WebKitGTK development libraries to build and WebKitGTK runtime libraries to run.
- Windows builds produce NSIS setup `.exe` and MSI installers. Windows requires WebView2; the installer can bootstrap it if needed.
- The GitHub Actions workflow builds both platforms from the same revision using native Linux and Windows runners. Unsigned artifacts are suitable for testing; public distribution may require code signing.

### Environment Variables

- `PORT` — override the local UI port (default: `4173`).
- `TEXSMITH_PROJECTS_DIR` — override the projects root directory (default: `./projects`).
- `TEXSMITH_PROJECT_DIR` — override the default project path (default: `<projectsDir>/main`).
- `TEXSMITH_COMPILE_TIMEOUT_MS` — compile timeout in milliseconds (default: `60000`).

### Features

- **Topbar menu bar:** `File · Edit · Insert · View · Format · Help` (including Keyboard Shortcuts, Compiler & Engine status, and About dialogs).
- **Multi-project & folder workspace:**
  - Create blank projects (`+`), upload an entire local folder preserving nested subfolders, or import `.zip` archives (`File → Import ZIP archive…`, 25 MB compressed / 50 MB uncompressed cap).
  - Supports text files (`.tex`, `.bib`, `.sty`, `.cls`, `.bst`, `.def`, `.cfg`, `.txt`, `.md`, `.csv`, `.json`) and binary assets (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.eps`).
  - Rename/move and delete files, whole folders, and projects (protects only the last remaining project and the last remaining `.tex` file; `main.tex` can be deleted when another `.tex` file exists).
  - Custom entry detection: imported projects without `main.tex` compile their actual `.tex` file directly without creating a fake `main.tex`.
- **Collapsible icon rail:** Switch between **Files**, **Search in files**, **Outline** (`\section`–`\paragraph` and `#labels`), **History** (local `.history/` snapshots with line-by-line diff modal and restore), and **Settings** (theme, compiler engine, document font presets, auto-compile, and force restart).
- **CodeMirror 6 editor (bundled locally, zero CDN):**
  - LaTeX syntax highlighting, line numbers, bracket matching, code folding, autocomplete snippets, and inline diagnostic markers.
  - Single-row formatting & insert toolbar (`Undo`, `Redo`, headings, bold, italic, inline math, 20-symbol picker, link, citation, reference, figure, list, table, search).
  - Closeable open file tabs bar above the editor.
  - Debounced auto-save (`700ms`) with external-modification conflict checks (`expectedMtimeMs`), plus optional background auto-compile (`1200ms`).
- **PDF.js preview (served locally, zero CDN):**
  - Lazy viewport-based rendering (`IntersectionObserver`) and selectable text layer.
  - Editable page input, **Fit Width** / **Fit Page** presets, `Ctrl/Cmd+scroll` zoom, and `ResizeObserver` auto-refit.
  - Bidirectional **SyncTeX** (`→` / `←` buttons on the center divider, plus double-click anywhere on a PDF page to jump to source).
  - Collapsible **Output / Issues** frosted glass drawer toggled from the PDF toolbar, with compact stacked diagnostic rows and missing-package install hints.
- **Themes & layout:** Light / Dark / System theme with frosted glass styling, draggable split-pane resizers, **Editor / Split / PDF** layout switcher, startup loading splash screen, and a **Force restart** server button with unsaved-changes confirmation.

### Keyboard Shortcuts

- `Ctrl/Cmd+S` — Save current file
- `Ctrl/Cmd+Enter` — Recompile project
- `Ctrl/Cmd+F` — Find & replace in editor
- `Ctrl/Cmd+/` — Toggle `%` line comment
- `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` — Undo / Redo
- `Ctrl/Cmd+Scroll` — Zoom PDF preview
- Double-click PDF — Inverse SyncTeX jump to source line

## Safety

- Bound exclusively to `127.0.0.1` (local-only tool).
- Shell escape is disabled on every compiler engine (`-no-shell-escape` and `shell_escape=f`).
- `latexmk` runs in `nonstopmode` so non-fatal issues (like missing images) still produce a draft PDF with warnings/errors surfaced in `Issues`.
- Compile lock prevents concurrent builds/mutations; hung compiles are terminated as a process tree on timeout.
- Strict path-traversal, dotfile, `build/`, symlink, and size protections across file, folder, asset, and ZIP import routes.
- Atomic temp-file-and-rename writes for text files; exclusive `wx` creation for new files and assets.
- `projects/`, `node_modules/`, and `ui/vendor/` are git-ignored.

## Tests

```bash
npm test
```

Runs 56 automated tests covering diagnostics parsing, `texbuild` CLI (`--json`, `--engine`, `--entry`, `--clean`), and the local UI server API (uses fake `latexmk`/`synctex`/engine binaries so tests run without TeX Live).

## Developer

- **Name:** Niranjan BR
- **GitHub:** [@mrfox2003](https://github.com/mrfox2003)
- **Repository:** https://github.com/mrfox2003/texsmith
