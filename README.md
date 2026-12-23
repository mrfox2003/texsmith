# TeXsmith

**Offline LaTeX compilation, built for AI-assisted authoring.**

TeXsmith is a local-first LaTeX toolchain. Phase 1 is `texbuild`, a small CLI that compiles a project with TeX Live and `latexmk` without Overleaf, a browser, or a hosted service.

## Requirements

- Node.js 20+
- TeX Live with `latexmk` and pdfLaTeX

Install TeX Live once on Ubuntu/Debian:

```bash
sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-pictures latexmk
```

After installation, compiling works offline.

## Usage

```bash
./texbuild projects/demo
./texbuild projects/demo --open
./texbuild projects/demo --clean
./texbuild --help
```

Each project is a directory containing `main.tex`. Output goes to `build/`:

```text
projects/demo/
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
