# TeXsmith

**Offline LaTeX compilation, built for AI-assisted authoring.**

TeXsmith is a local-first LaTeX toolchain. It provides `texbuild`, a small CLI that compiles a project with TeX Live and `latexmk`, plus a small local-only editor UI. Nothing is hosted or exposed externally.

## Requirements

- Node.js 20+
- TeX Live with `latexmk` and pdfLaTeX

Run `npm install` once to install the local PDF.js preview dependency.

Install TeX Live once on Ubuntu/Debian:

```bash
sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-pictures texlive-science texlive-publishers texlive-bibtex-extra texlive-lang-english texlive-xetex texlive-luatex latexmk
```

After installation, compiling works offline.

## Usage

```bash
./texbuild projects/main
./texbuild projects/main --open
./texbuild projects/main --clean
./texbuild --help
```

Each project is a directory containing `main.tex`. Output goes to `build/`:

```text
projects/main/
  main.tex
  build/
    main.pdf
    main.log
```

Options:

- `--open` opens the PDF after a successful build.
- `--clean` removes the project's `build/` directory.
- `-h`, `--help` shows usage.

Run `npm link` once if you want `texbuild` available globally.

## Local UI

Start the local-only editor:

```bash
npm install
npm run ui
```

Open `http://127.0.0.1:4173`. The server binds to `127.0.0.1` only; it is not hosted or reachable from other machines. The UI edits the selected project under `projects/` (default `projects/main`) and previews its `build/main.pdf`.

Controls:

- The `Projects` sidebar lists each project folder with a collapsible `.tex` file list. Click a `.tex` file to open it; the active project expands automatically and the active file is highlighted. The top bar shows the active project path and the editor header shows the active filename.
- The `+` button in the `Projects` header creates a new project with a starter `main.tex`. Project-row icons add a new `.tex` file, upload a local `.tex` file, or delete the project when more than one exists; file-row trash icons delete non-`main.tex` files. New files and uploads open automatically, and duplicate names are rejected.
- Deletions ask for confirmation. The last remaining project and `main.tex` are protected; deleting the active file opens `main.tex`, and deleting the active project loads another project. Unsaved changes are called out before deletion.
- Switching projects or `.tex` files with unsaved edits offers `Save & Switch`, `Discard & Switch`, or `Cancel`; saving here writes the current `.tex` file without compiling.
- `Recompile` in the PDF toolbar or `Ctrl/Cmd+Enter` saves the open `.tex` file and compiles `main.tex`, then refreshes the PDF preview. Switching files within the same project keeps the current PDF preview and zoom.
- `Save PDF`, the download icon in the PDF toolbar, or `Ctrl/Cmd+S` saves the open `.tex` file, compiles `main.tex`, and opens a native Save dialog in Chrome/Edge (or downloads `main.pdf` in other browsers).
- The page arrows and counter navigate the rendered PDF; the minus and plus buttons adjust preview zoom.
- `Tab` inserts two spaces in the editor.

Projects are direct subfolders of `projects/`; only direct `.tex` files in each project root are listed. `main.tex` is the build entrypoint and cannot be deleted. Uploads are read as UTF-8 `.tex` files within the 2 MB request limit. Set `TEXSMITH_PROJECTS_DIR` to use another projects root.

PDF rendering uses PDF.js served locally from `node_modules/pdfjs-dist`; the UI does not load scripts from a CDN.

`projects/` is ignored by git so local papers and demos stay out of the repository. Set `PORT=5000 npm run ui` to use a different local port.

## Safety

- Shell escape is disabled (`-no-shell-escape` and `shell_escape=f`).
- `latexmk` runs in nonstop mode and halts on the first error.
- All generated files stay inside the project's `build/` directory.

## AI workflow

The compiler is intentionally separate from AI automation. An agent can edit files under `projects/<name>/`, run `texbuild`, read the log, fix errors, and compile again. Phase 2 will add the agent loop and machine-readable output on top of this CLI.

## Tests

```bash
npm test
```

The tests use a fake `latexmk`, so they run without TeX Live installed.
