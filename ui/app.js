const editor = document.querySelector('#editor');
const statusEl = document.querySelector('#status');
const dirtyIndicator = document.querySelector('#dirty-indicator');
const saveButton = document.querySelector('#save-button');
const downloadPdfButton = document.querySelector('#download-pdf-button');
const compileButton = document.querySelector('#compile-button');
const outputEl = document.querySelector('#output');
const buildMeta = document.querySelector('#build-meta');
const previewEmpty = document.querySelector('#preview-empty');
const pdfPages = document.querySelector('#pdf-pages');
const pageIndicator = document.querySelector('#page-indicator');
const zoomIndicator = document.querySelector('#zoom-indicator');
const prevPageButton = document.querySelector('#prev-page');
const nextPageButton = document.querySelector('#next-page');
const zoomOutButton = document.querySelector('#zoom-out');
const zoomInButton = document.querySelector('#zoom-in');
const projectLabel = document.querySelector('#project-label');

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.1;

let dirty = false;
let saving = false;
let compiling = false;
let pdfjsPromise = null;
let pdfLoadingTask = null;
let pdfDocument = null;
let currentPage = 1;
let zoom = 1;
let renderToken = 0;

function setStatus(text, tone = '') {
  statusEl.textContent = text;
  if (tone) {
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

function setBusy(isBusy) {
  saveButton.disabled = isBusy;
  downloadPdfButton.disabled = isBusy;
  compileButton.disabled = isBusy;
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
  prevPageButton.disabled = !enabled || currentPage <= 1;
  nextPageButton.disabled = !enabled || currentPage >= totalPages;
  zoomOutButton.disabled = !enabled || zoom <= MIN_ZOOM;
  zoomInButton.disabled = !enabled || zoom >= MAX_ZOOM;
}

function updatePdfControls() {
  const totalPages = pdfDocument?.numPages ?? 1;
  pageIndicator.textContent = `${currentPage} / ${totalPages}`;
  zoomIndicator.textContent = `${Math.round(zoom * 100)}%`;
  setPdfControlsEnabled(Boolean(pdfDocument));
}

function showPdf(hasPdf) {
  previewEmpty.hidden = hasPdf;
  pdfPages.hidden = !hasPdf;

  if (!hasPdf) {
    renderToken += 1;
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

function fitScaleForPage(page) {
  const viewport = page.getViewport({ scale: 1 });
  const availableWidth = Math.max(200, pdfPages.clientWidth - 24);
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, availableWidth / viewport.width));
}

function scrollToPage(pageNumber, behavior = 'smooth') {
  const target = pdfPages.querySelector(`canvas[data-page="${pageNumber}"]`);
  if (!target) return;
  pdfPages.scrollTo({
    top: Math.max(0, target.offsetTop - 16),
    behavior,
  });
}

function updateCurrentPageFromScroll() {
  if (!pdfDocument) return;
  const canvases = pdfPages.querySelectorAll('canvas[data-page]');
  if (!canvases.length) return;

  const containerTop = pdfPages.getBoundingClientRect().top;
  let page = 1;

  for (const canvas of canvases) {
    const rect = canvas.getBoundingClientRect();
    if (rect.top - containerTop <= 80) {
      page = Number(canvas.dataset.page);
    } else {
      break;
    }
  }

  if (page !== currentPage) {
    currentPage = page;
    updatePdfControls();
  }
}

async function renderPdf() {
  if (!pdfDocument) return;
  const token = ++renderToken;
  const pageToRestore = Math.min(currentPage, pdfDocument.numPages);
  const outputScale = Math.min(window.devicePixelRatio || 1, 2);
  pdfPages.replaceChildren();

  for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
    if (token !== renderToken) return;
    const page = await pdfDocument.getPage(pageNumber);
    if (token !== renderToken) return;

    const viewport = page.getViewport({ scale: zoom });
    const width = Math.max(1, Math.floor(viewport.width));
    const height = Math.max(1, Math.floor(viewport.height));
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
    pdfPages.appendChild(canvas);
  }

  if (token !== renderToken) return;
  currentPage = pageToRestore;
  updatePdfControls();
  scrollToPage(currentPage, 'auto');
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

    const loadingTask = pdfjsLib.getDocument({ url: `/api/pdf?t=${Date.now()}` });
    pdfLoadingTask = loadingTask;
    const nextDocument = await loadingTask.promise;
    pdfDocument = nextDocument;
    previousLoadingTask?.destroy().catch(() => {});

    const firstPage = await nextDocument.getPage(1);
    zoom = fitWidth || !hadDocument ? fitScaleForPage(firstPage) : previousZoom;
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

async function loadProject() {
  try {
    const data = await request('/api/project');
    editor.value = data.source;
    projectLabel.textContent = data.project;
    setDirty(false);
    setStatus('Ready');
    editor.focus();

    if (data.hasPdf) {
      const rendered = await loadPdf({ fitWidth: true });
      if (!rendered) setStatus('Preview failed', 'error');
    } else {
      showPdf(false);
    }
  } catch (error) {
    setStatus('Load failed', 'error');
    setOutput(error.message);
  }
}

async function savePdfFile() {
  if (typeof window.showSaveFilePicker === 'function') {
    let handle = null;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: 'main.pdf',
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
      const response = await fetch(`/api/pdf?t=${Date.now()}`);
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
  link.href = `/api/pdf?download=1&t=${Date.now()}`;
  link.download = 'main.pdf';
  document.body.appendChild(link);
  link.click();
  link.remove();
  return 'downloaded';
}

async function savePdf() {
  if (saving || compiling) return;
  saving = true;
  setBusy(true);
  setStatus('Compiling...', 'busy');
  setOutput('Compiling main.tex...');
  buildMeta.textContent = '';

  try {
    const data = await request('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: editor.value }),
    });
    setDirty(false);
    setOutput(data.output || (data.ok ? 'Compiled successfully.' : 'Compilation failed.'));
    if (data.durationMs != null) {
      buildMeta.textContent = `${(data.durationMs / 1000).toFixed(2)}s`;
    }

    if (!data.ok) {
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
    saving = false;
    setBusy(false);
  }
}

async function compileProject() {
  if (saving || compiling) return;
  compiling = true;
  setBusy(true);
  setStatus('Compiling...', 'busy');
  setOutput('Compiling main.tex...');
  buildMeta.textContent = '';

  try {
    const data = await request('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: editor.value }),
    });
    setDirty(false);
    setOutput(data.output || (data.ok ? 'Compiled successfully.' : 'Compilation failed.'));
    if (data.durationMs != null) {
      buildMeta.textContent = `${(data.durationMs / 1000).toFixed(2)}s`;
    }
    if (data.ok) {
      const rendered = await loadPdf({ fitWidth: !pdfDocument });
      setStatus(rendered ? 'Compiled' : 'PDF load failed', rendered ? 'success' : 'error');
    } else {
      setStatus('Compile failed', 'error');
    }
  } catch (error) {
    setStatus('Compile failed', 'error');
    setOutput(error.message);
  } finally {
    compiling = false;
    setBusy(false);
  }
}

editor.addEventListener('input', () => {
  setDirty(true);
  setStatus('Unsaved changes');
});

editor.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab' || event.shiftKey) return;
  event.preventDefault();
  editor.setRangeText('  ', editor.selectionStart, editor.selectionEnd, 'end');
  editor.dispatchEvent(new Event('input', { bubbles: true }));
});

saveButton.addEventListener('click', savePdf);
downloadPdfButton.addEventListener('click', savePdf);
compileButton.addEventListener('click', compileProject);
prevPageButton.addEventListener('click', () => goToPage(currentPage - 1));
nextPageButton.addEventListener('click', () => goToPage(currentPage + 1));
zoomOutButton.addEventListener('click', () => zoomBy(-ZOOM_STEP));
zoomInButton.addEventListener('click', () => zoomBy(ZOOM_STEP));
pdfPages.addEventListener('scroll', updateCurrentPageFromScroll);

document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey && !event.metaKey) return;

  if (event.key.toLowerCase() === 's') {
    event.preventDefault();
    savePdf();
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

updatePdfControls();
loadProject();
