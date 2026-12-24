import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  toggleComment,
  undo,
} from '@codemirror/commands';
import {
  StreamLanguage,
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { openSearchPanel, search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { lintGutter, setDiagnostics } from '@codemirror/lint';

const LATEX_COMPLETIONS = [
  { label: '\\documentclass', type: 'keyword', apply: '\\documentclass{article}' },
  { label: '\\usepackage', type: 'keyword', apply: '\\usepackage{}' },
  { label: '\\begin', type: 'keyword', apply: '\\begin{document}\n  \n\\end{document}' },
  { label: '\\begin{itemize}', type: 'snippet', apply: '\\begin{itemize}\n  \\item \n\\end{itemize}' },
  { label: '\\begin{enumerate}', type: 'snippet', apply: '\\begin{enumerate}\n  \\item \n\\end{enumerate}' },
  { label: '\\begin{figure}', type: 'snippet', apply: '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{}\n  \\caption{}\n  \\label{fig:}\n\\end{figure}' },
  { label: '\\begin{table}', type: 'snippet', apply: '\\begin{table}[htbp]\n  \\centering\n  \\caption{}\n  \\label{tab:}\n  \\begin{tabular}{ll}\n    \n  \\end{tabular}\n\\end{table}' },
  { label: '\\begin{equation}', type: 'snippet', apply: '\\begin{equation}\n  \n\\end{equation}' },
  { label: '\\begin{align}', type: 'snippet', apply: '\\begin{align}\n  \n\\end{align}' },
  { label: '\\section', type: 'keyword', apply: '\\section{}' },
  { label: '\\subsection', type: 'keyword', apply: '\\subsection{}' },
  { label: '\\subsubsection', type: 'keyword', apply: '\\subsubsection{}' },
  { label: '\\paragraph', type: 'keyword', apply: '\\paragraph{}' },
  { label: '\\label', type: 'function', apply: '\\label{}' },
  { label: '\\ref', type: 'function', apply: '\\ref{}' },
  { label: '\\eqref', type: 'function', apply: '\\eqref{}' },
  { label: '\\cite', type: 'function', apply: '\\cite{}' },
  { label: '\\bibliography', type: 'keyword', apply: '\\bibliography{}' },
  { label: '\\bibliographystyle', type: 'keyword', apply: '\\bibliographystyle{plain}' },
  { label: '\\includegraphics', type: 'function', apply: '\\includegraphics[width=0.8\\linewidth]{}' },
  { label: '\\textbf', type: 'function', apply: '\\textbf{}' },
  { label: '\\textit', type: 'function', apply: '\\textit{}' },
  { label: '\\emph', type: 'function', apply: '\\emph{}' },
  { label: '\\texttt', type: 'function', apply: '\\texttt{}' },
  { label: '\\frac', type: 'function', apply: '\\frac{}{}' },
  { label: '\\sqrt', type: 'function', apply: '\\sqrt{}' },
  { label: '\\sum', type: 'function' },
  { label: '\\int', type: 'function' },
  { label: '\\alpha', type: 'constant' },
  { label: '\\beta', type: 'constant' },
  { label: '\\gamma', type: 'constant' },
  { label: '\\delta', type: 'constant' },
  { label: '\\lambda', type: 'constant' },
  { label: '\\sigma', type: 'constant' },
  { label: '\\theta', type: 'constant' },
  { label: '\\input', type: 'keyword', apply: '\\input{}' },
  { label: '\\include', type: 'keyword', apply: '\\include{}' },
  { label: '\\title', type: 'keyword', apply: '\\title{}' },
  { label: '\\author', type: 'keyword', apply: '\\author{}' },
  { label: '\\date', type: 'keyword', apply: '\\date{\\today}' },
  { label: '\\maketitle', type: 'keyword' },
  { label: '\\tableofcontents', type: 'keyword' },
];

function latexCompletionSource(context) {
  const word = context.matchBefore(/\\[a-zA-Z{]*/);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  return {
    from: word.from,
    options: LATEX_COMPLETIONS,
    validFor: /^\\[a-zA-Z{]*$/,
  };
}

const latexLanguage = StreamLanguage.define(stex);

const latexCommentData = EditorState.languageData.of(() => [
  { commentTokens: { line: '%' } },
]);

const theme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '13.5px',
    fontFamily: 'var(--font-mono)',
    backgroundColor: 'var(--surface)',
    color: 'var(--text)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.55',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '12px 0',
    caretColor: 'var(--accent)',
  },
  '.cm-line': {
    padding: '0 14px',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--surface-muted)',
    color: 'var(--muted)',
    borderRight: '1px solid var(--border)',
    fontSize: '12px',
  },
  '.cm-activeLine': {
    backgroundColor: 'rgba(20, 122, 61, 0.05)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'rgba(20, 122, 61, 0.1)',
    color: 'var(--text)',
  },
  '&.cm-focused': {
    outline: 'none',
    boxShadow: 'inset 0 0 0 2px rgba(20, 122, 61, 0.22)',
  },
  '.cm-panels': {
    backgroundColor: 'var(--surface-muted)',
    color: 'var(--text)',
    borderTop: '1px solid var(--border)',
    borderBottom: '1px solid var(--border)',
  },
  '.cm-search': {
    padding: '6px 10px',
    fontSize: '12.5px',
    fontFamily: 'var(--font-sans)',
  },
});

export function createLatexEditor(parent, { value = '', onChange, onSave, onCompile } = {}) {
  let suppressChange = false;
  const languageCompartment = new Compartment();

  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    history(),
    foldGutter(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    search({ top: true }),
    lintGutter(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    languageCompartment.of([latexLanguage, latexCommentData]),
    autocompletion({ override: [latexCompletionSource] }),
    theme,
    EditorState.tabSize.of(2),
    keymap.of([
      {
        key: 'Mod-s',
        run: () => {
          onSave?.();
          return true;
        },
      },
      {
        key: 'Mod-Enter',
        run: () => {
          onCompile?.();
          return true;
        },
      },
      {
        key: 'Mod-/',
        run: toggleComment,
      },
      indentWithTab,
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && !suppressChange) {
        onChange?.(update.state.doc.toString());
      }
    }),
  ];

  const view = new EditorView({
    state: EditorState.create({ doc: value, extensions }),
    parent,
  });

  return {
    getValue() {
      return view.state.doc.toString();
    },
    setValue(nextValue = '') {
      suppressChange = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: nextValue },
          selection: { anchor: 0 },
        });
      } finally {
        suppressChange = false;
      }
    },
    focus() {
      view.focus();
    },
    getCursorLine() {
      return view.state.doc.lineAt(view.state.selection.main.head).number;
    },
    undo() {
      undo(view);
      view.focus();
    },
    redo() {
      redo(view);
      view.focus();
    },
    openSearch() {
      openSearchPanel(view);
    },
    wrapSelection(prefix, suffix, placeholder = '') {
      const { from, to } = view.state.selection.main;
      const selected = view.state.doc.sliceString(from, to);
      const inner = selected || placeholder;
      const insert = `${prefix}${inner}${suffix}`;
      const selectStart = from + prefix.length;
      const selectEnd = selectStart + inner.length;
      view.dispatch({
        changes: { from, to, insert },
        selection: selected
          ? { anchor: from + insert.length }
          : { anchor: selectStart, head: selectEnd },
      });
      view.focus();
    },
    insertSnippet(text, cursorOffset = null) {
      const { from, to } = view.state.selection.main;
      const anchor = cursorOffset === null ? from + text.length : from + cursorOffset;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor },
      });
      view.focus();
    },
    jumpToLine(lineNumber) {
      const total = view.state.doc.lines;
      const clamped = Math.max(1, Math.min(total, Number(lineNumber) || 1));
      const line = view.state.doc.line(clamped);
      view.dispatch({
        selection: { anchor: line.from, head: line.to },
        effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
      });
      view.focus();
    },
    setDiagnosticsForFile(items, currentFile) {
      const doc = view.state.doc;
      const mapped = [];
      for (const item of items || []) {
        if (!item?.line) continue;
        const targetFile = item.file || 'main.tex';
        if (targetFile !== currentFile) continue;
        const lineNum = Math.max(1, Math.min(doc.lines, Number(item.line) || 1));
        const line = doc.line(lineNum);
        mapped.push({
          from: line.from,
          to: Math.max(line.from, line.to),
          severity: item.severity === 'error' ? 'error' : item.severity === 'warning' ? 'warning' : 'info',
          message: item.message || '',
        });
      }
      view.dispatch(setDiagnostics(view.state, mapped));
    },
    destroy() {
      view.destroy();
    },
  };
}
