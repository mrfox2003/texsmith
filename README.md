![TeXsmith — Offline LaTeX studio](docs/banner.png)

# TeXsmith

**Offline LaTeX studio for Windows & Linux — write, compile, and preview PDFs on your own machine with SyncTeX, live diagnostics, and zero cloud setup.**

TeXsmith combines `texbuild` (a direct multi-pass LaTeX CLI runner around TeX Live / MiKTeX), a local-only editor powered by CodeMirror 6 and PDF.js, and a native Tauri desktop app that bundles Node.js for zero-setup launch. Nothing is hosted or exposed beyond `127.0.0.1`.

---

## Screenshots

| Dark Theme | Light Theme |
| :---: | :---: |
| ![TeXsmith editor and PDF preview (Dark)](docs/screenshots/editor-dark.png) | ![TeXsmith editor and PDF preview (Light)](docs/screenshots/editor-light.png) |
| ![About TeXsmith (Dark)](docs/screenshots/about-dark.png) | ![About TeXsmith (Light)](docs/screenshots/about-light.png) |

---

## Quick Start

### Option 1: Desktop App (Windows & Linux)
Download the latest prebuilt artifact (`texsmith-v<version>-windows` or `texsmith-v<version>-linux`) from [GitHub Actions](https://github.com/mrfox2003/texsmith/actions) or [Releases](https://github.com/mrfox2003/texsmith/releases):

- **Windows:** Run the NSIS setup `.exe`.
  - On first launch, if `pdflatex` is missing, TeXsmith opens the **Set up LaTeX compiler** wizard with a one-click **Install automatically** button that:
    1. Installs **MiKTeX** via `winget` (no `latexmk` or Strawberry Perl required)
    2. Enables MiKTeX silent on-the-fly package & font installation (`AutoInstall=1`)
  - Streams live progress, then prompts you to close and reopen TeXsmith so Windows loads the updated `PATH`.
  - Saved projects live in `Documents\TeXsmith\projects` (automatically follows OneDrive redirection).
  - Upgrading safely stops any running `node-runtime.exe` process before replacing files.
  - Uninstalling prompts explicitly before deleting `Documents\TeXsmith` or MiKTeX (both default to **No**).
- **Linux:** Install the `.deb` package (requires WebKitGTK runtime libraries).
  - Install TeX Live once on Ubuntu/Debian (includes fonts, BibTeX/Biber, science/algorithm packages, IEEE/ACM publisher classes, XeLaTeX, and LuaLaTeX):

```bash
sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-pictures texlive-science texlive-publishers texlive-bibtex-extra texlive-lang-english texlive-xetex texlive-luatex
```

> After installing TeX once, everything works completely offline.

### Option 2: Run from Source (Local Browser UI)

Requirements: Node.js 20+ and TeX Live / MiKTeX (`pdflatex`/`xelatex`/`lualatex`).

```bash
npm install
npm run ui
```

`postinstall` automatically builds the local CodeMirror 6 bundle (`ui/vendor/codemirror.mjs`). Open `http://127.0.0.1:4173`. The server binds to `127.0.0.1` only.

---

## Features

- **Slim frameless IDE titlebar:**
  - Single-row `38px` topbar with compact logo, menus, live version & active file title (`TeXsmith v<version> · <project> — <file>`), icon-only **Editor / Split / PDF** layout switcher, **Force restart app**, and theme toggle.
  - Integrated drag-to-move, double-click-to-maximize, and flush **Minimize / Maximize / Close** window controls inside the desktop app (hidden automatically in browser mode).
- **Top menu bar:** `File · Edit · Insert · View · Format · Help · About`
  - **Help** includes Keyboard shortcuts, Compiler & engines, **Dependencies…**, **Troubleshooting & FAQ**, and **Report a bug / Contribute…**.
  - **About** sits directly in the topbar with version info, developer links (opening safely in your default browser from the desktop app), and a manual **Check for updates** button.
- **First-run LaTeX setup wizard:**
  - Status pills for `pdfLaTeX`, `XeLaTeX`, `LuaLaTeX`, `BibTeX`, `Biber`, and `SyncTeX`.
  - One-click Windows MiKTeX install with animated progress bar, live streaming `winget` output, step counter (`1/2`–`2/2`), inline **Copy** button, and clear post-install restart banner.
- **Built-in Dependencies manager (`Help → Dependencies…`):**
  - Shows installed vs. missing status for engines/tools (`pdfLaTeX`, `XeLaTeX`, `LuaLaTeX`, `BibTeX`, `Biber`, `SyncTeX`).
  - On Windows with MiKTeX, lets you install, reinstall, or remove MiKTeX itself and common packages (`biber`, `biblatex`, `fontawesome5`, `ieeetran`, `acmart`, `algorithms`, `moderncv`, `pgf`).
  - Automatically syncs the MiKTeX package database if a package is unknown and refreshes the FNDB (`initexmf --update-fndb`) after install so status updates immediately without restarting.
- **Signed OTA auto-updates (Desktop App):**
  - Quietly checks GitHub Releases on startup and prompts with **Update now / Later** when a newer stable version is available.
  - Uses strict semver comparison (never downgrades test builds), skips draft/prerelease builds, avoids interrupting open dialogs or active compiles, and warns if you have unsaved changes before restarting.
- **Multi-project & folder workspace:**
  - Create blank projects (`+`), upload entire local folders preserving nested subfolders, or import `.zip` archives (`File → Import ZIP archive…`, 25 MB compressed / 50 MB uncompressed cap).
  - Supports text files (`.tex`, `.bib`, `.sty`, `.cls`, `.bst`, `.def`, `.cfg`, `.txt`, `.md`, `.csv`, `.json`) and binary assets (`.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.svg`, `.pdf`, `.eps`).
  - Rename/move and delete files, whole folders, and projects (protects only the last remaining project and the last remaining `.tex` file; `main.tex` can be deleted when another `.tex` file exists).
  - Custom entry detection: imported projects without `main.tex` compile their actual `.tex` file directly.
- **Collapsible icon rail:** **Files**, **Search in files**, **Outline** (`\section`–`\paragraph` and `\label`), **History** (local `.history/` snapshots with diff modal and restore), and **Settings** (theme, compiler engine, document font presets, auto-compile, and **Force restart app**).
- **CodeMirror 6 editor (bundled locally, zero CDN):**
  - LaTeX syntax highlighting, line numbers, bracket matching, code folding, autocomplete snippets, and inline diagnostic markers.
  - Single-row formatting & insert toolbar (`Undo`, `Redo`, headings, bold, italic, inline math, 20-symbol picker, link, citation, reference, figure, list, table, search).
  - Closeable open file tabs bar above the editor.
  - Debounced auto-save (`700ms`) with external-modification conflict checks (`expectedMtimeMs`), plus optional background auto-compile (`1200ms`).
- **PDF.js preview (served locally, zero CDN):**
  - Lazy viewport-based rendering (`IntersectionObserver`) and selectable text layer.
  - Editable page input, **Fit Width** / **Fit Page** presets, `Ctrl/Cmd+scroll` zoom, and `ResizeObserver` auto-refit.
  - Bidirectional **SyncTeX** (`→` / `←` buttons on the center divider, plus double-click anywhere on a PDF page to jump to source).
- **Live compile output, Issues & copy tools:**
  - Streams compiler output live while building (`GET /api/compile/status`) with an elapsed timer.
  - Runs a **direct multi-pass Node runner** (`pdflatex` / `xelatex` / `lualatex` + `bibtex` / `biber`, up to 3 passes) so Table of Contents, List of Figures, and citations complete cleanly without `latexmk` or Strawberry Perl.
  - Shows a green **`Compiled`** pill whenever a PDF is produced; errors and warnings remain inspectable in the **Issues** tab.
  - One-click **`Copy issues`** and **`Copy output`** buttons inside the drawer.
  - OS-aware missing-package hints (MiKTeX / TeX Live Manager on Windows, `apt` on Linux) and inline hints for pasted Unicode subscripts/symbols (`U+XXXX`).
- **Engine selection:** Defaults to **XeLaTeX** in the UI (handles Unicode subscripts and modern fonts natively) with automatic fallback to **pdfLaTeX** if XeLaTeX is not installed.
- **Themes & polish:** Light / Dark / System theme with frosted glass styling, draggable split-pane resizers, startup loading splash screen, rounded-square badge icon across app/taskbar/installer/uninstaller, and **Force restart app** with unsaved-changes confirmation.

---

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

- `--entry <file>` — Root `.tex` file to compile (default: `main.tex`). Outputs `build/<basename>.pdf` and `build/<basename>.log`.
- `--engine <name>` — Compiler engine: `pdflatex` (CLI default), `xelatex`, or `lualatex`.
- `--json` — Print machine-readable JSON output with structured diagnostics.
- `--open` — Open the compiled PDF after a successful build.
- `--clean` — Remove the project's `build/` directory.
- `-h`, `--help` — Show usage.

Run `npm link` once if you want `texbuild` available globally.

---

## Desktop App Development & Releases

For building the desktop app locally, install Rust and the platform's Tauri prerequisites (GTK/WebKitGTK dev libraries on Linux, or MSVC C++ build tools on Windows):

```bash
npm run app        # run Tauri dev shell
npm run build:app  # bundle Node runtime + build native installers
```

- **Linux:** produces `.deb`.
- **Windows:** produces NSIS setup `.exe` (with custom icon, upgrade process cleanup, and optional projects/MiKTeX removal prompts on uninstall).
- **CI & Releases:** `.github/workflows/build.yml` verifies version sync, runs tests on Linux, builds both native installers on `ubuntu-22.04` and `windows-latest`, and on `v*` tag pushes publishes a GitHub Release with the `.exe`, `.exe.sig`, `.deb`, and signed updater manifest `latest.json` (`node-runtime.exe` is excluded from release assets).

### Versioning (Single Source of Truth)

The app version lives in the root [`VERSION`](VERSION) file (exposed at runtime via `GET /api/version` for the titlebar, About dialog, update checker, and CI artifact names).

To bump the version everywhere at once:

```bash
# 1. Edit VERSION (e.g. 0.2.0)
# 2. Sync package.json, src-tauri/tauri.conf.json, and src-tauri/Cargo.toml:
npm run version:sync

# Check whether all files match VERSION:
npm run version:check
```

---

## Environment Variables

- `PORT` — override the local UI port (default: `4173`).
- `TEXSMITH_PROJECTS_DIR` — override the projects root directory (default: `./projects`).
- `TEXSMITH_PROJECT_DIR` — override the default project path (default: `<projectsDir>/main`).
- `TEXSMITH_COMPILE_TIMEOUT_MS` — compile timeout in milliseconds (default: `180000`).

---

## Keyboard Shortcuts

- `Ctrl/Cmd+S` — Save current file
- `Ctrl/Cmd+Enter` — Recompile project
- `Ctrl/Cmd+F` — Find & replace in editor
- `Ctrl/Cmd+/` — Toggle `%` line comment
- `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y` — Undo / Redo
- `Ctrl/Cmd+Scroll` — Zoom PDF preview
- Double-click PDF — Inverse SyncTeX jump to source line

---

## Troubleshooting

- **App fails to open on Windows:** Check `%TEMP%\texsmith-startup.log` (fatal startup errors also show a native error dialog).
- **Compiler or packages not found:** Use the first-run setup dialog or **Help → Dependencies…**, then close and reopen TeXsmith if you just installed MiKTeX so it picks up the new `PATH`.
- **Unicode character error (e.g. `U+2090`):** Switch engine to **XeLaTeX** / **LuaLaTeX**, or replace pasted Unicode subscripts with LaTeX math (e.g. `$T_{\mathrm{max}}$`).
- **`"So far, you have not checked for MiKTeX updates"`:** Harmless MiKTeX notice; open **MiKTeX Console → Updates → Check for updates** once to clear it.
- **More help:** Open **Help → Troubleshooting & FAQ** inside the app.

---

## Safety & Architecture

- Bound exclusively to `127.0.0.1` (local-only tool).
- Shell escape is disabled on every compiler engine (`-no-shell-escape` and `shell_escape=f`).
- Compiles run directly in `nonstopmode` (up to 3 passes with automatic `bibtex`/`biber` detection) so non-fatal issues still produce complete multi-pass PDFs while surfacing diagnostics in **Issues**.
- Compile lock prevents concurrent builds/mutations; hung compiles are terminated as a process tree on timeout (`taskkill` with `windowsHide` / `CREATE_NO_WINDOW` on Windows, process group kill on Unix).
- Signed OTA updater verifies release signatures with Tauri's embedded public key before installing.
- Strict path-traversal, dotfile, `build/`, symlink, and size protections across file, folder, asset, and pure-JS ZIP import (`fflate`) routes.
- Atomic temp-file-and-rename writes for text files; exclusive `wx` creation for new files and assets.
- `projects/`, `node_modules/`, `ui/vendor/`, `src-tauri/binaries/`, and `src-tauri/target/` are git-ignored.

---

## Tests

```bash
npm test
```

Runs 57 automated tests covering diagnostics parsing (including Windows/Linux hints), `texbuild` CLI (`--json`, `--engine`, `--entry`, `--clean`, direct multi-pass BibTeX reruns), version endpoint, install status, dependencies API, and the local UI server API (uses fake `synctex`/engine/bibliography binaries so tests run without TeX Live).

---

## Contributing & Bug Reports

- **Report a bug:** Click **Copy issues** or **Copy output** in the app (or check `%TEMP%\texsmith-startup.log` on Windows) and open an issue at [github.com/mrfox2003/texsmith/issues/new](https://github.com/mrfox2003/texsmith/issues/new) with your OS, TeXsmith version, compiler engine, steps to reproduce, and log output.
- **Contribute:** Fork the repository, create a branch, make your changes, verify with `npm test` and `npm run version:check`, and open a Pull Request.

---

## Developer

- **Name:** Niranjan BR
- **GitHub:** [@mrfox2003](https://github.com/mrfox2003)
- **Repository:** https://github.com/mrfox2003/texsmith

## License

Licensed under the [MIT License](LICENSE.md).
