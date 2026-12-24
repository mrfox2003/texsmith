const editorHost = document.querySelector('#editor-host');
let editorApi = null;
const statusEl = document.querySelector('#status');
const dirtyIndicator = document.querySelector('#dirty-indicator');
const saveButton = document.querySelector('#save-button');
const downloadPdfButton = document.querySelector('#download-pdf-button');
const COMPILE_PREFS_KEY = 'texsmith.compile.v1';
let compileEngine = 'xelatex';
let autoCompileOnSave = false;
try {
  const savedPrefs = JSON.parse(localStorage.getItem(COMPILE_PREFS_KEY) || 'null');
  if (savedPrefs && typeof savedPrefs === 'object') {
    if (['pdflatex', 'xelatex', 'lualatex'].includes(savedPrefs.engine)) {
      compileEngine = savedPrefs.engine;
    }
    autoCompileOnSave = Boolean(savedPrefs.autoCompileOnSave);
  }
} catch {
  // Ignore invalid storage entries.
}

function saveCompilePrefs() {
  try {
    localStorage.setItem(COMPILE_PREFS_KEY, JSON.stringify({ engine: compileEngine, autoCompileOnSave }));
  } catch {
    // Ignore storage quota errors.
  }
}

const compileButton = document.querySelector('#compile-button');
const compileMenuButton = document.querySelector('#compile-menu-button');
const compileMenu = document.querySelector('#compile-menu');
const autoCompileToggle = document.querySelector('#auto-compile-toggle');
const outputEl = document.querySelector('#output');
const outputPanel = document.querySelector('#output-panel');
const outputResizerEl = document.querySelector('#resizer-output');
const previewPane = document.querySelector('.preview-pane');
const issuesList = document.querySelector('#issues-list');
const issuesCount = document.querySelector('#issues-count');
const tabOutput = document.querySelector('#tab-output');
const tabIssues = document.querySelector('#tab-issues');
const cleanButton = document.querySelector('#clean-button');
const buildMeta = document.querySelector('#build-meta');
const previewEmpty = document.querySelector('#preview-empty');
const pdfPages = document.querySelector('#pdf-pages');
const pageInput = document.querySelector('#page-input');
const pageTotal = document.querySelector('#page-total');
const fitWidthButton = document.querySelector('#fit-width');
const fitPageButton = document.querySelector('#fit-page');
const zoomIndicator = document.querySelector('#zoom-indicator');
const prevPageButton = document.querySelector('#prev-page');
const nextPageButton = document.querySelector('#next-page');
const zoomOutButton = document.querySelector('#zoom-out');
const zoomInButton = document.querySelector('#zoom-in');
const editorTitle = document.querySelector('#editor-title');
const fileTabs = document.querySelector('#file-tabs');
const projectPath = document.querySelector('#project-path');
const projectTree = document.querySelector('#project-tree');
const unsavedDialog = document.querySelector('#unsaved-dialog');
const unsavedMessage = document.querySelector('#unsaved-message');
const saveSwitchButton = document.querySelector('#save-switch');
const discardSwitchButton = document.querySelector('#discard-switch');
const cancelSwitchButton = document.querySelector('#cancel-switch');
const newProjectButton = document.querySelector('#new-project-button');
const uploadProjectButton = document.querySelector('#upload-project-button');
const projectUpload = document.querySelector('#project-upload');
const refreshProjectsButton = document.querySelector('#refresh-projects-button');
const fileUpload = document.querySelector('#file-upload');
const inputDialog = document.querySelector('#input-dialog');
const inputForm = document.querySelector('#input-form');
const inputTitle = document.querySelector('#input-title');
const inputLabel = document.querySelector('#input-label');
const inputValue = document.querySelector('#input-value');
const inputError = document.querySelector('#input-error');
const inputCancel = document.querySelector('#input-cancel');
const inputConfirm = document.querySelector('#input-confirm');
const confirmDialog = document.querySelector('#confirm-dialog');
const confirmTitle = document.querySelector('#confirm-title');
const confirmMessage = document.querySelector('#confirm-message');
const confirmError = document.querySelector('#confirm-error');
const confirmCancel = document.querySelector('#confirm-cancel');
const confirmDelete = document.querySelector('#confirm-delete');

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.1;
const TREE_ICONS = {
  plus: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>',
  upload: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M5 20h14" /></svg>',
  rename: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" /></svg>',
  trash: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /><path d="M10 11v5" /><path d="M14 11v5" /></svg>',
};
const BINARY_ASSET_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.pdf', '.eps']);
const TEXT_FILE_EXTENSIONS = new Set(['.tex', '.bib', '.sty', '.cls', '.bst', '.def', '.cfg', '.txt', '.md', '.csv', '.json']);

function fileExt(name) {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot).toLowerCase() : '';
}

function isBinaryAsset(name) {
  return BINARY_ASSET_EXTENSIONS.has(fileExt(name));
}

function isSupportedTextFile(name) {
  return TEXT_FILE_EXTENSIONS.has(fileExt(name));
}

let dirty = false;
let saving = false;
let compiling = false;
let dialogBusy = false;
let projects = [];
let defaultProject = '';
const expandedProjects = new Set();
const expandedFolders = new Set();
let currentProject = '';
let currentFile = 'main.tex';
let currentEntry = 'main.tex';
let openTabs = [];
let currentFileMtimeMs = null;
let currentDiagnostics = [];
let outputDrawerOpen = false;
let activeOutputTab = 'output';
let pendingJumpLine = null;
let pendingTarget = null;
let inputTarget = null;
let inputBusy = false;
let confirmTarget = null;
let confirmBusy = false;
let uploadTargetProject = '';
let pdfjsPromise = null;
let pdfLoadingTask = null;
let pdfDocument = null;
let pdfPageObserver = null;
let currentPage = 1;
let zoom = 1;
let fitMode = 'width';
let renderToken = 0;

function setStatus(text, tone = '') {
  const value = String(text || '').trim();
  const isIdle = !value || value === 'Ready' || value === 'Ready.';
  statusEl.textContent = isIdle ? '' : value;
  statusEl.hidden = isIdle;
  if (tone && !isIdle) {
    statusEl.dataset.tone = tone;
  } else {
    delete statusEl.dataset.tone;
  }
}

function setDirty(nextDirty) {
  dirty = nextDirty;
  dirtyIndicator.textContent = nextDirty ? 'Unsaved changes' : '';
}

function setOutput(text) {
  outputEl.textContent = text || 'Ready.';
  outputEl.scrollTop = outputEl.scrollHeight;
}

function setOutputDrawer(open, tab = activeOutputTab) {
  outputDrawerOpen = open;
  activeOutputTab = tab;
  const showIssues = tab === 'issues';

  previewPane.classList.toggle('is-output-open', open);
  outputPanel.hidden = !open;
  outputResizerEl.hidden = !open;

  tabOutput.classList.toggle('is-active', open && !showIssues);
  tabOutput.setAttribute('aria-selected', String(open && !showIssues));
  tabIssues.classList.toggle('is-active', open && showIssues);
  tabIssues.setAttribute('aria-selected', String(open && showIssues));
  outputEl.hidden = showIssues;
  issuesList.hidden = !showIssues;
}

function setOutputTab(tab) {
  setOutputDrawer(true, tab);
}

function toggleOutputTab(tab) {
  if (outputDrawerOpen && activeOutputTab === tab) {
    setOutputDrawer(false, tab);
  } else {
    setOutputDrawer(true, tab);
  }
}

function renderDiagnostics(items = []) {
  currentDiagnostics = Array.isArray(items) ? items : [];
  const errors = currentDiagnostics.filter((item) => item.severity === 'error').length;
  const warnings = currentDiagnostics.filter((item) => item.severity === 'warning').length;
  const total = currentDiagnostics.length;

  issuesCount.textContent = String(total);
  issuesCount.hidden = total === 0;
  issuesCount.dataset.tone = errors > 0 ? 'error' : warnings > 0 ? 'warning' : '';

  if (total === 0) {
    const empty = document.createElement('p');
    empty.className = 'issues-empty';
    empty.textContent = 'No errors or warnings.';
    issuesList.replaceChildren(empty);
    syncEditorDiagnostics();
    return;
  }

  issuesList.replaceChildren(
    ...currentDiagnostics.map((item) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `issue-row is-${item.severity || 'info'}`;
      const canJump = Boolean(item.line);
      if (canJump) {
        row.dataset.file = item.file || 'main.tex';
        row.dataset.line = String(item.line);
      } else {
        row.disabled = true;
      }

      const severity = document.createElement('span');
      severity.className = 'issue-severity';
      severity.textContent = item.severity || 'info';

      const loc = document.createElement('span');
      loc.className = 'issue-location';
      const displayFile = item.file ? item.file.split('/').pop() : '';
      if (displayFile && item.line) {
        loc.textContent = `${displayFile}:${item.line}`;
        loc.title = `${item.file}:${item.line}`;
      } else if (displayFile) {
        loc.textContent = displayFile;
        loc.title = item.file;
      } else if (item.line) {
        loc.textContent = `line ${item.line}`;
      } else {
        loc.textContent = '';
      }

      const message = document.createElement('span');
      message.className = 'issue-message';
      message.textContent = item.message;

      row.append(severity, loc, message);
      if (item.hint) {
        const hint = document.createElement('span');
        hint.className = 'issue-hint';
        hint.textContent = item.hint;
        row.appendChild(hint);
      }
      return row;
    }),
  );
  syncEditorDiagnostics();
}

function getEditorValue() {
  return editorApi ? editorApi.getValue() : '';
}

function setEditorValue(nextValue = '') {
  editorApi?.setValue(nextValue);
}

function focusEditor() {
  editorApi?.focus();
}

function syncEditorDiagnostics() {
  editorApi?.setDiagnosticsForFile(currentDiagnostics, currentFile);
}

let autoSaveTimer = null;
let autoCompileTimer = null;
let autoCompileQueued = false;
const AUTO_SAVE_DELAY_MS = 700;
const AUTO_COMPILE_DELAY_MS = 1200;

function clearAutoTimers() {
  if (autoSaveTimer) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
  if (autoCompileTimer) {
    clearTimeout(autoCompileTimer);
    autoCompileTimer = null;
  }
  autoCompileQueued = false;
}

async function runAutoSave() {
  if (!currentProject || !dirty || saving || compiling) return;
  const savedProject = currentProject;
  const savedFile = currentFile;
  const snapshot = getEditorValue();
  try {
    const data = await request(
      `/api/project?project=${encodeURIComponent(savedProject)}&file=${encodeURIComponent(savedFile)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: snapshot, expectedMtimeMs: currentFileMtimeMs }),
      },
    );
    if (savedProject !== currentProject || savedFile !== currentFile) return;
    if (data?.mtimeMs !== undefined) currentFileMtimeMs = data.mtimeMs;
    if (getEditorValue() === snapshot) {
      setDirty(false);
      if (!compiling) setStatus('Saved', 'success');
    }
  } catch (error) {
    if (savedProject !== currentProject || savedFile !== currentFile) return;
    setStatus(error.message.includes('modified on disk') ? 'Changed on disk' : 'Auto-save failed', 'error');
    setOutput(error.message);
  }
}

async function runAutoCompile() {
  if (!autoCompileOnSave || !currentProject || saving) return;
  if (compiling) {
    autoCompileQueued = true;
    return;
  }
  const targetProject = currentProject;
  const targetFile = currentFile;
  const snapshot = getEditorValue();
  compiling = true;
  autoCompileQueued = false;
  setStatus('Compiling...', 'busy');
  try {
    const data = await request('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: targetProject, file: targetFile, entry: currentEntry, source: snapshot, engine: compileEngine }),
    });
    if (targetProject !== currentProject) return;
    if (targetFile === currentFile && getEditorValue() === snapshot) {
      setDirty(false);
    }
    setOutput(data.output || (data.ok ? 'Compiled successfully.' : 'Compilation failed.'));
    renderDiagnostics(data.diagnostics);
    if (data.durationMs != null) {
      buildMeta.textContent = `${(data.durationMs / 1000).toFixed(2)}s`;
      buildMeta.hidden = false;
    }
    if (data.ok) {
      const rendered = await loadPdf({ fitWidth: !pdfDocument });
      setStatus(rendered ? 'Compiled' : 'PDF load failed', rendered ? 'success' : 'error');
    } else if (data.hasPdf) {
      const rendered = await loadPdf({ fitWidth: !pdfDocument });
      setStatus(rendered ? 'Compiled' : 'PDF load failed', rendered ? 'success' : 'error');
    } else {
      setOutputTab(currentDiagnostics.length ? 'issues' : 'output');
      setStatus('Compile failed', 'error');
    }
  } catch (error) {
    if (targetProject === currentProject) {
      setStatus('Compile failed', 'error');
      setOutput(error.message);
    }
  } finally {
    compiling = false;
    if (autoCompileQueued && autoCompileOnSave) {
      autoCompileQueued = false;
      runAutoCompile();
    }
  }
}

function scheduleAutoSaveAndCompile() {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    runAutoSave();
  }, AUTO_SAVE_DELAY_MS);

  if (autoCompileOnSave) {
    if (autoCompileTimer) clearTimeout(autoCompileTimer);
    autoCompileTimer = setTimeout(() => {
      autoCompileTimer = null;
      runAutoCompile();
    }, AUTO_COMPILE_DELAY_MS);
  }
}

async function initEditor() {
  const { createLatexEditor } = await import('/vendor/codemirror.mjs');
  editorApi = createLatexEditor(editorHost, {
    value: '',
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    onChange: () => {
      setDirty(true);
      setStatus('Unsaved changes');
      scheduleAutoSaveAndCompile();
    },
    onSave: () => {
      if (!unsavedDialog.open && !inputDialog.open && !confirmDialog.open) {
        saveFileOnly();
      }
    },
    onCompile: () => {
      if (!unsavedDialog.open && !inputDialog.open && !confirmDialog.open) {
        compileProject();
      }
    },
  });
}

function jumpToEditorLine(lineNumber) {
  editorApi?.jumpToLine(lineNumber);
}

function setBusy(isBusy) {
  if (saveButton) saveButton.disabled = isBusy;
  downloadPdfButton.disabled = isBusy;
  compileButton.disabled = isBusy;
  if (compileMenuButton) compileMenuButton.disabled = isBusy;
  cleanButton.disabled = isBusy;
  refreshProjectsButton.disabled = isBusy;
  if (uploadProjectButton) uploadProjectButton.disabled = isBusy;
  newProjectButton.disabled = isBusy;
  projectTree.classList.toggle('is-busy', isBusy);
  projectTree.inert = isBusy;
}

function setDialogBusy(isBusy) {
  dialogBusy = isBusy;
  saveSwitchButton.disabled = isBusy;
  discardSwitchButton.disabled = isBusy;
  cancelSwitchButton.disabled = isBusy;
}

function showDialogError(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function setInputBusy(isBusy) {
  inputBusy = isBusy;
  inputValue.disabled = isBusy;
  inputCancel.disabled = isBusy;
  inputConfirm.disabled = isBusy;
}

function setConfirmBusy(isBusy) {
  confirmBusy = isBusy;
  confirmCancel.disabled = isBusy;
  confirmDelete.disabled = isBusy;
}

function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('/vendor/pdf.mjs').then((pdfjsLib) => {
      pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.mjs';
      return pdfjsLib;
    });
  }
  return pdfjsPromise;
}

function setPdfControlsEnabled(enabled) {
  const totalPages = pdfDocument?.numPages ?? 1;
  pageInput.disabled = !enabled;
  fitWidthButton.disabled = !enabled;
  fitPageButton.disabled = !enabled;
  fitWidthButton.classList.toggle('is-active', enabled && fitMode === 'width');
  fitPageButton.classList.toggle('is-active', enabled && fitMode === 'page');
  prevPageButton.disabled = !enabled || currentPage <= 1;
  nextPageButton.disabled = !enabled || currentPage >= totalPages;
  zoomOutButton.disabled = !enabled || zoom <= MIN_ZOOM;
  zoomInButton.disabled = !enabled || zoom >= MAX_ZOOM;
}

function updatePdfControls() {
  const totalPages = pdfDocument?.numPages ?? 1;
  if (document.activeElement !== pageInput) {
    pageInput.value = String(currentPage);
  }
  pageTotal.textContent = `/ ${totalPages}`;
  zoomIndicator.textContent = `${Math.round(zoom * 100)}%`;
  setPdfControlsEnabled(Boolean(pdfDocument));
}

function showPdf(hasPdf) {
  previewEmpty.hidden = hasPdf;
  pdfPages.hidden = !hasPdf;

  if (!hasPdf) {
    renderToken += 1;
    pdfPageObserver?.disconnect();
    pdfPageObserver = null;
    const loadingTask = pdfLoadingTask;
    pdfLoadingTask = null;
    pdfDocument = null;
    loadingTask?.destroy().catch(() => {});
    pdfPages.replaceChildren();
    currentPage = 1;
    zoom = 1;
    updatePdfControls();
  }
}

function fitScaleForPage(page, mode = 'width') {
  const viewport = page.getViewport({ scale: 1 });
  const availableWidth = Math.max(200, pdfPages.clientWidth - 24);
  if (mode === 'page') {
    const availableHeight = Math.max(200, pdfPages.clientHeight - 32);
    const scaleW = availableWidth / viewport.width;
    const scaleH = availableHeight / viewport.height;
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.min(scaleW, scaleH)));
  }
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, availableWidth / viewport.width));
}

async function applyFitMode(mode) {
  if (!pdfDocument) return;
  fitMode = mode;
  const page = await pdfDocument.getPage(Math.min(currentPage, pdfDocument.numPages));
  const nextZoom = Math.round(fitScaleForPage(page, mode) * 100) / 100;
  zoom = nextZoom;
  updatePdfControls();
  try {
    await renderPdf();
  } catch (error) {
    setOutput(`Could not render PDF preview: ${error.message}`);
  }
}

function scrollToPage(pageNumber, behavior = 'smooth') {
  const target = pdfPages.querySelector(`.pdf-page-slot[data-page="${pageNumber}"], canvas[data-page="${pageNumber}"]`);
  if (!target) return;
  pdfPages.scrollTo({
    top: Math.max(0, target.offsetTop - 58),
    behavior,
  });
}

function updateCurrentPageFromScroll() {
  if (!pdfDocument) return;
  const slots = pdfPages.querySelectorAll('.pdf-page-slot[data-page]');
  if (!slots.length) return;

  const containerTop = pdfPages.getBoundingClientRect().top;
  let page = 1;

  for (const slot of slots) {
    const rect = slot.getBoundingClientRect();
    if (rect.top - containerTop <= 80) {
      page = Number(slot.dataset.page);
    } else {
      break;
    }
  }

  if (page !== currentPage) {
    currentPage = page;
    updatePdfControls();
  }
}

async function renderPageSlot(slot, pageNumber, outputScale, token) {
  if (!pdfDocument || token !== renderToken || slot.dataset.rendered === '1') return;
  slot.dataset.rendered = '1';
  const page = await pdfDocument.getPage(pageNumber);
  if (token !== renderToken) return;

  const viewport = page.getViewport({ scale: zoom });
  const width = Math.max(1, Math.floor(viewport.width));
  const height = Math.max(1, Math.floor(viewport.height));
  slot.style.width = `${width}px`;
  slot.style.height = `${height}px`;

  const canvas = document.createElement('canvas');
  canvas.className = 'pdf-page';
  canvas.dataset.page = String(pageNumber);
  canvas.width = Math.floor(width * outputScale);
  canvas.height = Math.floor(height * outputScale);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const renderTask = page.render({
    canvas,
    viewport,
    ...(outputScale !== 1 && { transform: [outputScale, 0, 0, outputScale, 0, 0] }),
  });
  await renderTask.promise;
  if (token !== renderToken) return;

  const textLayerDiv = document.createElement('div');
  textLayerDiv.className = 'textLayer';
  textLayerDiv.style.width = `${width}px`;
  textLayerDiv.style.height = `${height}px`;
  slot.replaceChildren(canvas, textLayerDiv);

  try {
    const pdfjsLib = await getPdfjs();
    if (token !== renderToken) return;
    if (typeof pdfjsLib.TextLayer === 'function') {
      const textContent = await page.getTextContent();
      if (token !== renderToken) return;
      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: textLayerDiv,
        viewport,
      });
      await textLayer.render();
    }
  } catch {
    // Text layer is best-effort; keep canvas rendered.
  }
}

async function renderPdf() {
  if (!pdfDocument) return;
  const token = ++renderToken;
  pdfPageObserver?.disconnect();
  pdfPageObserver = null;

  const pageToRestore = Math.min(currentPage, pdfDocument.numPages);
  const outputScale = Math.min(window.devicePixelRatio || 1, 2);
  const firstPage = await pdfDocument.getPage(1);
  if (token !== renderToken) return;
  const defaultViewport = firstPage.getViewport({ scale: zoom });
  const defaultWidth = Math.max(1, Math.floor(defaultViewport.width));
  const defaultHeight = Math.max(1, Math.floor(defaultViewport.height));

  const slots = [];
  for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
    const slot = document.createElement('div');
    slot.className = 'pdf-page-slot';
    slot.dataset.page = String(pageNumber);
    slot.style.width = `${defaultWidth}px`;
    slot.style.height = `${defaultHeight}px`;
    slots.push(slot);
  }
  pdfPages.replaceChildren(...slots);

  currentPage = pageToRestore;
  updatePdfControls();
  scrollToPage(currentPage, 'auto');

  if (typeof IntersectionObserver !== 'function') {
    for (let i = 0; i < slots.length; i += 1) {
      if (token !== renderToken) return;
      await renderPageSlot(slots[i], i + 1, outputScale, token);
    }
    return;
  }

  pdfPageObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const slot = entry.target;
        const pageNumber = Number(slot.dataset.page);
        renderPageSlot(slot, pageNumber, outputScale, token).catch((error) => {
          if (token === renderToken) {
            setOutput(`Could not render page ${pageNumber}: ${error.message}`);
          }
        });
      }
    },
    { root: pdfPages, rootMargin: '400px 0px' },
  );

  for (const slot of slots) {
    pdfPageObserver.observe(slot);
  }
}

async function loadPdf({ fitWidth = false } = {}) {
  const previousLoadingTask = pdfLoadingTask;
  try {
    renderToken += 1;
    const pdfjsLib = await getPdfjs();
    const previousPage = currentPage;
    const previousZoom = zoom;
    const hadDocument = Boolean(pdfDocument);
    showPdf(true);

    const loadingTask = pdfjsLib.getDocument({
      url: `/api/pdf?project=${encodeURIComponent(currentProject)}&entry=${encodeURIComponent(currentEntry)}&t=${Date.now()}`,
    });
    pdfLoadingTask = loadingTask;
    const nextDocument = await loadingTask.promise;
    pdfDocument = nextDocument;
    previousLoadingTask?.destroy().catch(() => {});

    const firstPage = await nextDocument.getPage(1);
    if (fitWidth || !hadDocument) {
      fitMode = fitMode || 'width';
      zoom = fitScaleForPage(firstPage, fitMode);
    } else {
      zoom = previousZoom;
    }
    currentPage = Math.max(1, Math.min(previousPage, nextDocument.numPages));
    updatePdfControls();
    await renderPdf();
    return true;
  } catch (error) {
    if (previousLoadingTask && previousLoadingTask !== pdfLoadingTask) {
      previousLoadingTask.destroy().catch(() => {});
    }
    showPdf(false);
    setOutput(`Could not load PDF preview: ${error.message}`);
    return false;
  }
}

function goToPage(pageNumber) {
  if (!pdfDocument) return;
  currentPage = Math.max(1, Math.min(pdfDocument.numPages, pageNumber));
  updatePdfControls();
  scrollToPage(currentPage, 'smooth');
}

async function zoomBy(delta) {
  if (!pdfDocument) return;
  const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round((zoom + delta) * 100) / 100));
  if (nextZoom === zoom) return;
  fitMode = null;
  zoom = nextZoom;
  updatePdfControls();
  try {
    await renderPdf();
  } catch (error) {
    setOutput(`Could not render PDF preview: ${error.message}`);
  }
}

async function request(url, options) {
  const response = await fetch(url, options);
  let data = null;

  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(data?.error || data?.output || `Request failed (${response.status})`);
  }
  return data;
}

function compareFiles(a, b) {
  if (a === b) return 0;
  if (a === 'main.tex') return -1;
  if (b === 'main.tex') return 1;
  return a.localeCompare(b);
}

function createTreeAction({ action, project, file, label, icon, danger = false }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = danger ? 'tree-action tree-action-danger' : 'tree-action';
  button.dataset.action = action;
  button.dataset.project = project;
  if (file) button.dataset.file = file;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.innerHTML = icon;
  return button;
}

function buildFolderTree(files) {
  const root = { folders: new Map(), files: [] };
  for (const relPath of files) {
    const parts = relPath.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i];
      if (!node.folders.has(seg)) {
        node.folders.set(seg, { folders: new Map(), files: [] });
      }
      node = node.folders.get(seg);
    }
    node.files.push({ name: parts[parts.length - 1], path: relPath });
  }
  return root;
}

function appendFolderNodes(container, projectName, node, prefix = '', depth = 0, texCount = 0) {
  const folderNames = [...node.folders.keys()].sort((a, b) => a.localeCompare(b));
  for (const folderName of folderNames) {
    const folderPath = prefix ? `${prefix}/${folderName}` : folderName;
    const key = `${projectName}/${folderPath}`;
    const expanded = expandedFolders.has(key);

    const folderRow = document.createElement('div');
    folderRow.className = 'tree-folder-row';

    const folderButton = document.createElement('button');
    folderButton.type = 'button';
    folderButton.className = 'tree-folder-button';
    folderButton.dataset.folderKey = key;
    folderButton.setAttribute('aria-expanded', String(expanded));
    folderButton.style.paddingLeft = `${20 + depth * 14}px`;
    folderButton.innerHTML = '<svg class="tree-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg><svg class="tree-item-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></svg>';

    const label = document.createElement('span');
    label.className = 'tree-folder-name';
    label.textContent = folderName;
    folderButton.appendChild(label);
    folderRow.appendChild(folderButton);

    const folderActions = document.createElement('div');
    folderActions.className = 'tree-folder-actions';
    folderActions.append(
      createTreeAction({ action: 'rename-folder', project: projectName, file: folderPath, label: `Rename folder ${folderPath}`, icon: TREE_ICONS.rename }),
      createTreeAction({ action: 'delete-folder', project: projectName, file: folderPath, label: `Delete folder ${folderPath}`, icon: TREE_ICONS.trash, danger: true }),
    );
    folderRow.appendChild(folderActions);
    container.appendChild(folderRow);

    if (expanded) {
      appendFolderNodes(container, projectName, node.folders.get(folderName), folderPath, depth + 1, texCount);
    }
  }

  for (const fileEntry of node.files) {
    const fileRow = document.createElement('div');
    fileRow.className = 'tree-file-row';
    const active = projectName === currentProject && fileEntry.path === currentFile;
    if (active) fileRow.classList.add('is-active');

    const fileButton = document.createElement('button');
    fileButton.type = 'button';
    fileButton.className = isBinaryAsset(fileEntry.path) ? 'tree-file is-asset' : 'tree-file';
    fileButton.dataset.project = projectName;
    fileButton.dataset.file = fileEntry.path;
    fileButton.style.paddingLeft = `${26 + depth * 14}px`;
    fileButton.title = fileEntry.path;
    fileButton.innerHTML = isBinaryAsset(fileEntry.path)
      ? '<svg class="tree-item-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>'
      : '<svg class="tree-item-icon" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></svg>';
    const fileLabel = document.createElement('span');
    fileLabel.className = 'tree-file-name';
    fileLabel.textContent = fileEntry.name;
    fileButton.appendChild(fileLabel);
    if (active) fileButton.setAttribute('aria-current', 'true');
    fileRow.appendChild(fileButton);

    const isLastTex = fileEntry.path.endsWith('.tex') && texCount <= 1;
    const actions = document.createElement('div');
    actions.className = 'tree-file-actions';
    if (!isLastTex) {
      actions.append(
        createTreeAction({ action: 'rename-file', project: projectName, file: fileEntry.path, label: `Rename ${fileEntry.path}`, icon: TREE_ICONS.rename }),
        createTreeAction({ action: 'delete-file', project: projectName, file: fileEntry.path, label: `Delete ${fileEntry.path}`, icon: TREE_ICONS.trash, danger: true }),
      );
      fileRow.appendChild(actions);
    } else if (fileEntry.path !== 'main.tex') {
      actions.append(
        createTreeAction({ action: 'rename-file', project: projectName, file: fileEntry.path, label: `Rename ${fileEntry.path}`, icon: TREE_ICONS.rename }),
      );
      fileRow.appendChild(actions);
    }
    container.appendChild(fileRow);
  }
}

function renderTree() {
  projectTree.replaceChildren(
    ...projects.map((project) => {
      const expanded = expandedProjects.has(project.name);
      const projectRow = document.createElement('div');
      projectRow.className = 'tree-project';

      const projectHeader = document.createElement('div');
      projectHeader.className = 'tree-project-row';

      const projectButton = document.createElement('button');
      projectButton.type = 'button';
      projectButton.className = 'tree-project-button';
      projectButton.dataset.project = project.name;
      projectButton.setAttribute('aria-expanded', String(expanded));
      projectButton.title = project.label || project.name;
      if (project.name === currentProject) projectButton.classList.add('is-active');
      projectButton.innerHTML = '<svg class="tree-chevron" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>';

      const projectName = document.createElement('span');
      projectName.className = 'tree-project-name';
      projectName.textContent = project.name;
      projectButton.appendChild(projectName);
      projectHeader.appendChild(projectButton);

      const projectActions = document.createElement('div');
      projectActions.className = 'tree-project-actions';
      projectActions.append(
        createTreeAction({ action: 'new-file', project: project.name, label: `New file in ${project.name}`, icon: TREE_ICONS.plus }),
        createTreeAction({ action: 'upload-file', project: project.name, label: `Upload file to ${project.name}`, icon: TREE_ICONS.upload }),
        createTreeAction({ action: 'rename-project', project: project.name, label: `Rename project ${project.name}`, icon: TREE_ICONS.rename }),
      );
      if (projects.length > 1) {
        projectActions.appendChild(createTreeAction({ action: 'delete-project', project: project.name, label: `Delete project ${project.name}`, icon: TREE_ICONS.trash, danger: true }));
      }
      projectHeader.appendChild(projectActions);
      projectRow.appendChild(projectHeader);

      const files = document.createElement('div');
      files.className = 'tree-files';
      files.hidden = !expanded;

      if (expanded && project.files.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'tree-empty';
        empty.textContent = 'No files';
        files.appendChild(empty);
      } else if (expanded) {
        const texCount = project.files.filter((file) => file.endsWith('.tex')).length;
        appendFolderNodes(files, project.name, buildFolderTree(project.files), '', 0, texCount);
      }

      projectRow.appendChild(files);
      return projectRow;
    }),
  );
}

function renderFileTabs() {
  updateWindowTitle();
  if (!fileTabs) return;
  fileTabs.replaceChildren(
    ...openTabs.map((file) => {
      const tab = document.createElement('div');
      const active = file === currentFile;
      tab.className = active ? 'file-tab is-active' : 'file-tab';
      tab.setAttribute('role', 'presentation');

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'file-tab-button';
      openBtn.dataset.file = file;
      openBtn.setAttribute('role', 'tab');
      openBtn.setAttribute('aria-selected', String(active));
      openBtn.title = file;
      openBtn.textContent = file;
      tab.appendChild(openBtn);

      if (openTabs.length > 1) {
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'file-tab-close';
        closeBtn.dataset.closeFile = file;
        closeBtn.title = `Close ${file}`;
        closeBtn.setAttribute('aria-label', `Close ${file}`);
        closeBtn.textContent = '×';
        tab.appendChild(closeBtn);
      }
      return tab;
    }),
  );
}

function setActiveDocument(data) {
  const prevProject = currentProject;
  currentProject = data.name;
  currentFile = data.file || 'main.tex';
  currentEntry = data.entry || currentEntry || currentFile;
  currentFileMtimeMs = data.mtimeMs ?? null;
  if (prevProject !== currentProject) {
    openTabs = [currentFile];
  } else if (!openTabs.includes(currentFile)) {
    openTabs.push(currentFile);
  }
  const label = data.label || data.name;
  if (projectPath) {
    projectPath.textContent = label;
    projectPath.title = label;
  }
  editorTitle.textContent = currentFile;
  renderFileTabs();
  expandedProjects.add(currentProject);
  const parts = currentFile.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    expandedFolders.add(`${currentProject}/${parts.slice(0, i).join('/')}`);
  }

  let project = projects.find((item) => item.name === currentProject);
  if (!project) {
    project = { name: currentProject, label, files: [] };
    projects.push(project);
    projects.sort((a, b) => a.name.localeCompare(b.name));
  }
  if (!project.files.includes(currentFile)) {
    project.files.push(currentFile);
    project.files.sort(compareFiles);
  }
  renderTree();
}

async function loadProjects() {
  const data = await request('/api/projects');
  projects = data.projects;
  defaultProject = data.defaultProject || '';
  renderTree();
}

function preferredProjectName() {
  if (projects.some((project) => project.name === defaultProject)) return defaultProject;
  return projects[0]?.name;
}

async function loadProject(projectName, fileName) {
  clearAutoTimers();
  const targetProjectObj = projects.find((item) => item.name === projectName);
  const resolvedFile = fileName
    || (targetProjectObj?.files.includes('main.tex')
      ? 'main.tex'
      : targetProjectObj?.files.find((f) => f.endsWith('.tex')))
    || 'main.tex';
  const params = new URLSearchParams();
  if (projectName) params.set('project', projectName);
  if (resolvedFile) params.set('file', resolvedFile);
  setBusy(true);
  setStatus('Loading...', 'busy');

  try {
    const data = await request(`/api/project?${params}`);
    const isProjectChange = !currentProject || data.name !== currentProject;
    if (isProjectChange) showPdf(false);
    setActiveDocument(data);
    setEditorValue(data.source);
    setDirty(false);
    setOutput('Ready.');
    renderDiagnostics([]);
    buildMeta.textContent = '';
    setStatus('Ready');
    if (pendingJumpLine !== null) {
      const lineToJump = pendingJumpLine;
      pendingJumpLine = null;
      jumpToEditorLine(lineToJump);
    } else {
      focusEditor();
    }

    if (isProjectChange && data.hasPdf) {
      const rendered = await loadPdf({ fitWidth: true });
      if (!rendered) setStatus('Preview failed', 'error');
    }
    return true;
  } catch (error) {
    setStatus('Load failed', 'error');
    setOutput(error.message);
    return false;
  } finally {
    setBusy(false);
  }
}

async function switchTo(target) {
  if (!target) return;
  if (!target.forceReload && target.project === currentProject && target.file === currentFile) return;
  await loadProject(target.project, target.file);
}

async function requestSwitch(target) {
  if (!target) return;
  if (!target.forceReload && target.project === currentProject && target.file === currentFile) return;
  if (dirty) {
    openUnsavedDialog(target);
    return;
  }
  await switchTo(target);
}

async function saveCurrentSource() {
  const data = await request(
    `/api/project?project=${encodeURIComponent(currentProject)}&file=${encodeURIComponent(currentFile)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: getEditorValue(),
        expectedMtimeMs: currentFileMtimeMs,
      }),
    },
  );
  if (data?.mtimeMs !== undefined) {
    currentFileMtimeMs = data.mtimeMs;
  }
}

function openInputDialog({ mode, project = '', file = '' }) {
  inputTarget = { mode, project, file };
  showDialogError(inputError, '');
  if (mode === 'project') {
    inputTitle.textContent = 'New project';
    inputLabel.textContent = 'Project name';
    inputValue.placeholder = 'my-paper';
    inputValue.value = '';
    inputConfirm.textContent = 'Create project';
  } else if (mode === 'rename-project') {
    inputTitle.textContent = 'Rename project';
    inputLabel.textContent = `New name for "${project}"`;
    inputValue.placeholder = project;
    inputValue.value = project;
    inputConfirm.textContent = 'Rename';
  } else if (mode === 'rename-file') {
    inputTitle.textContent = 'Rename or move file';
    inputLabel.textContent = `New path in ${project}`;
    inputValue.placeholder = file;
    inputValue.value = file;
    inputConfirm.textContent = 'Rename';
  } else if (mode === 'rename-folder') {
    inputTitle.textContent = 'Rename or move folder';
    inputLabel.textContent = `New folder path in ${project}`;
    inputValue.placeholder = file;
    inputValue.value = file;
    inputConfirm.textContent = 'Rename';
  } else {
    inputTitle.textContent = 'New file';
    inputLabel.textContent = `File path in ${project}`;
    inputValue.placeholder = 'sections/intro.tex';
    inputValue.value = '';
    inputConfirm.textContent = 'Create file';
  }
  setInputBusy(false);
  inputDialog.showModal();
  inputValue.focus();
  if (inputValue.value) inputValue.select();
}

function closeInputDialog() {
  inputTarget = null;
  if (inputDialog.open) inputDialog.close();
}

function openDeleteProjectDialog(project) {
  confirmTarget = { type: 'project', project };
  const warning = project === currentProject && dirty ? ' Unsaved changes in the current file will be lost.' : '';
  confirmTitle.textContent = 'Delete project';
  confirmMessage.textContent = `Delete "${project}" and all its files, including build output? This cannot be undone.${warning}`;
  confirmDelete.textContent = 'Delete project';
  showDialogError(confirmError, '');
  setConfirmBusy(false);
  confirmDialog.showModal();
  confirmCancel.focus();
}

function openDeleteFolderDialog(project, folder) {
  confirmTarget = { type: 'folder', project, folder };
  const insideActive = project === currentProject && currentFile.startsWith(`${folder}/`);
  const warning = insideActive && dirty ? ' Unsaved changes in the current file will be lost.' : '';
  confirmTitle.textContent = 'Delete folder';
  confirmMessage.textContent = `Delete folder "${folder}" and all files inside it from "${project}"? This cannot be undone.${warning}`;
  confirmDelete.textContent = 'Delete folder';
  showDialogError(confirmError, '');
  setConfirmBusy(false);
  confirmDialog.showModal();
  confirmCancel.focus();
}

function openDeleteFileDialog(project, file) {
  confirmTarget = { type: 'file', project, file };
  const warning = project === currentProject && file === currentFile && dirty ? ' Unsaved changes in the current file will be lost.' : '';
  confirmTitle.textContent = 'Delete file';
  confirmMessage.textContent = `Delete "${file}" from "${project}"? This cannot be undone.${warning}`;
  confirmDelete.textContent = 'Delete file';
  showDialogError(confirmError, '');
  setConfirmBusy(false);
  confirmDialog.showModal();
  confirmCancel.focus();
}

function closeConfirmDialog() {
  confirmTarget = null;
  if (confirmDialog.open) confirmDialog.close();
}

function chooseUploadFile(project) {
  uploadTargetProject = project;
  fileUpload.value = '';
  fileUpload.click();
}

async function finishTreeChange(target) {
  try {
    await loadProjects();
    expandedProjects.add(target.project);
    renderTree();
    setStatus('Ready');
    await requestSwitch(target);
  } catch (error) {
    setStatus('Load failed', 'error');
    setOutput(error.message);
  }
}

async function finishDelete(target) {
  const deletedActiveProject = target.type === 'project' && target.project === currentProject;
  const deletedActiveFile = target.type === 'file' && target.project === currentProject && target.file === currentFile;
  const deletedActiveFolder = target.type === 'folder' && target.project === currentProject && currentFile.startsWith(`${target.folder}/`);

  if (target.type === 'project') expandedProjects.delete(target.project);
  if (target.type === 'folder') {
    const prefix = `${target.project}/${target.folder}`;
    for (const key of [...expandedFolders]) {
      if (key === prefix || key.startsWith(`${prefix}/`)) expandedFolders.delete(key);
    }
    if (target.project === currentProject) {
      openTabs = openTabs.filter((file) => !file.startsWith(`${target.folder}/`));
    }
  }
  if (deletedActiveProject || deletedActiveFile || deletedActiveFolder) setDirty(false);

  try {
    await loadProjects();
  } catch (error) {
    setStatus('Load failed', 'error');
    setOutput(error.message);
    return;
  }

  if (deletedActiveProject) {
    await loadProject(preferredProjectName());
    return;
  }

  if (target.type === 'file' && target.project === currentProject) {
    openTabs = openTabs.filter((file) => file !== target.file);
  }
  if (deletedActiveFile || deletedActiveFolder) {
    const project = projects.find((item) => item.name === target.project);
    const nextFile = project?.files.includes('main.tex')
      ? 'main.tex'
      : project?.files.find((f) => f.endsWith('.tex')) || project?.files[0];
    await loadProject(target.project, nextFile || 'main.tex');
    return;
  }

  setStatus('Ready');
}

function closeUnsavedDialog() {
  pendingTarget = null;
  if (unsavedDialog.open) unsavedDialog.close();
}

function openUnsavedDialog(target) {
  pendingTarget = target;
  discardSwitchButton.hidden = false;
  saveSwitchButton.textContent = 'Save & Switch';
  discardSwitchButton.textContent = 'Discard & Switch';
  if (target.restart) {
    if (dirty) {
      unsavedMessage.textContent = `You have unsaved changes in ${currentFile}. Save them before restarting the server?`;
      saveSwitchButton.textContent = 'Save & Restart';
      discardSwitchButton.textContent = 'Discard & Restart';
    } else {
      unsavedMessage.textContent = 'Restart the TeXsmith server and hard-reload the page?';
      saveSwitchButton.textContent = 'Restart';
      discardSwitchButton.hidden = true;
    }
  } else if (target.forceReload) {
    unsavedMessage.textContent = `${currentFile} changed on disk. Save your local changes or discard them to reload the disk version?`;
  } else {
    const targetLabel = target.project === currentProject ? target.file : `${target.project}/${target.file}`;
    unsavedMessage.textContent = `Save changes to ${currentFile} before switching to ${targetLabel}?`;
  }
  unsavedDialog.showModal();
  saveSwitchButton.focus();
}

async function saveAndSwitch() {
  const target = pendingTarget;
  if (!target) return;
  if (target.restart) {
    closeUnsavedDialog();
    await performRestart({ saveFirst: dirty });
    return;
  }
  setDialogBusy(true);
  try {
    await saveCurrentSource();
    setDirty(false);
    closeUnsavedDialog();
    await switchTo(target);
  } catch (error) {
    setStatus('Save failed', 'error');
    setOutput(error.message);
    closeUnsavedDialog();
  } finally {
    setDialogBusy(false);
  }
}

async function discardAndSwitch() {
  const target = pendingTarget;
  if (!target) return;
  if (target.restart) {
    setDirty(false);
    closeUnsavedDialog();
    await performRestart({ saveFirst: false });
    return;
  }
  setDirty(false);
  closeUnsavedDialog();
  await switchTo(target);
}

async function savePdfFile() {
  const projectQuery = `project=${encodeURIComponent(currentProject)}&entry=${encodeURIComponent(currentEntry)}`;
  const downloadName = `${currentProject || 'main'}.pdf`;

  if (typeof window.showSaveFilePicker === 'function') {
    let handle = null;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: downloadName,
        types: [
          {
            description: 'PDF document',
            accept: { 'application/pdf': ['.pdf'] },
          },
        ],
      });
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
      handle = null;
    }

    if (handle) {
      const response = await fetch(`/api/pdf?${projectQuery}&t=${Date.now()}`);
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || `Could not load PDF (${response.status})`);
      }
      const writable = await handle.createWritable();
      await writable.write(await response.blob());
      await writable.close();
      return 'saved';
    }
  }

  const link = document.createElement('a');
  link.href = `/api/pdf?download=1&${projectQuery}&t=${Date.now()}`;
  link.download = downloadName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  return 'downloaded';
}

function startLiveCompilePoll() {
  let stopped = false;
  const poll = async () => {
    if (stopped) return;
    try {
      const response = await fetch('/api/compile/status', { cache: 'no-store' });
      if (!response.ok || stopped) return;
      const status = await response.json();
      if (stopped || !status.compiling) return;
      if (status.elapsedMs > 0) {
        buildMeta.textContent = `${(status.elapsedMs / 1000).toFixed(1)}s`;
        buildMeta.hidden = false;
      }
      if (status.output) {
        setOutput(status.output);
      }
    } catch {
      // Ignore transient poll errors.
    }
  };
  const timer = setInterval(poll, 500);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function savePdf() {
  if (!currentProject || saving || compiling) return;
  saving = true;
  setBusy(true);
  setStatus('Compiling...', 'busy');
  setOutput(currentFile === (currentEntry || currentFile) ? `Compiling ${currentEntry || currentFile}...` : `Saving ${currentFile} and compiling ${currentEntry}...`);
  buildMeta.textContent = '';
  const stopPoll = startLiveCompilePoll();

  try {
    const data = await request('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: currentProject, file: currentFile, entry: currentEntry, source: getEditorValue(), engine: compileEngine }),
    });
    stopPoll();
    setDirty(false);
    setOutput(data.output || (data.ok ? 'Compiled successfully.' : 'Compilation failed.'));
    renderDiagnostics(data.diagnostics);
    if (data.durationMs != null) {
      buildMeta.textContent = `${(data.durationMs / 1000).toFixed(2)}s`;
      buildMeta.hidden = false;
    }

    if (!data.ok) {
      setOutputTab(currentDiagnostics.length ? 'issues' : 'output');
      setStatus('Compile failed', 'error');
      return;
    }
    if (!data.hasPdf) {
      throw new Error('Compilation succeeded but no PDF was produced.');
    }

    const previewPromise = loadPdf({ fitWidth: !pdfDocument });
    setStatus('Choose where to save...', 'busy');
    const [result, previewOk] = await Promise.all([savePdfFile(), previewPromise]);
    if (result === 'saved') {
      setStatus(previewOk ? 'PDF saved' : 'PDF saved; preview failed', previewOk ? 'success' : 'error');
    } else if (result === 'downloaded') {
      setStatus(previewOk ? 'PDF downloaded' : 'PDF downloaded; preview failed', previewOk ? 'success' : 'error');
    } else {
      setStatus(previewOk ? 'PDF not saved' : 'PDF not saved; preview failed', previewOk ? '' : 'error');
    }
  } catch (error) {
    setStatus('Save failed', 'error');
    setOutput(error.message);
  } finally {
    stopPoll();
    saving = false;
    setBusy(false);
  }
}

async function compileProject() {
  if (!currentProject || saving || compiling) return;
  compiling = true;
  setBusy(true);
  setStatus('Compiling...', 'busy');
  setOutput(currentFile === (currentEntry || currentFile) ? `Compiling ${currentEntry || currentFile}...` : `Saving ${currentFile} and compiling ${currentEntry}...`);
  buildMeta.textContent = '';
  const stopPoll = startLiveCompilePoll();

  try {
    const data = await request('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: currentProject, file: currentFile, entry: currentEntry, source: getEditorValue(), engine: compileEngine }),
    });
    stopPoll();
    setDirty(false);
    setOutput(data.output || (data.ok ? 'Compiled successfully.' : 'Compilation failed.'));
    renderDiagnostics(data.diagnostics);
    if (data.durationMs != null) {
      buildMeta.textContent = `${(data.durationMs / 1000).toFixed(2)}s`;
      buildMeta.hidden = false;
    }
    if (data.ok) {
      const rendered = await loadPdf({ fitWidth: !pdfDocument });
      setStatus(rendered ? 'Compiled' : 'PDF load failed', rendered ? 'success' : 'error');
    } else if (data.hasPdf) {
      const rendered = await loadPdf({ fitWidth: !pdfDocument });
      setStatus(rendered ? 'Compiled' : 'PDF load failed', rendered ? 'success' : 'error');
    } else {
      setOutputTab(currentDiagnostics.length ? 'issues' : 'output');
      setStatus('Compile failed', 'error');
    }
  } catch (error) {
    setStatus('Compile failed', 'error');
    setOutput(error.message);
  } finally {
    stopPoll();
    compiling = false;
    setBusy(false);
  }
}

async function saveFileOnly() {
  if (!currentProject || saving || compiling) return;
  saving = true;
  setBusy(true);
  setStatus('Saving...', 'busy');
  try {
    await saveCurrentSource();
    setDirty(false);
    setStatus('Saved', 'success');
    if (autoCompileOnSave) {
      saving = false;
      setBusy(false);
      await compileProject();
      return;
    }
  } catch (error) {
    setStatus('Save failed', 'error');
    setOutput(error.message);
  } finally {
    saving = false;
    setBusy(false);
  }
}

async function cleanProject() {
  if (!currentProject || saving || compiling) return;
  saving = true;
  setBusy(true);
  setStatus('Cleaning...', 'busy');
  buildMeta.textContent = '';
  try {
    const data = await request('/api/clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: currentProject }),
    });
    showPdf(false);
    renderDiagnostics([]);
    setOutput(data.output || 'Build directory cleaned.');
    setOutputTab('output');
    setStatus('Cleaned', 'success');
  } catch (error) {
    setStatus('Clean failed', 'error');
    setOutput(error.message);
  } finally {
    saving = false;
    setBusy(false);
  }
}

saveButton?.addEventListener('click', savePdf);
downloadPdfButton.addEventListener('click', savePdf);
compileButton.addEventListener('click', compileProject);
cleanButton.addEventListener('click', cleanProject);
tabOutput.addEventListener('click', () => toggleOutputTab('output'));
tabIssues.addEventListener('click', () => toggleOutputTab('issues'));
issuesList.addEventListener('click', async (event) => {
  const row = event.target.closest('.issue-row');
  if (!row || row.disabled) return;
  const targetFile = row.dataset.file || 'main.tex';
  const targetLine = Number(row.dataset.line);
  if (!Number.isFinite(targetLine)) return;

  if (targetFile === currentFile) {
    jumpToEditorLine(targetLine);
    return;
  }

  pendingJumpLine = targetLine;
  await requestSwitch({ project: currentProject, file: targetFile });
});
projectTree.addEventListener('click', async (event) => {
  if (saving || compiling) return;
  const actionButton = event.target.closest('.tree-action');
  if (actionButton) {
    const { action, project, file } = actionButton.dataset;
    if (action === 'new-file') openInputDialog({ mode: 'file', project });
    else if (action === 'upload-file') chooseUploadFile(project);
    else if (action === 'rename-project') openInputDialog({ mode: 'rename-project', project });
    else if (action === 'rename-file') openInputDialog({ mode: 'rename-file', project, file });
    else if (action === 'rename-folder') openInputDialog({ mode: 'rename-folder', project, file });
    else if (action === 'delete-project') openDeleteProjectDialog(project);
    else if (action === 'delete-file') openDeleteFileDialog(project, file);
    else if (action === 'delete-folder') openDeleteFolderDialog(project, file);
    return;
  }

  const folderButton = event.target.closest('.tree-folder-button');
  if (folderButton) {
    const key = folderButton.dataset.folderKey;
    if (expandedFolders.has(key)) {
      expandedFolders.delete(key);
    } else {
      expandedFolders.add(key);
    }
    renderTree();
    return;
  }

  const projectButton = event.target.closest('.tree-project-button');
  if (projectButton) {
    const projectName = projectButton.dataset.project;
    if (expandedProjects.has(projectName)) {
      expandedProjects.delete(projectName);
    } else {
      expandedProjects.add(projectName);
    }
    renderTree();
    return;
  }

  const fileButton = event.target.closest('.tree-file');
  if (!fileButton) return;
  if (isBinaryAsset(fileButton.dataset.file)) {
    const assetUrl = `/api/asset?project=${encodeURIComponent(fileButton.dataset.project)}&file=${encodeURIComponent(fileButton.dataset.file)}`;
    window.open(assetUrl, '_blank', 'noopener');
    return;
  }
  await requestSwitch({ project: fileButton.dataset.project, file: fileButton.dataset.file });
});
refreshProjectsButton.addEventListener('click', async () => {
  if (saving || compiling) return;
  setStatus('Refreshing...', 'busy');
  try {
    await loadProjects();
    if (!currentProject) {
      await loadProject(preferredProjectName());
      return;
    }

    const activeProject = projects.find((project) => project.name === currentProject);
    if (!activeProject) {
      setDirty(false);
      await loadProject(preferredProjectName());
      return;
    }

    if (!activeProject.files.includes(currentFile)) {
      const nextFile = activeProject.files.includes('main.tex') ? 'main.tex' : activeProject.files[0];
      setDirty(false);
      await loadProject(currentProject, nextFile || 'main.tex');
      return;
    }

    const params = new URLSearchParams({ project: currentProject, file: currentFile });
    const latest = await request(`/api/project?${params}`);
    const changedOnDisk = latest.mtimeMs !== null && currentFileMtimeMs !== null
      ? Math.abs(latest.mtimeMs - currentFileMtimeMs) > 1
      : latest.source !== getEditorValue();

    if (!changedOnDisk) {
      setStatus('Ready');
      return;
    }

    if (!dirty) {
      setEditorValue(latest.source);
      currentFileMtimeMs = latest.mtimeMs ?? null;
      setStatus('Reloaded', 'success');
      return;
    }

    setStatus('Changed on disk', 'error');
    openUnsavedDialog({ project: currentProject, file: currentFile, forceReload: true });
  } catch (error) {
    setStatus('Refresh failed', 'error');
    setOutput(error.message);
  }
});
uploadProjectButton?.addEventListener('click', () => {
  if (saving || compiling || !projectUpload) return;
  projectUpload.value = '';
  projectUpload.click();
});

projectUpload?.addEventListener('change', async () => {
  const files = [...(projectUpload.files || [])];
  projectUpload.value = '';
  if (!files.length) return;

  const firstRel = files[0].webkitRelativePath || '';
  const projectName = firstRel.split('/')[0]?.trim();
  if (!projectName) {
    setStatus('Upload failed', 'error');
    setOutput('Could not determine folder name.');
    return;
  }

  setBusy(true);
  setStatus(`Uploading ${projectName}...`, 'busy');
  setOutput(`Creating project "${projectName}"...`);

  try {
    await request('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: projectName, empty: true }),
    });
  } catch (error) {
    setStatus('Upload failed', 'error');
    setOutput(error.message);
    setBusy(false);
    return;
  }

  let uploaded = 0;
  let skipped = 0;
  const errors = [];

  for (const file of files) {
    const rawRel = file.webkitRelativePath || file.name;
    const parts = rawRel.split('/').slice(1);
    if (!parts.length) {
      skipped += 1;
      continue;
    }
    if (parts[0] === 'build' || parts.some((seg) => !seg || seg.startsWith('.'))) {
      skipped += 1;
      continue;
    }
    const relPath = parts.join('/');
    const binary = isBinaryAsset(relPath);
    const text = isSupportedTextFile(relPath);
    if (!binary && !text) {
      skipped += 1;
      continue;
    }

    try {
      if (binary) {
        await request(`/api/asset?project=${encodeURIComponent(projectName)}&file=${encodeURIComponent(relPath)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        });
      } else {
        const source = await file.text();
        await request(`/api/project?project=${encodeURIComponent(projectName)}&file=${encodeURIComponent(relPath)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source }),
        });
      }
      uploaded += 1;
    } catch (error) {
      errors.push(`${relPath}: ${error.message}`);
    }
  }

  setBusy(false);
  try {
    await loadProjects();
    expandedProjects.add(projectName);
    renderTree();
    const uploadedProj = projects.find((item) => item.name === projectName);
    const entryFile = uploadedProj?.files.includes('main.tex')
      ? 'main.tex'
      : uploadedProj?.files.find((f) => f.endsWith('.tex')) || 'main.tex';
    await requestSwitch({ project: projectName, file: entryFile });
    const summary = `Uploaded ${uploaded} file${uploaded === 1 ? '' : 's'}, skipped ${skipped}.`;
    setOutput(errors.length ? `${summary}\n\nErrors:\n${errors.join('\n')}` : summary);
    setStatus(errors.length ? 'Uploaded with errors' : 'Project uploaded', errors.length ? 'error' : 'success');
  } catch (error) {
    setStatus('Load failed', 'error');
    setOutput(error.message);
  }
});

newProjectButton.addEventListener('click', () => {
  if (saving || compiling) return;
  openInputDialog({ mode: 'project' });
});
inputForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!inputTarget || inputBusy) return;
  const raw = inputValue.value.trim();
  if (!raw) {
    showDialogError(inputError, inputTarget.mode.includes('project') ? 'Enter a project name.' : 'Enter a file name.');
    inputValue.focus();
    return;
  }

  const target = inputTarget;
  let name = raw;
  if (target.mode === 'file' && !fileExt(name)) name += '.tex';
  showDialogError(inputError, '');
  setInputBusy(true);
  const busyLabel = target.mode === 'project'
    ? 'Creating project...'
    : target.mode === 'file'
      ? 'Creating file...'
      : 'Renaming...';
  setStatus(busyLabel, 'busy');

  try {
    if (target.mode === 'project') {
      await request('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    } else if (target.mode === 'file') {
      await request(`/api/project?project=${encodeURIComponent(target.project)}&file=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: '' }),
      });
    } else if (target.mode === 'rename-project') {
      await request('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: target.project, newName: name }),
      });
    } else if (target.mode === 'rename-file') {
      await request('/api/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: target.project, file: target.file, newFile: name }),
      });
    } else if (target.mode === 'rename-folder') {
      await request('/api/rename-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: target.project, folder: target.file, newFolder: name }),
      });
    }
  } catch (error) {
    setStatus(target.mode.startsWith('rename') ? 'Rename failed' : 'Create failed', 'error');
    setOutput(error.message);
    showDialogError(inputError, error.message);
    setInputBusy(false);
    return;
  }

  closeInputDialog();
  setInputBusy(false);
  if (target.mode === 'rename-project') {
    if (expandedProjects.has(target.project)) {
      expandedProjects.delete(target.project);
      expandedProjects.add(name);
    }
    const wasActive = currentProject === target.project;
    if (wasActive) currentProject = name;
    await loadProjects();
    if (wasActive) await loadProject(name, currentFile);
    else setStatus('Ready');
    return;
  }
  if (target.mode === 'rename-file') {
    const wasActive = currentProject === target.project && currentFile === target.file;
    if (currentProject === target.project) {
      openTabs = openTabs.map((file) => (file === target.file ? name : file));
    }
    await loadProjects();
    if (wasActive) await loadProject(target.project, name);
    else {
      renderFileTabs();
      setStatus('Ready');
    }
    return;
  }
  if (target.mode === 'rename-folder') {
    const oldPrefix = `${target.file}/`;
    const newPrefix = `${name}/`;
    const wasInside = currentProject === target.project && currentFile.startsWith(oldPrefix);
    const nextCurrentFile = wasInside ? newPrefix + currentFile.slice(oldPrefix.length) : currentFile;
    if (currentProject === target.project) {
      openTabs = openTabs.map((f) => (f.startsWith(oldPrefix) ? newPrefix + f.slice(oldPrefix.length) : f));
    }
    const oldKey = `${target.project}/${target.file}`;
    const newKey = `${target.project}/${name}`;
    for (const key of [...expandedFolders]) {
      if (key === oldKey) {
        expandedFolders.delete(key);
        expandedFolders.add(newKey);
      } else if (key.startsWith(`${oldKey}/`)) {
        expandedFolders.delete(key);
        expandedFolders.add(newKey + key.slice(oldKey.length));
      }
    }
    await loadProjects();
    if (wasInside) await loadProject(target.project, nextCurrentFile);
    else {
      renderFileTabs();
      setStatus('Ready');
    }
    return;
  }
  await finishTreeChange(
    target.mode === 'project'
      ? { project: name, file: 'main.tex' }
      : { project: target.project, file: name },
  );
});
inputCancel.addEventListener('click', () => {
  if (!inputBusy) closeInputDialog();
});
inputDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!inputBusy) closeInputDialog();
});
confirmDelete.addEventListener('click', async () => {
  if (!confirmTarget || confirmBusy) return;
  const target = confirmTarget;
  setConfirmBusy(true);
  setStatus(target.type === 'project' ? 'Deleting project...' : 'Deleting file...', 'busy');

  try {
    if (target.type === 'folder') {
      const params = new URLSearchParams({ project: target.project, folder: target.folder });
      await request(`/api/folder?${params}`, { method: 'DELETE' });
    } else {
      const params = new URLSearchParams({ project: target.project });
      if (target.type === 'file') params.set('file', target.file);
      await request(`/api/project?${params}`, { method: 'DELETE' });
    }
  } catch (error) {
    setStatus('Delete failed', 'error');
    setOutput(error.message);
    showDialogError(confirmError, error.message);
    setConfirmBusy(false);
    return;
  }

  closeConfirmDialog();
  setConfirmBusy(false);
  await finishDelete(target);
});
confirmCancel.addEventListener('click', () => {
  if (!confirmBusy) closeConfirmDialog();
});
confirmDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!confirmBusy) closeConfirmDialog();
});
fileUpload.addEventListener('change', async () => {
  const file = fileUpload.files?.[0];
  fileUpload.value = '';
  if (!file || !uploadTargetProject) return;
  const project = uploadTargetProject;
  const binary = isBinaryAsset(file.name);
  const supportedText = isSupportedTextFile(file.name);
  if (!binary && !supportedText) {
    setStatus('Upload failed', 'error');
    setOutput(`Unsupported file type: ${file.name}`);
    return;
  }

  setBusy(true);
  setStatus('Uploading...', 'busy');
  try {
    if (binary) {
      await request(`/api/asset?project=${encodeURIComponent(project)}&file=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
      });
    } else {
      const source = await file.text();
      await request(`/api/project?project=${encodeURIComponent(project)}&file=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source }),
      });
    }
  } catch (error) {
    setStatus('Upload failed', 'error');
    setOutput(error.message);
    setBusy(false);
    return;
  }

  setBusy(false);
  if (binary) {
    try {
      await loadProjects();
      expandedProjects.add(project);
      renderTree();
      setStatus('Asset uploaded', 'success');
    } catch (error) {
      setStatus('Load failed', 'error');
      setOutput(error.message);
    }
    return;
  }
  await finishTreeChange({ project, file: file.name });
});
prevPageButton.addEventListener('click', () => goToPage(currentPage - 1));
nextPageButton.addEventListener('click', () => goToPage(currentPage + 1));
fitWidthButton.addEventListener('click', () => applyFitMode('width'));
fitPageButton.addEventListener('click', () => applyFitMode('page'));
pageInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const parsed = Number.parseInt(pageInput.value, 10);
  if (Number.isFinite(parsed)) goToPage(parsed);
  else pageInput.value = String(currentPage);
  pageInput.blur();
});
pageInput.addEventListener('blur', () => {
  const parsed = Number.parseInt(pageInput.value, 10);
  if (Number.isFinite(parsed) && parsed !== currentPage) goToPage(parsed);
  else pageInput.value = String(currentPage);
});
pdfPages.addEventListener('wheel', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  zoomBy(event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
}, { passive: false });
zoomOutButton.addEventListener('click', () => zoomBy(-ZOOM_STEP));
zoomInButton.addEventListener('click', () => zoomBy(ZOOM_STEP));
pdfPages.addEventListener('scroll', updateCurrentPageFromScroll);
saveSwitchButton.addEventListener('click', saveAndSwitch);
discardSwitchButton.addEventListener('click', discardAndSwitch);
cancelSwitchButton.addEventListener('click', () => {
  pendingJumpLine = null;
  closeUnsavedDialog();
});
unsavedDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  if (!dialogBusy) {
    pendingJumpLine = null;
    closeUnsavedDialog();
  }
});

document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;
  if (unsavedDialog.open || inputDialog.open || confirmDialog.open) return;

  if (event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveFileOnly();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    compileProject();
  }
});

window.addEventListener('beforeunload', (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

function dismissSplashScreen(startedAt) {
  const splash = document.querySelector('#splash-screen');
  if (!splash) return;
  const elapsed = Date.now() - startedAt;
  const wait = Math.max(0, 1200 - elapsed);
  setTimeout(() => {
    splash.classList.add('is-hidden');
    setTimeout(() => splash.remove(), 550);
  }, wait);
}

async function init() {
  const startedAt = Date.now();
  try {
    await initEditor();
    await loadProjects();
  } catch (error) {
    setStatus('Load failed', 'error');
    setOutput(error.message);
    dismissSplashScreen(startedAt);
    return;
  }
  await loadProject(preferredProjectName());
  dismissSplashScreen(startedAt);
}

const LAYOUT_STORAGE_KEY = 'texsmith.layout.v1';

function initResizers() {
  const appEl = document.querySelector('.app');
  const workspaceEl = document.querySelector('.workspace');
  const previewPaneEl = document.querySelector('.preview-pane');
  const sidebarResizer = document.querySelector('#resizer-sidebar');
  const previewResizer = document.querySelector('#resizer-preview');
  const outputResizer = document.querySelector('#resizer-output');
  if (!appEl || !workspaceEl || !previewPaneEl || !sidebarResizer || !previewResizer || !outputResizer) return;

  const state = { sidebarWidth: 220, editorRatio: 0.5, outputHeight: 160 };
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (Number.isFinite(saved.sidebarWidth)) state.sidebarWidth = saved.sidebarWidth;
      if (Number.isFinite(saved.editorRatio)) state.editorRatio = saved.editorRatio;
      if (Number.isFinite(saved.outputHeight)) state.outputHeight = saved.outputHeight;
    }
  } catch {
    // Ignore invalid storage entries.
  }

  const apply = () => {
    const editorFr = Math.max(10, Math.round(state.editorRatio * 100));
    const previewFr = Math.max(10, 100 - editorFr);
    workspaceEl.style.setProperty('--sidebar-width', `${Math.round(state.sidebarWidth)}px`);
    workspaceEl.style.setProperty('--editor-fr', `${editorFr}fr`);
    workspaceEl.style.setProperty('--preview-fr', `${previewFr}fr`);
    previewPaneEl.style.setProperty('--output-height', `${Math.round(state.outputHeight)}px`);
  };

  const persist = () => {
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors.
    }
  };

  const attachDrag = (handle, onMove) => {
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      handle.classList.add('is-dragging');
      handle.setPointerCapture?.(event.pointerId);
      const startX = event.clientX;
      const startY = event.clientY;
      const snapshot = { ...state };
      const move = (moveEvent) => {
        onMove(moveEvent.clientX - startX, moveEvent.clientY - startY, snapshot);
        apply();
      };
      const up = () => {
        handle.classList.remove('is-dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        persist();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
  };

  attachDrag(sidebarResizer, (dx, _dy, snap) => {
    const maxSidebar = Math.max(150, Math.min(480, workspaceEl.clientWidth - 460));
    state.sidebarWidth = Math.max(150, Math.min(maxSidebar, snap.sidebarWidth + dx));
  });

  attachDrag(previewResizer, (dx, _dy, snap) => {
    const available = Math.max(400, workspaceEl.clientWidth - state.sidebarWidth - 52);
    const nextPx = snap.editorRatio * available + dx;
    state.editorRatio = Math.max(0.2, Math.min(0.8, nextPx / available));
  });

  attachDrag(outputResizer, (_dx, dy, snap) => {
    const maxHeight = Math.max(140, Math.floor((previewPaneEl.clientHeight || window.innerHeight) * 0.65));
    state.outputHeight = Math.max(88, Math.min(maxHeight, snap.outputHeight - dy));
  });

  apply();
}

function initPdfResizeObserver() {
  if (typeof ResizeObserver !== 'function') return;
  let timer = null;
  let lastWidth = pdfPages.clientWidth;
  let lastHeight = pdfPages.clientHeight;
  const observer = new ResizeObserver(() => {
    if (!pdfDocument || !fitMode) return;
    const w = pdfPages.clientWidth;
    const h = pdfPages.clientHeight;
    if (Math.abs(w - lastWidth) < 2 && Math.abs(h - lastHeight) < 2) return;
    lastWidth = w;
    lastHeight = h;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (pdfDocument && fitMode) applyFitMode(fitMode);
    }, 120);
  });
  observer.observe(pdfPages);
}

function initEditorToolbar() {
  const toolbar = document.querySelector('#editor-toolbar');
  if (!toolbar) return;

  const closeMenus = () => {
    for (const popover of toolbar.querySelectorAll('.ed-popover')) {
      popover.hidden = true;
    }
    for (const btn of toolbar.querySelectorAll('[data-ed-menu]')) {
      btn.setAttribute('aria-expanded', 'false');
    }
  };

  toolbar.addEventListener('click', (event) => {
    const menuBtn = event.target.closest('[data-ed-menu]');
    if (menuBtn) {
      const target = document.getElementById(menuBtn.dataset.edMenu);
      const willOpen = target?.hidden;
      closeMenus();
      if (target && willOpen) {
        target.hidden = false;
        menuBtn.setAttribute('aria-expanded', 'true');
      }
      return;
    }

    const symBtn = event.target.closest('[data-ed-sym]');
    if (symBtn && editorApi) {
      editorApi.insertSnippet(symBtn.dataset.edSym);
      closeMenus();
      return;
    }

    const actionBtn = event.target.closest('[data-ed-action]');
    if (!actionBtn || !editorApi) return;
    closeMenus();
    const action = actionBtn.dataset.edAction;
    if (action === 'undo') editorApi.undo();
    else if (action === 'redo') editorApi.redo();
    else if (action === 'search') editorApi.openSearch();
    else if (action === 'bold') editorApi.wrapSelection('\\textbf{', '}', 'text');
    else if (action === 'italic') editorApi.wrapSelection('\\textit{', '}', 'text');
    else if (action === 'math') editorApi.wrapSelection('$', '$', 'x');
    else if (action === 'section') editorApi.wrapSelection('\\section{', '}', 'Title');
    else if (action === 'subsection') editorApi.wrapSelection('\\subsection{', '}', 'Title');
    else if (action === 'subsubsection') editorApi.wrapSelection('\\subsubsection{', '}', 'Title');
    else if (action === 'paragraph') editorApi.wrapSelection('\\paragraph{', '}', 'Title');
    else if (action === 'link') editorApi.wrapSelection('\\href{https://example.com}{', '}', 'link text');
    else if (action === 'cite') editorApi.wrapSelection('\\cite{', '}', 'key');
    else if (action === 'ref') editorApi.wrapSelection('\\ref{', '}', 'label');
    else if (action === 'figure') {
      editorApi.insertSnippet('\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{image.png}\n  \\caption{Caption}\n  \\label{fig:label}\n\\end{figure}\n', 74);
    } else if (action === 'itemize') {
      editorApi.insertSnippet('\\begin{itemize}\n  \\item \n\\end{itemize}\n', 24);
    } else if (action === 'table') {
      editorApi.insertSnippet('\\begin{table}[htbp]\n  \\centering\n  \\caption{Caption}\n  \\label{tab:label}\n  \\begin{tabular}{ll}\n    A & B \\\\\n    C & D \\\\\n  \\end{tabular}\n\\end{table}\n', 44);
    }
  });

  document.addEventListener('click', (event) => {
    if (!toolbar.contains(event.target)) closeMenus();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenus();
  });
}

fileTabs?.addEventListener('click', async (event) => {
  if (saving || compiling) return;
  const closeBtn = event.target.closest('[data-close-file]');
  if (closeBtn) {
    const fileToClose = closeBtn.dataset.closeFile;
    if (openTabs.length <= 1) return;
    if (fileToClose === currentFile) {
      const idx = openTabs.indexOf(fileToClose);
      const nextFile = openTabs[idx - 1] || openTabs[idx + 1] || 'main.tex';
      if (dirty) {
        openUnsavedDialog({ project: currentProject, file: nextFile });
        return;
      }
      openTabs = openTabs.filter((file) => file !== fileToClose);
      await loadProject(currentProject, nextFile);
    } else {
      openTabs = openTabs.filter((file) => file !== fileToClose);
      renderFileTabs();
    }
    return;
  }

  const tabBtn = event.target.closest('[data-file]');
  if (!tabBtn) return;
  await requestSwitch({ project: currentProject, file: tabBtn.dataset.file });
});

updatePdfControls();
renderDiagnostics([]);
function initCompileMenu() {
  if (!compileMenuButton || !compileMenu) return;

  const syncMenu = () => {
    if (autoCompileToggle) autoCompileToggle.checked = autoCompileOnSave;
    for (const btn of compileMenu.querySelectorAll('[data-engine]')) {
      btn.setAttribute('aria-checked', String(btn.dataset.engine === compileEngine));
    }
  };

  const closeMenu = () => {
    compileMenu.hidden = true;
    compileMenuButton.setAttribute('aria-expanded', 'false');
  };

  compileMenuButton.addEventListener('click', (event) => {
    event.stopPropagation();
    const willOpen = compileMenu.hidden;
    if (willOpen) {
      syncMenu();
      compileMenu.hidden = false;
      compileMenuButton.setAttribute('aria-expanded', 'true');
    } else {
      closeMenu();
    }
  });

  compileMenu.addEventListener('click', async (event) => {
    const engineBtn = event.target.closest('[data-engine]');
    if (engineBtn) {
      compileEngine = engineBtn.dataset.engine;
      saveCompilePrefs();
      syncMenu();
      closeMenu();
      setStatus(`Engine: ${compileEngine}`);
      return;
    }

    const actionBtn = event.target.closest('[data-compile-action]');
    if (!actionBtn) return;
    closeMenu();
    if (actionBtn.dataset.compileAction === 'recompile') {
      await compileProject();
    } else if (actionBtn.dataset.compileAction === 'clean-recompile') {
      await cleanProject();
      await compileProject();
    }
  });

  autoCompileToggle?.addEventListener('change', () => {
    autoCompileOnSave = Boolean(autoCompileToggle.checked);
    saveCompilePrefs();
    setStatus(autoCompileOnSave ? 'Auto-compile enabled' : 'Auto-compile disabled');
    if (autoCompileOnSave) {
      if (autoCompileTimer) clearTimeout(autoCompileTimer);
      autoCompileTimer = setTimeout(() => {
        autoCompileTimer = null;
        runAutoCompile();
      }, 200);
    } else if (autoCompileTimer) {
      clearTimeout(autoCompileTimer);
      autoCompileTimer = null;
      autoCompileQueued = false;
    }
  });

  document.addEventListener('click', (event) => {
    if (!compileMenu.contains(event.target) && event.target !== compileMenuButton) {
      closeMenu();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });

  syncMenu();
}

const LAYOUT_MODE_KEY = 'texsmith.layout.mode';

function initLayoutSwitcher() {
  const workspaceEl = document.querySelector('.workspace');
  const switcher = document.querySelector('.layout-switcher');
  if (!workspaceEl || !switcher) return;

  const applyMode = (mode) => {
    const valid = ['editor', 'split', 'pdf'].includes(mode) ? mode : 'split';
    workspaceEl.dataset.layout = valid;
    for (const btn of switcher.querySelectorAll('.layout-btn')) {
      const active = btn.dataset.layout === valid;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    try {
      localStorage.setItem(LAYOUT_MODE_KEY, valid);
    } catch {
      // Ignore storage quota errors.
    }
  };

  let initial = 'split';
  try {
    initial = localStorage.getItem(LAYOUT_MODE_KEY) || 'split';
  } catch {
    initial = 'split';
  }
  applyMode(initial);

  switcher.addEventListener('click', (event) => {
    const btn = event.target.closest('.layout-btn');
    if (!btn) return;
    applyMode(btn.dataset.layout);
  });
}

let lastSynctexClick = null;

async function synctexForward() {
  if (!currentProject || !editorApi) return;
  const line = editorApi.getCursorLine?.() || 1;
  try {
    const params = new URLSearchParams({ project: currentProject, file: currentFile, entry: currentEntry, line: String(line) });
    const data = await request(`/api/synctex/forward?${params}`);
    if (!pdfDocument) return;
    currentPage = Math.max(1, Math.min(pdfDocument.numPages, data.page));
    updatePdfControls();
    scrollToPage(currentPage, 'smooth');
    const slot = pdfPages.querySelector(`.pdf-page-slot[data-page="${currentPage}"]`);
    if (slot) {
      slot.querySelector('.synctex-highlight')?.remove();
      const marker = document.createElement('div');
      marker.className = 'synctex-highlight';
      const yPx = Math.max(0, Math.min(slot.clientHeight - 22, (data.y || 0) * zoom));
      marker.style.top = `${yPx}px`;
      slot.appendChild(marker);
      setTimeout(() => marker.remove(), 1500);
    }
    setStatus(`PDF page ${currentPage}`);
  } catch (error) {
    setStatus('SyncTeX failed', 'error');
    setOutput(error.message);
  }
}

async function synctexInverse(coords = null) {
  if (!currentProject || !pdfDocument) return;
  const target = coords || lastSynctexClick || { page: currentPage, x: 100, y: 200 };
  try {
    const params = new URLSearchParams({
      project: currentProject,
      entry: currentEntry,
      page: String(target.page),
      x: String(Math.round(target.x * 10) / 10),
      y: String(Math.round(target.y * 10) / 10),
    });
    const data = await request(`/api/synctex/inverse?${params}`);
    if (data.file === currentFile) {
      jumpToEditorLine(data.line);
    } else {
      pendingJumpLine = data.line;
      await requestSwitch({ project: currentProject, file: data.file });
    }
    setStatus(`${data.file}:${data.line}`);
  } catch (error) {
    setStatus('SyncTeX failed', 'error');
    setOutput(error.message);
  }
}

function initSynctexControls() {
  const forwardBtn = document.querySelector('#synctex-forward');
  const inverseBtn = document.querySelector('#synctex-inverse');
  forwardBtn?.addEventListener('pointerdown', (event) => event.stopPropagation());
  inverseBtn?.addEventListener('pointerdown', (event) => event.stopPropagation());
  forwardBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    synctexForward();
  });
  inverseBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    synctexInverse();
  });
  pdfPages.addEventListener('dblclick', (event) => {
    const slot = event.target.closest('.pdf-page-slot[data-page]');
    if (!slot) return;
    const rect = slot.getBoundingClientRect();
    const x = (event.clientX - rect.left) / zoom;
    const y = (event.clientY - rect.top) / zoom;
    const page = Number(slot.dataset.page);
    lastSynctexClick = { page, x, y };
    synctexInverse(lastSynctexClick);
  });
}

const RAIL_STATE_KEY = 'texsmith.rail.v1';

function initIconRail() {
  const workspaceEl = document.querySelector('.workspace');
  const rail = document.querySelector('.icon-rail');
  const settingsEngine = document.querySelector('#settings-engine');
  const settingsAutoCompile = document.querySelector('#settings-auto-compile');
  if (!workspaceEl || !rail) return;

  let activePanel = 'files';
  let collapsed = false;
  try {
    const saved = JSON.parse(localStorage.getItem(RAIL_STATE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (typeof saved.activePanel === 'string') activePanel = saved.activePanel;
      collapsed = Boolean(saved.collapsed);
    }
  } catch {
    // Ignore invalid storage entries.
  }

  const persist = () => {
    try {
      localStorage.setItem(RAIL_STATE_KEY, JSON.stringify({ activePanel, collapsed }));
    } catch {
      // Ignore storage quota errors.
    }
  };

  const sync = () => {
    workspaceEl.dataset.sidebarCollapsed = String(collapsed);
    for (const btn of rail.querySelectorAll('.rail-btn')) {
      const isActive = !collapsed && btn.dataset.panel === activePanel;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    }
    for (const view of document.querySelectorAll('.sidebar-view')) {
      view.hidden = view.dataset.view !== activePanel;
    }
    if (settingsEngine) settingsEngine.value = compileEngine;
    if (settingsAutoCompile) settingsAutoCompile.checked = autoCompileOnSave;
  };

  rail.addEventListener('click', (event) => {
    const btn = event.target.closest('.rail-btn');
    if (!btn) return;
    const panel = btn.dataset.panel;
    if (!collapsed && panel === activePanel) {
      collapsed = true;
    } else {
      activePanel = panel;
      collapsed = false;
    }
    persist();
    sync();
  });

  settingsEngine?.addEventListener('change', () => {
    compileEngine = settingsEngine.value;
    saveCompilePrefs();
    setStatus(`Engine: ${compileEngine}`);
  });

  settingsAutoCompile?.addEventListener('change', () => {
    autoCompileOnSave = Boolean(settingsAutoCompile.checked);
    if (autoCompileToggle) autoCompileToggle.checked = autoCompileOnSave;
    saveCompilePrefs();
    setStatus(autoCompileOnSave ? 'Auto-compile enabled' : 'Auto-compile disabled');
    if (autoCompileOnSave) {
      if (autoCompileTimer) clearTimeout(autoCompileTimer);
      autoCompileTimer = setTimeout(() => {
        autoCompileTimer = null;
        runAutoCompile();
      }, 200);
    }
  });

  sync();
}

async function jumpToFileAndLine(file, line) {
  const targetLine = Number(line);
  if (!Number.isFinite(targetLine)) return;
  if (file === currentFile) {
    jumpToEditorLine(targetLine);
    return;
  }
  pendingJumpLine = targetLine;
  await requestSwitch({ project: currentProject, file });
}

function initSearchAndOutline() {
  const searchForm = document.querySelector('#project-search-form');
  const searchInput = document.querySelector('#project-search-input');
  const searchResults = document.querySelector('#project-search-results');
  const outlineList = document.querySelector('#project-outline-list');
  const refreshOutlineBtn = document.querySelector('#refresh-outline-button');

  const runSearch = async () => {
    if (!currentProject || !searchInput || !searchResults) return;
    const q = searchInput.value.trim();
    if (!q) {
      searchResults.innerHTML = '<p class="sidebar-placeholder">Type to search across all project text files.</p>';
      return;
    }
    try {
      const params = new URLSearchParams({ project: currentProject, q });
      const data = await request(`/api/search?${params}`);
      if (!data.results.length) {
        searchResults.innerHTML = '<p class="sidebar-placeholder">No matches found.</p>';
        return;
      }
      searchResults.replaceChildren(
        ...data.results.map((hit) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sidebar-result-item';
          btn.dataset.file = hit.file;
          btn.dataset.line = String(hit.line);

          const meta = document.createElement('span');
          meta.className = 'sidebar-result-meta';
          meta.textContent = `${hit.file}:${hit.line}`;

          const text = document.createElement('span');
          text.className = 'sidebar-result-text';
          text.textContent = hit.text;

          btn.append(meta, text);
          return btn;
        }),
      );
    } catch (error) {
      searchResults.innerHTML = '';
      const msg = document.createElement('p');
      msg.className = 'sidebar-placeholder';
      msg.textContent = error.message;
      searchResults.appendChild(msg);
    }
  };

  const loadOutline = async () => {
    if (!currentProject || !outlineList) return;
    try {
      const data = await request(`/api/outline?project=${encodeURIComponent(currentProject)}`);
      if (!data.items.length) {
        outlineList.innerHTML = '<p class="sidebar-placeholder">No headings or labels found.</p>';
        return;
      }
      outlineList.replaceChildren(
        ...data.items.map((item) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = item.kind === 'label' ? 'outline-item is-label' : 'outline-item';
          btn.style.paddingLeft = `${10 + Math.max(0, (item.level || 0) - 1) * 12}px`;
          btn.dataset.file = item.file;
          btn.dataset.line = String(item.line);
          btn.title = `${item.file}:${item.line}`;

          const title = document.createElement('span');
          title.className = 'outline-title';
          title.textContent = item.kind === 'label' ? `# ${item.title}` : item.title;

          const file = document.createElement('span');
          file.className = 'outline-file';
          file.textContent = item.file === currentFile ? `:${item.line}` : item.file;

          btn.append(title, file);
          return btn;
        }),
      );
    } catch (error) {
      outlineList.innerHTML = '';
      const msg = document.createElement('p');
      msg.className = 'sidebar-placeholder';
      msg.textContent = error.message;
      outlineList.appendChild(msg);
    }
  };

  searchForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    runSearch();
  });

  let searchTimer = null;
  searchInput?.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 250);
  });

  searchResults?.addEventListener('click', (event) => {
    const btn = event.target.closest('.sidebar-result-item');
    if (!btn) return;
    jumpToFileAndLine(btn.dataset.file, btn.dataset.line);
  });

  outlineList?.addEventListener('click', (event) => {
    const btn = event.target.closest('.outline-item');
    if (!btn) return;
    jumpToFileAndLine(btn.dataset.file, btn.dataset.line);
  });

  refreshOutlineBtn?.addEventListener('click', loadOutline);
  document.querySelector('.icon-rail')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.rail-btn');
    if (btn?.dataset.panel === 'outline') loadOutline();
  });
}

function buildLineDiff(beforeText, afterText) {
  const a = beforeText.split('\n');
  const b = afterText.split('\n');
  const m = a.length;
  const n = b.length;
  // Fall back to full replace display for very large files.
  if (m * n > 250_000) {
    return [
      ...a.map((line) => ({ type: 'del', text: line })),
      ...b.map((line) => ({ type: 'add', text: line })),
    ];
  }
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: 'ctx', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'del', text: a[i] });
      i += 1;
    } else {
      ops.push({ type: 'add', text: b[j] });
      j += 1;
    }
  }
  while (i < m) ops.push({ type: 'del', text: a[i++] });
  while (j < n) ops.push({ type: 'add', text: b[j++] });
  return ops;
}

function initHistoryPanel() {
  const listEl = document.querySelector('#project-history-list');
  const saveBtn = document.querySelector('#save-snapshot-button');
  const refreshBtn = document.querySelector('#refresh-history-button');
  const dialog = document.querySelector('#history-dialog');
  const metaEl = document.querySelector('#history-dialog-meta');
  const diffEl = document.querySelector('#history-diff');
  const closeBtn = document.querySelector('#history-close');
  const restoreBtn = document.querySelector('#history-restore');
  if (!listEl || !dialog) return;

  let activeSnapshotId = null;

  const loadHistory = async () => {
    if (!currentProject || !currentFile) return;
    try {
      const params = new URLSearchParams({ project: currentProject, file: currentFile });
      const data = await request(`/api/history?${params}`);
      if (!data.snapshots.length) {
        listEl.innerHTML = '<p class="sidebar-placeholder">No snapshots yet for this file. Click + to save one.</p>';
        return;
      }
      listEl.replaceChildren(
        ...data.snapshots.map((snap) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'sidebar-result-item';
          btn.dataset.snapshotId = snap.id;

          const meta = document.createElement('span');
          meta.className = 'sidebar-result-meta';
          const when = snap.createdAt ? new Date(snap.createdAt).toLocaleString() : snap.id;
          meta.textContent = when;

          const label = document.createElement('span');
          label.className = 'sidebar-result-text';
          label.textContent = snap.label || 'Snapshot';

          btn.append(label, meta);
          return btn;
        }),
      );
    } catch (error) {
      listEl.innerHTML = '';
      const msg = document.createElement('p');
      msg.className = 'sidebar-placeholder';
      msg.textContent = error.message;
      listEl.appendChild(msg);
    }
  };

  saveBtn?.addEventListener('click', async () => {
    if (!currentProject || !currentFile || saving || compiling) return;
    try {
      if (dirty) await saveCurrentSource();
      await request('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: currentProject, file: currentFile, label: 'Manual snapshot' }),
      });
      setStatus('Snapshot saved', 'success');
      await loadHistory();
    } catch (error) {
      setStatus('Snapshot failed', 'error');
      setOutput(error.message);
    }
  });

  refreshBtn?.addEventListener('click', loadHistory);

  listEl.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-snapshot-id]');
    if (!btn) return;
    const id = btn.dataset.snapshotId;
    try {
      const params = new URLSearchParams({ project: currentProject, file: currentFile, id });
      const data = await request(`/api/history?${params}`);
      activeSnapshotId = id;
      const snap = data.snapshot;
      metaEl.textContent = `${currentFile} — ${snap.label || 'Snapshot'} (${new Date(snap.createdAt).toLocaleString()})`;
      const ops = buildLineDiff(getEditorValue(), snap.source || '');
      diffEl.replaceChildren(
        ...ops.map((op) => {
          const span = document.createElement('span');
          span.className = op.type === 'add' ? 'diff-add' : op.type === 'del' ? 'diff-del' : 'diff-ctx';
          const prefix = op.type === 'add' ? '+ ' : op.type === 'del' ? '- ' : '  ';
          span.textContent = `${prefix}${op.text}`;
          return span;
        }),
      );
      dialog.showModal();
    } catch (error) {
      setStatus('Load failed', 'error');
      setOutput(error.message);
    }
  });

  closeBtn?.addEventListener('click', () => {
    activeSnapshotId = null;
    if (dialog.open) dialog.close();
  });

  restoreBtn?.addEventListener('click', async () => {
    if (!activeSnapshotId || saving || compiling) return;
    try {
      const data = await request('/api/history/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project: currentProject, file: currentFile, id: activeSnapshotId }),
      });
      setEditorValue(data.source);
      currentFileMtimeMs = data.mtimeMs ?? null;
      setDirty(false);
      setStatus('Snapshot restored', 'success');
      if (dialog.open) dialog.close();
      activeSnapshotId = null;
      await loadHistory();
    } catch (error) {
      setStatus('Restore failed', 'error');
      setOutput(error.message);
    }
  });

  document.querySelector('.icon-rail')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.rail-btn');
    if (btn?.dataset.panel === 'history') loadHistory();
  });
}

const DOC_FONT_PRESETS = {
  lmodern: '\\usepackage[T1]{fontenc}\n\\usepackage{lmodern}',
  mathptmx: '\\usepackage[T1]{fontenc}\n\\usepackage{mathptmx}',
  mathpazo: '\\usepackage[T1]{fontenc}\n\\usepackage{mathpazo}',
  charter: '\\usepackage[T1]{fontenc}\n\\usepackage{charter}',
  tgtermes: '\\usepackage[T1]{fontenc}\n\\usepackage{tgtermes}',
  tgpagella: '\\usepackage[T1]{fontenc}\n\\usepackage{tgpagella}',
  helvet: '\\usepackage[T1]{fontenc}\n\\usepackage[scaled]{helvet}\n\\renewcommand{\\familydefault}{\\sfdefault}',
  tgheros: '\\usepackage[T1]{fontenc}\n\\usepackage{tgheros}\n\\renewcommand{\\familydefault}{\\sfdefault}',
};

const FONT_BLOCK_RE = /\n?% texsmith-font:start\n[\s\S]*?% texsmith-font:end\n?/;

function applyDocumentFontToSource(source, fontKey) {
  const cleaned = source.replace(FONT_BLOCK_RE, '\n');
  if (!fontKey || !DOC_FONT_PRESETS[fontKey]) return cleaned;

  const block = `\n% texsmith-font:start\n${DOC_FONT_PRESETS[fontKey]}\n% texsmith-font:end\n`;
  const beginDocIdx = cleaned.indexOf('\\begin{document}');
  if (beginDocIdx >= 0) {
    return `${cleaned.slice(0, beginDocIdx).trimEnd()}\n${block}\n${cleaned.slice(beginDocIdx)}`;
  }
  return `${cleaned.trimEnd()}\n${block}`;
}

function initDocumentFontSetting() {
  const select = document.querySelector('#settings-doc-font');
  if (!select) return;

  select.addEventListener('change', async () => {
    const fontKey = select.value;
    if (!currentProject) return;
    try {
      if (currentFile === 'main.tex') {
        const nextSource = applyDocumentFontToSource(getEditorValue(), fontKey);
        setEditorValue(nextSource);
        setDirty(true);
        scheduleAutoSaveAndCompile();
        setStatus(fontKey ? `Font: ${fontKey}` : 'Font preset removed', 'success');
      } else {
        const data = await request(`/api/project?project=${encodeURIComponent(currentProject)}&file=main.tex`);
        const nextSource = applyDocumentFontToSource(data.source || '', fontKey);
        await request(`/api/project?project=${encodeURIComponent(currentProject)}&file=main.tex`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source: nextSource, expectedMtimeMs: data.mtimeMs }),
        });
        setStatus(fontKey ? `Font: ${fontKey} (main.tex)` : 'Font preset removed', 'success');
        if (autoCompileOnSave) runAutoCompile();
      }
    } catch (error) {
      setStatus('Font update failed', 'error');
      setOutput(error.message);
    }
  });
}

const ENGINE_INSTALL_HINTS = {
  pdflatex: 'sudo apt install -y texlive-latex-base',
  xelatex: 'sudo apt install -y texlive-xetex',
  lualatex: 'sudo apt install -y texlive-luatex',
};

const ENGINE_LABELS = {
  pdflatex: 'pdfLaTeX',
  xelatex: 'XeLaTeX',
  lualatex: 'LuaLaTeX',
};

let lastEngineInfo = null;
let texSetupDismissed = false;
let texSetupWired = false;

function renderTexSetupStatus(info) {
  const statusEl = document.querySelector('#tex-setup-status');
  const includesEl = document.querySelector('#tex-setup-includes');
  const cmdEl = document.querySelector('#tex-setup-command');
  const installBtn = document.querySelector('#tex-setup-install');
  const copyEl = document.querySelector('#tex-setup-copy');
  if (!statusEl || !info) return;

  const e = info.engines || {};
  const hasAnyEngine = Boolean(e.pdflatex || e.xelatex || e.lualatex);
  const pill = (name, ok) => `
    <div class="tex-tool-pill">
      <span class="tex-tool-name">${name}</span>
      <span class="tex-tool-state ${ok ? 'is-ok' : 'is-missing'}">${ok ? 'Installed' : 'Missing'}</span>
    </div>
  `;
  statusEl.innerHTML = [
    pill('pdfLaTeX', e.pdflatex),
    pill('XeLaTeX', e.xelatex),
    pill('LuaLaTeX', e.lualatex),
  ].join('');

  if (includesEl) {
    includesEl.textContent = info.includesNote || '';
  }
  if (cmdEl) {
    cmdEl.textContent = info.installCommand || '';
  }
  if (installBtn) {
    installBtn.hidden = !info.canAutoInstall || hasAnyEngine;
  }
  if (copyEl) {
    copyEl.textContent = info.canAutoInstall
      ? 'TeXsmith needs MiKTeX to compile PDFs. Install it automatically with winget or run the command below in PowerShell.'
      : 'TeXsmith needs a LaTeX engine (pdfLaTeX, XeLaTeX, or LuaLaTeX) on your PATH to compile PDFs. Run the command below in a terminal, then click Re-check.';
  }
}

function wireTexSetupDialog() {
  if (texSetupWired) return;
  const dialog = document.querySelector('#tex-setup-dialog');
  if (!dialog) return;
  texSetupWired = true;

  const closeBtn = document.querySelector('#tex-setup-close');
  const copyBtn = document.querySelector('#tex-setup-copy-cmd');
  const recheckBtn = document.querySelector('#tex-setup-recheck');
  const installBtn = document.querySelector('#tex-setup-install');
  const messageEl = document.querySelector('#tex-setup-message');
  const progressEl = document.querySelector('#tex-setup-progress');
  const outputEl = document.querySelector('#tex-setup-output');

  const setMessage = (text, kind = '') => {
    if (!messageEl) return;
    messageEl.hidden = !text;
    messageEl.textContent = text || '';
    messageEl.classList.toggle('is-success', kind === 'success');
  };

  const setProgressVisible = (visible) => {
    if (progressEl) progressEl.hidden = !visible;
  };

  const setInstallOutput = (text) => {
    if (!outputEl) return;
    outputEl.hidden = !text;
    outputEl.textContent = text || '';
    if (text) outputEl.scrollTop = outputEl.scrollHeight;
  };

  closeBtn?.addEventListener('click', () => {
    texSetupDismissed = true;
    dialog.close();
  });

  dialog.addEventListener('cancel', () => {
    texSetupDismissed = true;
  });

  copyBtn?.addEventListener('click', async () => {
    const cmd = lastEngineInfo?.installCommand || '';
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
      setMessage('Command copied to clipboard.');
    } catch {
      setMessage('Select and copy the command above.');
    }
  });

  recheckBtn?.addEventListener('click', async () => {
    setMessage('Checking compiler tools...');
    const info = await initEngineAvailability({ openIfMissing: false });
    if (info && (info.engines?.pdflatex || info.engines?.xelatex || info.engines?.lualatex)) {
      setMessage('LaTeX engine is ready!', 'success');
    } else {
      setMessage('No LaTeX engine found yet. If you just installed MiKTeX, close and reopen TeXsmith so it picks up the new PATH.');
    }
  });

  const pollInstallStatus = async () => {
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      let status;
      try {
        const res = await fetch('/api/install-tex/status', { cache: 'no-store' });
        status = await res.json();
      } catch {
        setMessage('Lost connection while checking installer progress.');
        break;
      }
      if (status.step) setMessage(status.step);
      if (status.output) setInstallOutput(status.output);
      if (!status.running) {
        setProgressVisible(false);
        if (status.engines) {
          lastEngineInfo = {
            ...(lastEngineInfo || {}),
            engines: status.engines,
          };
          renderTexSetupStatus(lastEngineInfo);
        }
        if (status.ok) {
          installBtn.hidden = true;
          if (closeBtn) closeBtn.textContent = 'Close';
          const cmdWrap = dialog.querySelector('.tex-setup-cmd-wrap');
          if (cmdWrap) cmdWrap.hidden = true;
          setMessage(
            status.needsRestart
              ? 'All installed! Please close and reopen TeXsmith to finish setup so Windows loads the new PATH.'
              : 'All installed! You can compile PDFs now.',
            'success',
          );
        } else {
          setMessage(status.error || 'Installation failed. Try running the command manually in PowerShell.');
        }
        break;
      }
    }
  };

  installBtn?.addEventListener('click', async () => {
    installBtn.disabled = true;
    installBtn.textContent = 'Installing...';
    if (recheckBtn) recheckBtn.disabled = true;
    setProgressVisible(true);
    setMessage('Starting MiKTeX installer... Do not close TeXsmith.');
    setInstallOutput('');
    try {
      const response = await fetch('/api/install-tex', { method: 'POST' });
      const data = await response.json();
      if (!response.ok && response.status !== 409) {
        setProgressVisible(false);
        setMessage(data.error || 'Could not start installer.');
        return;
      }
      if (data.step) setMessage(data.step);
      if (data.output) setInstallOutput(data.output);
      await pollInstallStatus();
    } catch (error) {
      setProgressVisible(false);
      setMessage(`Could not start installer: ${error.message}`);
    } finally {
      setProgressVisible(false);
      installBtn.disabled = false;
      installBtn.textContent = 'Install automatically';
      if (recheckBtn) recheckBtn.disabled = false;
    }
  });
}

function openTexSetupDialog(info = lastEngineInfo) {
  wireTexSetupDialog();
  const dialog = document.querySelector('#tex-setup-dialog');
  if (!dialog) return;
  if (info) renderTexSetupStatus(info);
  if (!dialog.open) {
    dialog.showModal();
    const installBtn = document.querySelector('#tex-setup-install');
    if (installBtn && !installBtn.hidden) {
      installBtn.focus();
    } else {
      document.activeElement?.blur?.();
    }
  }
}

async function initEngineAvailability({ openIfMissing = true } = {}) {
  try {
    const data = await request('/api/engines');
    const engines = data?.engines;
    if (!engines) return null;
    lastEngineInfo = data;

    if (!engines[compileEngine] && engines.pdflatex) {
      compileEngine = 'pdflatex';
      saveCompilePrefs();
    }

    for (const btn of document.querySelectorAll('#compile-menu [data-engine]')) {
      const name = btn.dataset.engine;
      const available = Boolean(engines[name]);
      btn.disabled = !available;
      btn.textContent = available ? ENGINE_LABELS[name] : `${ENGINE_LABELS[name]} (not installed)`;
      btn.title = available ? '' : `Install with: ${ENGINE_INSTALL_HINTS[name] || ''}`;
      btn.setAttribute('aria-checked', String(name === compileEngine));
    }

    const settingsEngine = document.querySelector('#settings-engine');
    if (settingsEngine) {
      for (const opt of settingsEngine.options) {
        const name = opt.value;
        const available = Boolean(engines[name]);
        opt.disabled = !available;
        opt.textContent = available ? ENGINE_LABELS[name] : `${ENGINE_LABELS[name]} (not installed)`;
      }
      settingsEngine.value = compileEngine;
    }

    const missingRequired = !engines.pdflatex && !engines.xelatex && !engines.lualatex;
    if (missingRequired && openIfMissing && !texSetupDismissed) {
      openTexSetupDialog(data);
    } else if (document.querySelector('#tex-setup-dialog')?.open) {
      renderTexSetupStatus(data);
    }
    return data;
  } catch {
    // Keep defaults if /api/engines is unavailable.
    return null;
  }
}

const THEME_STORAGE_KEY = 'texsmith.theme.v1';
const THEME_ICONS = {
  light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2m-7.07-14.93 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2m-3.66-7.07-1.41 1.41M6.34 17.66l-1.41 1.41" /></svg>',
  dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>',
  system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /></svg>',
};
const THEME_LABELS = { light: 'Light', dark: 'Dark', system: 'System' };
const THEME_ORDER = ['system', 'light', 'dark'];

function resolveTheme(pref) {
  if (pref === 'dark' || pref === 'light') return pref;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initThemeToggle() {
  const button = document.querySelector('#theme-toggle');
  const select = document.querySelector('#settings-theme');
  let pref = 'system';
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && THEME_ORDER.includes(saved)) pref = saved;
  } catch {
    pref = 'system';
  }

  const apply = () => {
    const resolved = resolveTheme(pref);
    document.documentElement.dataset.theme = resolved;
    editorApi?.setTheme?.(resolved);
    if (button) {
      button.innerHTML = THEME_ICONS[pref];
      button.title = `Theme: ${THEME_LABELS[pref]} (click to switch)`;
      button.setAttribute('aria-label', `Theme: ${THEME_LABELS[pref]}`);
    }
    if (select) select.value = pref;
  };

  button?.addEventListener('click', () => {
    const idx = THEME_ORDER.indexOf(pref);
    pref = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
    try {
      localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      // Ignore quota errors.
    }
    apply();
  });

  select?.addEventListener('change', () => {
    pref = THEME_ORDER.includes(select.value) ? select.value : 'system';
    try {
      localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      // Ignore quota errors.
    }
    apply();
  });

  const media = window.matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener?.('change', () => {
    if (pref === 'system') apply();
  });

  apply();
}

let depsDialogWired = false;
let lastDepsInfo = null;

function renderDependenciesList(info) {
  const listEl = document.querySelector('#deps-list');
  const cmdWrap = document.querySelector('#deps-cmd-wrap');
  const cmdEl = document.querySelector('#deps-command');
  const copyEl = document.querySelector('#deps-copy');
  if (!listEl || !info) return;

  const badge = (ok) => `<span class="tex-tool-state ${ok ? 'is-ok' : 'is-missing'}">${ok ? 'Installed' : 'Missing'}</span>`;
  const parts = [];

  if (Array.isArray(info.managed) && info.managed.length > 0) {
    parts.push('<div class="dep-section-label">Managed packages (Windows)</div>');
    for (const dep of info.managed) {
      const buttons = !dep.canManage
        ? ''
        : dep.installed
          ? `<button class="dep-btn" type="button" data-dep-id="${dep.id}" data-dep-action="reinstall"${info.busy ? ' disabled' : ''}>Reinstall</button>
             <button class="dep-btn dep-btn-danger" type="button" data-dep-id="${dep.id}" data-dep-action="uninstall"${info.busy ? ' disabled' : ''}>Uninstall</button>`
          : `<button class="dep-btn" type="button" data-dep-id="${dep.id}" data-dep-action="install"${info.busy ? ' disabled' : ''}>Install</button>`;
      parts.push(`
        <div class="dep-row">
          <div class="dep-info">
            <div class="dep-title"><span>${dep.name}</span>${badge(dep.installed)}</div>
            <div class="dep-desc">${dep.description || ''}</div>
          </div>
          <div class="dep-actions">${buttons}</div>
        </div>
      `);
    }
  }

  if (Array.isArray(info.tools) && info.tools.length > 0) {
    parts.push('<div class="dep-section-label">Compiler &amp; tools</div>');
    for (const tool of info.tools) {
      let toolButtons = '';
      if (tool.canManage) {
        toolButtons = `<div class="dep-actions">${
          tool.installed
            ? `<button class="dep-btn" type="button" data-dep-id="${tool.id}" data-dep-action="reinstall"${info.busy ? ' disabled' : ''}>Reinstall</button>
               <button class="dep-btn dep-btn-danger" type="button" data-dep-id="${tool.id}" data-dep-action="uninstall"${info.busy ? ' disabled' : ''}>Uninstall</button>`
            : `<button class="dep-btn" type="button" data-dep-id="${tool.id}" data-dep-action="install"${info.busy ? ' disabled' : ''}>Install</button>`
        }</div>`;
      } else if (!tool.installed && tool.installVia) {
        toolButtons = `<div class="dep-actions"><button class="dep-btn" type="button" data-dep-id="${tool.installVia}" data-dep-action="install"${info.busy ? ' disabled' : ''}>Install MiKTeX</button></div>`;
      }
      parts.push(`
        <div class="dep-row">
          <div class="dep-info">
            <div class="dep-title"><span>${tool.name}</span>${badge(tool.installed)}</div>
            <div class="dep-desc">${tool.description || ''}</div>
          </div>
          ${toolButtons}
        </div>
      `);
    }
  }

  listEl.innerHTML = parts.join('');
  if (copyEl) {
    copyEl.textContent = info.canAutoInstall
      ? 'Check installed LaTeX tools and install, reinstall, or uninstall Windows packages.'
      : 'Check installed LaTeX tools on this machine. Run the command below to install missing packages.';
  }
  if (cmdWrap && cmdEl) {
    const showCmd = !info.canAutoInstall && Boolean(info.installCommand);
    cmdWrap.hidden = !showCmd;
    cmdEl.textContent = showCmd ? info.installCommand : '';
  }
}

function wireDependenciesDialog() {
  if (depsDialogWired) return;
  const dialog = document.querySelector('#deps-dialog');
  if (!dialog) return;
  depsDialogWired = true;

  const closeBtn = document.querySelector('#deps-close');
  const refreshBtn = document.querySelector('#deps-refresh');
  const copyBtn = document.querySelector('#deps-copy-cmd');
  const listEl = document.querySelector('#deps-list');
  const msgEl = document.querySelector('#deps-message');
  const progressEl = document.querySelector('#deps-progress');
  const outputEl = document.querySelector('#deps-output');

  const setMsg = (text, kind = '') => {
    if (!msgEl) return;
    msgEl.hidden = !text;
    msgEl.textContent = text || '';
    msgEl.classList.toggle('is-success', kind === 'success');
  };
  const setOutputText = (text) => {
    if (!outputEl) return;
    outputEl.hidden = !text;
    outputEl.textContent = text || '';
    if (text) outputEl.scrollTop = outputEl.scrollHeight;
  };
  const setBusyUi = (busy) => {
    if (progressEl) progressEl.hidden = !busy;
    if (refreshBtn) refreshBtn.disabled = busy;
    for (const btn of dialog.querySelectorAll('.dep-btn')) btn.disabled = busy;
  };

  const refreshDeps = async () => {
    const data = await request('/api/dependencies');
    lastDepsInfo = data;
    renderDependenciesList(data);
    return data;
  };

  const pollActionStatus = async () => {
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      let status;
      try {
        const res = await fetch('/api/install-tex/status', { cache: 'no-store' });
        status = await res.json();
      } catch {
        setMsg('Lost connection while checking progress.');
        break;
      }
      if (status.step) setMsg(status.step);
      if (status.output) setOutputText(status.output);
      if (!status.running) {
        setBusyUi(false);
        await refreshDeps().catch(() => {});
        await initEngineAvailability({ openIfMissing: false });
        if (status.ok) {
          setMsg(
            status.needsRestart
              ? `${status.step} Close and reopen TeXsmith so PATH updates.`
              : `${status.step} Ready to use!`,
            'success',
          );
        } else {
          setMsg(status.error || 'Operation failed.');
        }
        break;
      }
    }
  };

  closeBtn?.addEventListener('click', () => dialog.close());
  refreshBtn?.addEventListener('click', async () => {
    setMsg('Refreshing dependencies...');
    try {
      await refreshDeps();
      setMsg('');
    } catch (error) {
      setMsg(error.message);
    }
  });
  copyBtn?.addEventListener('click', async () => {
    const cmd = lastDepsInfo?.installCommand || '';
    if (!cmd) return;
    try {
      await navigator.clipboard.writeText(cmd);
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
    } catch {
      setMsg('Select and copy the command above.');
    }
  });

  listEl?.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-dep-action]');
    if (!btn) return;
    const id = btn.dataset.depId;
    const action = btn.dataset.depAction;
    if (!id || !action) return;

    if (action === 'uninstall' || action === 'reinstall') {
      const ok = window.confirm(`${action === 'uninstall' ? 'Uninstall' : 'Reinstall'} ${id}?`);
      if (!ok) return;
    }

    setBusyUi(true);
    setOutputText('');
    setMsg(`Starting ${action} for ${id}...`);
    try {
      const res = await fetch('/api/dependencies/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json();
      if (!res.ok && res.status !== 409) {
        setBusyUi(false);
        setMsg(data.error || `Could not start ${action}.`);
        return;
      }
      if (data.step) setMsg(data.step);
      await pollActionStatus();
    } catch (error) {
      setBusyUi(false);
      setMsg(`Could not start ${action}: ${error.message}`);
    }
  });
}

async function openDependenciesDialog() {
  wireDependenciesDialog();
  const dialog = document.querySelector('#deps-dialog');
  if (!dialog) return;
  const msgEl = document.querySelector('#deps-message');
  if (msgEl) {
    msgEl.hidden = false;
    msgEl.classList.remove('is-success');
    msgEl.textContent = 'Checking dependencies...';
  }
  if (!dialog.open) dialog.showModal();
  try {
    const data = await request('/api/dependencies');
    lastDepsInfo = data;
    renderDependenciesList(data);
    if (msgEl) msgEl.hidden = true;
  } catch (error) {
    if (msgEl) msgEl.textContent = error.message;
  }
}

function initAppMenubar() {
  const menubar = document.querySelector('#app-menubar');
  const helpDialog = document.querySelector('#help-dialog');
  const helpTitle = document.querySelector('#help-dialog-title');
  const helpBody = document.querySelector('#help-dialog-body');
  const helpClose = document.querySelector('#help-close');
  if (!menubar) return;

  const closeMenus = () => {
    for (const pop of menubar.querySelectorAll('.menubar-popover')) pop.hidden = true;
    for (const btn of menubar.querySelectorAll('.menubar-btn')) btn.setAttribute('aria-expanded', 'false');
  };

  const openHelp = (title, html, { footerLeft = null } = {}) => {
    if (!helpDialog || !helpTitle || !helpBody) return;
    helpTitle.textContent = title;
    helpBody.innerHTML = html;
    const actions = helpDialog.querySelector('.dialog-actions');
    if (actions) {
      for (const old of actions.querySelectorAll('.help-footer-left')) old.remove();
      if (footerLeft) {
        footerLeft.classList.add('help-footer-left');
        actions.prepend(footerLeft);
      }
      actions.classList.toggle('has-left', Boolean(footerLeft));
    }
    helpDialog.showModal();
    helpClose?.focus();
  };

  const openRailPanel = (panel) => {
    const btn = document.querySelector(`.rail-btn[data-panel="${panel}"]`);
    if (!btn) return;
    const workspaceEl = document.querySelector('.workspace');
    if (workspaceEl?.dataset.sidebarCollapsed === 'true' || !btn.classList.contains('is-active')) {
      btn.click();
    }
  };

  const setThemePref = (pref) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      // Ignore quota errors.
    }
    const resolved = resolveTheme(pref);
    document.documentElement.dataset.theme = resolved;
    editorApi?.setTheme?.(resolved);
    const select = document.querySelector('#settings-theme');
    if (select) select.value = pref;
    const button = document.querySelector('#theme-toggle');
    if (button) {
      button.innerHTML = THEME_ICONS[pref];
      button.title = `Theme: ${THEME_LABELS[pref]} (click to switch)`;
      button.setAttribute('aria-label', `Theme: ${THEME_LABELS[pref]}`);
    }
  };

  const actions = {
    'new-project': () => newProjectButton?.click(),
    'upload-project': () => uploadProjectButton?.click(),
    'import-zip': () => {
      const zipInput = document.querySelector('#zip-upload');
      if (zipInput && !saving && !compiling) {
        zipInput.value = '';
        zipInput.click();
      }
    },
    'new-file': () => currentProject && openInputDialog({ mode: 'file', project: currentProject }),
    'upload-file': () => currentProject && chooseUploadFile(currentProject),
    save: () => saveFileOnly(),
    snapshot: () => {
      openRailPanel('history');
      document.querySelector('#save-snapshot-button')?.click();
    },
    compile: () => compileProject(),
    'clean-compile': async () => {
      await cleanProject();
      await compileProject();
    },
    'save-pdf': () => savePdf(),
    'force-restart': () => forceRestartServer(),
    undo: () => editorApi?.undo?.(),
    redo: () => editorApi?.redo?.(),
    find: () => editorApi?.openSearch?.(),
    comment: () => editorApi?.focus?.(),
    'search-files': () => {
      openRailPanel('search');
      setTimeout(() => document.querySelector('#project-search-input')?.focus(), 30);
    },
    'insert-section': () => editorApi?.wrapSelection('\\section{', '}', 'Title'),
    'insert-subsection': () => editorApi?.wrapSelection('\\subsection{', '}', 'Title'),
    'insert-subsubsection': () => editorApi?.wrapSelection('\\subsubsection{', '}', 'Title'),
    'insert-paragraph': () => editorApi?.wrapSelection('\\paragraph{', '}', 'Title'),
    'insert-equation': () => editorApi?.insertSnippet('\\begin{equation}\n  \n\\end{equation}\n', 19),
    'insert-figure': () => editorApi?.insertSnippet('\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\linewidth]{image.png}\n  \\caption{Caption}\n  \\label{fig:label}\n\\end{figure}\n', 74),
    'insert-table': () => editorApi?.insertSnippet('\\begin{table}[htbp]\n  \\centering\n  \\caption{Caption}\n  \\label{tab:label}\n  \\begin{tabular}{ll}\n    A & B \\\\\n    C & D \\\\\n  \\end{tabular}\n\\end{table}\n', 44),
    'insert-itemize': () => editorApi?.insertSnippet('\\begin{itemize}\n  \\item \n\\end{itemize}\n', 24),
    'insert-link': () => editorApi?.wrapSelection('\\href{https://example.com}{', '}', 'link text'),
    'insert-cite': () => editorApi?.wrapSelection('\\cite{', '}', 'key'),
    'insert-ref': () => editorApi?.wrapSelection('\\ref{', '}', 'label'),
    'layout-split': () => document.querySelector('.layout-btn[data-layout="split"]')?.click(),
    'layout-editor': () => document.querySelector('.layout-btn[data-layout="editor"]')?.click(),
    'layout-pdf': () => document.querySelector('.layout-btn[data-layout="pdf"]')?.click(),
    'toggle-sidebar': () => {
      const active = document.querySelector('.rail-btn.is-active') || document.querySelector('.rail-btn[data-panel="files"]');
      active?.click();
    },
    'toggle-output': () => toggleOutputTab('output'),
    'toggle-issues': () => toggleOutputTab('issues'),
    'fit-width': () => applyFitMode('width'),
    'fit-page': () => applyFitMode('page'),
    'theme-light': () => setThemePref('light'),
    'theme-dark': () => setThemePref('dark'),
    'theme-system': () => setThemePref('system'),
    'format-bold': () => editorApi?.wrapSelection('\\textbf{', '}', 'text'),
    'format-italic': () => editorApi?.wrapSelection('\\textit{', '}', 'text'),
    'format-math': () => editorApi?.wrapSelection('$', '$', 'x'),
    'open-settings': () => openRailPanel('settings'),
    'help-shortcuts': () => openHelp('Keyboard shortcuts', `
      <div class="shortcut-grid">
        <kbd>Ctrl + S</kbd><span>Save current file (auto-saves after 700ms idle)</span>
        <kbd>Ctrl + Enter</kbd><span>Recompile project</span>
        <kbd>Ctrl + F</kbd><span>Find &amp; replace in editor</span>
        <kbd>Ctrl + /</kbd><span>Toggle % line comment</span>
        <kbd>Ctrl + Z / Y</kbd><span>Undo / Redo</span>
        <kbd>Ctrl + Scroll</kbd><span>Zoom PDF preview</span>
        <kbd>Double-click PDF</kbd><span>Inverse SyncTeX jump to source line</span>
      </div>
    `),
    'help-deps': () => openDependenciesDialog(),
    'help-report': () => openHelp('Report a bug / Contribute', `
      <div class="faq-list">
        <div class="faq-item">
          <strong style="display:block;margin-bottom:6px;font-size:13px">Report a bug</strong>
          <ol style="margin:0;padding-left:18px;font-size:12px;line-height:1.6;color:var(--muted)">
            <li>Use <strong>Copy issues</strong> or <strong>Copy output</strong> in the Output drawer (or check <code>%TEMP%\\texsmith-startup.log</code> on Windows if the app won't open).</li>
            <li>Open a new issue at <a href="https://github.com/mrfox2003/texsmith/issues/new" target="_blank" rel="noopener noreferrer">github.com/mrfox2003/texsmith/issues/new</a>.</li>
            <li>Include your <strong>OS</strong>, <strong>TeXsmith version</strong> (${cachedAppVersion ? `v${cachedAppVersion}` : 'from About'}), <strong>compiler engine</strong>, steps to reproduce, and the copied log.</li>
          </ol>
        </div>
        <div class="faq-item">
          <strong style="display:block;margin-bottom:6px;font-size:13px">Contribute &amp; collaborate</strong>
          <ol style="margin:0;padding-left:18px;font-size:12px;line-height:1.6;color:var(--muted)">
            <li>Fork the repository at <a href="https://github.com/mrfox2003/texsmith" target="_blank" rel="noopener noreferrer">github.com/mrfox2003/texsmith</a>.</li>
            <li>Create a branch, make your changes, and run <code>npm test</code>.</li>
            <li>Open a Pull Request — bug fixes, UI improvements, docs, and feature ideas are all welcome!</li>
          </ol>
        </div>
      </div>
    `),
    'help-faq': () => openHelp('Troubleshooting & FAQ', `
      <div class="faq-list">
        <details class="faq-item" open>
          <summary>Unicode character error (e.g. U+2090 subscript)</summary>
          <p><code>pdfLaTeX</code> cannot render pasted Unicode subscripts or special symbols directly. Replace them with LaTeX math (for example <code>Tₘₐₓ</code> → <code>$T_{\\mathrm{max}}$</code>), or switch the engine in <strong>Recompile ▾</strong> to <strong>XeLaTeX</strong> / <strong>LuaLaTeX</strong>.</p>
        </details>
        <details class="faq-item">
          <summary>No LaTeX engine found (pdflatex / xelatex)</summary>
          <p>Install MiKTeX on Windows (via the first-run setup dialog) or TeX Live on Linux, then <strong>close and reopen TeXsmith</strong> so it picks up the updated <code>PATH</code>.</p>
        </details>
        <details class="faq-item">
          <summary>Missing .sty / .cls file (fontawesome5, IEEEtran, algorithmic)</summary>
          <p>On Windows, MiKTeX installs missing packages and fonts automatically when on-the-fly install is enabled. On Linux, run the full <code>apt</code> setup command shown in <strong>Help → Compiler &amp; engines</strong>.</p>
        </details>
        <details class="faq-item">
          <summary>"So far, you have not checked for MiKTeX updates"</summary>
          <p>This is a harmless default MiKTeX notice, not a compile error. Open <strong>MiKTeX Console → Updates → Check for updates</strong> once to clear it.</p>
        </details>
        <details class="faq-item">
          <summary>Overfull \\hbox or "'h' float specifier changed to 'ht'"</summary>
          <p>These are normal LaTeX layout warnings — your PDF still builds. Adjust spacing, line breaks, or figure sizes if you want to clean them up.</p>
        </details>
        <details class="faq-item">
          <summary>Desktop app fails to open on Windows</summary>
          <p>Check <code>%TEMP%\\texsmith-startup.log</code> for the exact startup error message.</p>
        </details>
      </div>
    `),
    'help-engines': async () => {
      try {
        const data = await request('/api/engines');
        lastEngineInfo = data;
        const e = data.engines || {};
        const badge = (ok) => (ok ? '✓ Installed' : '✗ Missing');
        const label = data.canAutoInstall ? 'Windows setup (PowerShell):' : 'One-shot Ubuntu/Debian setup:';
        const cmd = data.installCommand || 'sudo apt install -y texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-pictures texlive-science texlive-publishers texlive-bibtex-extra texlive-lang-english texlive-xetex texlive-luatex';
        openHelp('Compiler & engines', `
          <div class="shortcut-grid">
            <strong>pdfLaTeX</strong><span>${badge(e.pdflatex)}</span>
            <strong>XeLaTeX</strong><span>${badge(e.xelatex)}</span>
            <strong>LuaLaTeX</strong><span>${badge(e.lualatex)}</span>
          </div>
          <p class="muted" style="margin-top:14px">${label}</p>
          ${data.includesNote ? `<p class="muted" style="margin:4px 0 8px">${data.includesNote}</p>` : ''}
          <code class="help-code">${cmd}</code>
        `);
      } catch (error) {
        openHelp('Compiler & engines', `<p>${error.message}</p>`);
      }
    },
    'help-about': async () => {
      let appVersion = '0.1.0';
      try {
        const vData = await request('/api/version');
        if (typeof vData?.version === 'string' && vData.version.trim()) {
          appVersion = vData.version.trim();
        }
      } catch {
        // Keep fallback version if endpoint is unavailable.
      }
      const checkBtn = document.createElement('button');
      checkBtn.id = 'about-check-updates';
      checkBtn.className = 'button button-secondary';
      checkBtn.type = 'button';
      checkBtn.textContent = 'Check for updates';

      openHelp('About TeXsmith', `
        <div class="about-hero">
          <img class="about-logo" src="/logo.png" alt="TeXsmith" width="44" height="44" />
          <div>
            <div class="about-name">TeXsmith <span class="about-version">v${appVersion}</span></div>
            <div class="about-tagline">Local-first LaTeX authoring studio</div>
          </div>
        </div>
        <p class="about-desc">
          Write, organize, and compile LaTeX documents privately on your own machine — with real-time PDF preview, SyncTeX navigation, diagnostics, and local version history.
        </p>
        <div class="shortcut-grid" style="margin-top:12px">
          <strong>Developer</strong><span>Niranjan BR</span>
          <strong>GitHub</strong><a href="https://github.com/mrfox2003" target="_blank" rel="noopener noreferrer">@mrfox2003</a>
          <strong>Repository</strong><a href="https://github.com/mrfox2003/texsmith" target="_blank" rel="noopener noreferrer">github.com/mrfox2003/texsmith</a>
        </div>
        <p id="about-update-status" class="about-update-status" hidden></p>
      `, { footerLeft: checkBtn });

      const statusEl = document.querySelector('#about-update-status');
      const setStatusLink = (prefix, label, href) => {
        if (!statusEl) return;
        statusEl.textContent = '';
        statusEl.append(document.createTextNode(prefix));
        if (href && /^https:\/\/github\.com\//.test(href)) {
          const link = document.createElement('a');
          link.href = href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = label;
          statusEl.append(link);
        }
      };

      checkBtn.addEventListener('click', async () => {
        checkBtn.disabled = true;
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.textContent = 'Checking…';
        }

        // Prefer native signed OTA updater when running inside Tauri desktop.
        const tauriCore = window.__TAURI__?.core;
        const tauriProcess = window.__TAURI__?.process;
        if (tauriCore && typeof tauriCore.invoke === 'function') {
          try {
            const update = await tauriCore.invoke('plugin:updater|check');
            if (update && update.version && update.rid != null && compareSemver(update.version, appVersion) > 0) {
              statusEl.textContent = '';
              statusEl.append(document.createTextNode(`Update available: v${update.version} — `));
              const installBtn = document.createElement('button');
              installBtn.type = 'button';
              installBtn.className = 'dep-btn';
              installBtn.textContent = 'Download & install';
              installBtn.addEventListener('click', async () => {
                if (dirty) {
                  const proceed = window.confirm('You have unsaved changes. Updating will restart TeXsmith — continue without saving?');
                  if (!proceed) return;
                }
                installBtn.disabled = true;
                checkBtn.disabled = true;
                statusEl.textContent = `Downloading v${update.version}…`;
                try {
                  const onEvent = typeof tauriCore.Channel === 'function'
                    ? new tauriCore.Channel()
                    : undefined;
                  if (onEvent) {
                    onEvent.onmessage = (evt) => {
                      if (evt?.event === 'Started') {
                        statusEl.textContent = `Downloading v${update.version}…`;
                      } else if (evt?.event === 'Finished') {
                        statusEl.textContent = 'Installing update…';
                      }
                    };
                  }
                  await tauriCore.invoke('plugin:updater|download_and_install', {
                    rid: update.rid,
                    ...(onEvent ? { onEvent } : {}),
                  });
                  statusEl.textContent = 'Update installed! Restarting TeXsmith…';
                  if (tauriProcess && typeof tauriProcess.relaunch === 'function') {
                    await tauriProcess.relaunch();
                  } else {
                    await tauriCore.invoke('plugin:process|restart');
                  }
                } catch (err) {
                  statusEl.textContent = `Update failed: ${err?.message || err}`;
                  installBtn.disabled = false;
                  checkBtn.disabled = false;
                }
              });
              statusEl.append(installBtn);
              checkBtn.disabled = false;
              return;
            }
            if (update === null) {
              if (statusEl) statusEl.textContent = `You're up to date (v${appVersion}).`;
              checkBtn.disabled = false;
              return;
            }
          } catch {
            // Fall through to GitHub Releases check (e.g. Linux .deb or older build).
          }
        }

        try {
          const res = await fetch('https://api.github.com/repos/mrfox2003/texsmith/releases/latest', {
            cache: 'no-store',
          });
          if (res.status === 404) {
            setStatusLink('No releases published yet. ', 'View releases', 'https://github.com/mrfox2003/texsmith/releases');
            return;
          }
          if (!res.ok) {
            if (statusEl) statusEl.textContent = `Could not check (HTTP ${res.status}).`;
            return;
          }
          const data = await res.json();
          if (data.draft || data.prerelease) {
            if (statusEl) statusEl.textContent = `You're up to date (v${appVersion}).`;
            return;
          }
          const latest = String(data.tag_name || '').replace(/^v/i, '');
          const cmp = latest ? compareSemver(latest, appVersion) : 0;
          if (cmp > 0) {
            const url = String(data.html_url || 'https://github.com/mrfox2003/texsmith/releases');
            setStatusLink(`Update available: v${latest} — `, 'Download', url);
          } else if (cmp < 0) {
            if (statusEl) statusEl.textContent = `You're on a newer version (v${appVersion}; latest release is v${latest}).`;
          } else {
            if (statusEl) statusEl.textContent = `You're up to date (v${appVersion}).`;
          }
        } catch {
          if (statusEl) statusEl.textContent = 'Offline — could not reach GitHub.';
        } finally {
          checkBtn.disabled = false;
        }
      });
    },
  };

  menubar.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-app-menu]');
    if (btn) {
      const pop = document.getElementById(btn.dataset.appMenu);
      const willOpen = pop?.hidden;
      closeMenus();
      if (pop && willOpen) {
        pop.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
      }
      return;
    }

    const item = event.target.closest('[data-app-action]');
    if (!item) return;
    closeMenus();
    actions[item.dataset.appAction]?.();
  });

  helpClose?.addEventListener('click', () => {
    if (helpDialog?.open) helpDialog.close();
  });

  document.addEventListener('click', (event) => {
    if (!menubar.contains(event.target)) closeMenus();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenus();
  });
}

function forceRestartServer() {
  if (compiling) {
    setStatus('Compile running', 'error');
    setOutput('Wait for the current compile to finish before restarting.');
    return;
  }
  openUnsavedDialog({ restart: true });
}

async function performRestart({ saveFirst = false } = {}) {
  clearAutoTimers();
  setBusy(true);
  setStatus('Restarting...', 'busy');
  try {
    if (saveFirst && dirty && currentProject && currentFile) {
      await saveCurrentSource();
      setDirty(false);
    }
    await request('/api/restart', { method: 'POST' });
  } catch (error) {
    setBusy(false);
    setStatus('Restart failed', 'error');
    setOutput(error.message);
    return;
  }

  // Wait for the fresh server instance to come back up, then hard-reload.
  const started = Date.now();
  await new Promise((resolve) => setTimeout(resolve, 350));
  while (Date.now() - started < 10_000) {
    try {
      const response = await fetch(`/api/engines?t=${Date.now()}`, { cache: 'no-store' });
      if (response.ok) {
        window.location.replace(`/?r=${Date.now()}`);
        return;
      }
    } catch {
      // Server still restarting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  setBusy(false);
  setStatus('Restart timeout', 'error');
  setOutput('Server did not respond in time. Run npm run ui manually.');
}

function initForceRestartButtons() {
  document.querySelector('#force-restart-button')?.addEventListener('click', forceRestartServer);
  document.querySelector('#settings-restart-button')?.addEventListener('click', forceRestartServer);
}

function initZipImport() {
  const zipInput = document.querySelector('#zip-upload');
  if (!zipInput) return;
  zipInput.addEventListener('change', async () => {
    const file = zipInput.files?.[0];
    zipInput.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setStatus('Import failed', 'error');
      setOutput('Please choose a .zip archive.');
      return;
    }
    const baseName = file.name.replace(/\.zip$/i, '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'imported-project';
    setBusy(true);
    setStatus(`Importing ${baseName}...`, 'busy');
    setOutput(`Extracting "${file.name}" into project "${baseName}"...`);
    try {
      const data = await request(`/api/import-zip?project=${encodeURIComponent(baseName)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/zip' },
        body: file,
      });
      await loadProjects();
      expandedProjects.add(baseName);
      renderTree();
      const entry = data.project?.files?.includes('main.tex')
        ? 'main.tex'
        : data.project?.files?.find((f) => f.endsWith('.tex')) || 'main.tex';
      await requestSwitch({ project: baseName, file: entry });
      setOutput(`Imported ${data.uploaded} file${data.uploaded === 1 ? '' : 's'}, skipped ${data.skipped}.`);
      setStatus('ZIP imported', 'success');
    } catch (error) {
      setStatus('Import failed', 'error');
      setOutput(error.message);
    } finally {
      setBusy(false);
    }
  });
}

initZipImport();
initForceRestartButtons();
initAppMenubar();
initThemeToggle();
let cachedAppVersion = '';

function updateWindowTitle() {
  const el = document.querySelector('#window-title');
  if (!el) return;
  const brand = cachedAppVersion ? `TeXsmith v${cachedAppVersion}` : 'TeXsmith';
  if (currentProject && currentFile) {
    el.textContent = `${brand} · ${currentProject} — ${currentFile}`;
  } else if (currentProject) {
    el.textContent = `${brand} · ${currentProject}`;
  } else {
    el.textContent = brand;
  }
}

async function initAppVersion() {
  try {
    const vData = await request('/api/version');
    if (typeof vData?.version === 'string' && vData.version.trim()) {
      cachedAppVersion = vData.version.trim();
      updateWindowTitle();
    }
  } catch {
    // Keep default title if /api/version is unavailable.
  }
}

function initWindowControls() {
  const controls = document.querySelector('#window-controls');
  const winApi = window.__TAURI__?.window;
  if (!controls || !winApi || typeof winApi.getCurrentWindow !== 'function') return;

  const appWindow = winApi.getCurrentWindow();
  controls.hidden = false;

  const minBtn = document.querySelector('#win-minimize');
  const maxBtn = document.querySelector('#win-maximize');
  const closeBtn = document.querySelector('#win-close');

  const syncMaxIcon = async () => {
    try {
      const maximized = await appWindow.isMaximized();
      if (!maxBtn) return;
      maxBtn.title = maximized ? 'Restore' : 'Maximize';
      maxBtn.setAttribute('aria-label', maxBtn.title);
      maxBtn.innerHTML = maximized
        ? '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.05" aria-hidden="true"><rect x="1.5" y="3.5" width="7" height="7" rx="0.6" /><path d="M3.5 3.5V1.8a.3.3 0 0 1 .3-.3h6.4a.3.3 0 0 1 .3.3v6.4a.3.3 0 0 1-.3.3H8.5" /></svg>'
        : '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.1" aria-hidden="true"><rect x="1.5" y="1.5" width="9" height="9" rx="0.8" /></svg>';
    } catch {
      // Ignore if permission check fails.
    }
  };

  minBtn?.addEventListener('click', () => appWindow.minimize().catch(() => {}));
  maxBtn?.addEventListener('click', async () => {
    try {
      await appWindow.toggleMaximize();
      await syncMaxIcon();
    } catch {
      // Ignore.
    }
  });
  closeBtn?.addEventListener('click', () => appWindow.close().catch(() => {}));

  const topbar = document.querySelector('.topbar');
  topbar?.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    if (event.target.closest('button, a, input, select, .menubar-popover, .layout-switcher')) return;
    appWindow.startDragging().catch(() => {});
  });
  topbar?.addEventListener('dblclick', async (event) => {
    if (event.target.closest('button, a, input, select, .menubar-popover, .layout-switcher')) return;
    try {
      await appWindow.toggleMaximize();
      await syncMaxIcon();
    } catch {
      // Ignore.
    }
  });

  window.addEventListener('resize', () => {
    syncMaxIcon();
  });
  syncMaxIcon();
}

function formatDiagnosticsForCopy(items) {
  if (!Array.isArray(items) || items.length === 0) return 'No issues or warnings.';
  return items.map((item) => {
    const level = (item.severity || 'warning').toUpperCase();
    const loc = item.file
      ? (item.line ? `${item.file}:${item.line}` : item.file)
      : (item.line ? `line ${item.line}` : '');
    const header = loc ? `${level} ${loc}` : level;
    const hint = item.hint ? `\n  Hint: ${item.hint}` : '';
    return `${header}\n  ${item.message || ''}${hint}`;
  }).join('\n\n');
}

function initOutputCopyButtons() {
  const copyIssuesBtn = document.querySelector('#copy-issues-button');
  const copyOutputBtn = document.querySelector('#copy-output-button');

  const copyWithFeedback = async (btn, text, defaultLabel) => {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied!';
    } catch {
      btn.textContent = 'Copy failed';
    }
    setTimeout(() => { btn.textContent = defaultLabel; }, 1400);
  };

  copyIssuesBtn?.addEventListener('click', () => {
    copyWithFeedback(copyIssuesBtn, formatDiagnosticsForCopy(currentDiagnostics), 'Copy issues');
  });

  copyOutputBtn?.addEventListener('click', () => {
    copyWithFeedback(copyOutputBtn, outputEl?.textContent || '', 'Copy output');
  });
}

function initExternalLinks() {
  if (!window.__TAURI__) return;
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    if (!/^https?:\/\//i.test(href)) return;
    event.preventDefault();
    fetch('/api/open-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: href }),
    }).catch(() => {});
  });
}

function parseSemver(raw) {
  const clean = String(raw || '').trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(clean);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ai = pa.prerelease[i];
    const bi = pb.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    const an = /^\d+$/.test(ai);
    const bn = /^\d+$/.test(bi);
    if (an && bn && ai !== bi) return Number(ai) > Number(bn) ? 1 : -1;
    if (an !== bn) return an ? -1 : 1;
    if (ai !== bi) return ai > bi ? 1 : -1;
  }
  return 0;
}

function showStartupUpdateDialog({ version, currentVersion, nativeUpdate = null, downloadUrl = '' }) {
  // Never interrupt an open modal (e.g. first-run setup or Dependencies) or an active compile.
  if (compiling || saving || document.querySelector('dialog[open]')) return;
  const dialog = document.querySelector('#update-dialog');
  const titleEl = document.querySelector('#update-title');
  const copyEl = document.querySelector('#update-copy');
  const progressEl = document.querySelector('#update-progress');
  const statusEl = document.querySelector('#update-status');
  const laterBtn = document.querySelector('#update-later');
  const nowBtn = document.querySelector('#update-now');
  if (!dialog || !titleEl || !copyEl || !laterBtn || !nowBtn) return;

  titleEl.textContent = `Update available: v${version}`;
  copyEl.textContent = `A newer version of TeXsmith is ready (you're on v${currentVersion}). Your saved projects will not be affected.`;
  if (progressEl) progressEl.hidden = true;
  if (statusEl) {
    statusEl.hidden = true;
    statusEl.textContent = '';
    statusEl.classList.remove('is-success');
  }

  laterBtn.onclick = () => dialog.close();
  nowBtn.onclick = async () => {
    if (nativeUpdate && window.__TAURI__?.core?.invoke) {
      if (dirty) {
        const proceed = window.confirm('You have unsaved changes. Updating will restart TeXsmith — continue without saving?');
        if (!proceed) return;
      }
      const tauriCore = window.__TAURI__.core;
      const tauriProcess = window.__TAURI__.process;
      nowBtn.disabled = true;
      laterBtn.disabled = true;
      if (progressEl) progressEl.hidden = false;
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = `Downloading v${version}…`;
      }
      try {
        const onEvent = typeof tauriCore.Channel === 'function' ? new tauriCore.Channel() : undefined;
        if (onEvent) {
          onEvent.onmessage = (evt) => {
            if (evt?.event === 'Started' && statusEl) {
              statusEl.textContent = `Downloading v${version}…`;
            } else if (evt?.event === 'Finished' && statusEl) {
              statusEl.textContent = 'Installing update…';
            }
          };
        }
        await tauriCore.invoke('plugin:updater|download_and_install', {
          rid: nativeUpdate.rid,
          ...(onEvent ? { onEvent } : {}),
        });
        if (statusEl) {
          statusEl.textContent = 'Update installed! Restarting TeXsmith…';
          statusEl.classList.add('is-success');
        }
        if (tauriProcess && typeof tauriProcess.relaunch === 'function') {
          await tauriProcess.relaunch();
        } else {
          await tauriCore.invoke('plugin:process|restart');
        }
      } catch (err) {
        if (progressEl) progressEl.hidden = true;
        if (statusEl) statusEl.textContent = `Update failed: ${err?.message || err}`;
        nowBtn.disabled = false;
        laterBtn.disabled = false;
      }
      return;
    }

    if (downloadUrl && /^https:\/\/github\.com\//.test(downloadUrl)) {
      fetch('/api/open-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: downloadUrl }),
      }).catch(() => {});
    }
    dialog.close();
  };

  if (!dialog.open) {
    dialog.showModal();
    nowBtn.focus();
  }
}

async function checkForUpdatesOnStartup() {
  if (!window.__TAURI__) return;
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const currentVersion = cachedAppVersion || '1.0.0';

  const tauriCore = window.__TAURI__?.core;
  if (tauriCore && typeof tauriCore.invoke === 'function') {
    try {
      const update = await tauriCore.invoke('plugin:updater|check');
      if (update && update.version && update.rid != null) {
        showStartupUpdateDialog({
          version: update.version,
          currentVersion,
          nativeUpdate: update,
        });
        return;
      }
      if (update === null) return;
    } catch {
      // Quietly fall back to GitHub Releases check.
    }
  }

  try {
    const res = await fetch('https://api.github.com/repos/mrfox2003/texsmith/releases/latest', {
      cache: 'no-store',
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data.draft || data.prerelease) return;
    const latest = String(data.tag_name || '').replace(/^v/i, '');
    if (latest && compareSemver(latest, currentVersion) > 0) {
      showStartupUpdateDialog({
        version: latest,
        currentVersion,
        downloadUrl: String(data.html_url || 'https://github.com/mrfox2003/texsmith/releases'),
      });
    }
  } catch {
    // Offline — stay completely silent.
  }
}

initExternalLinks();
initOutputCopyButtons();
initWindowControls();
initAppVersion().then(() => checkForUpdatesOnStartup());
initEngineAvailability();
initDocumentFontSetting();
initHistoryPanel();
initSearchAndOutline();
initIconRail();
initSynctexControls();
initLayoutSwitcher();
initCompileMenu();
initResizers();
initPdfResizeObserver();
initEditorToolbar();
init();
