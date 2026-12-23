const editor = document.querySelector('#editor');
const statusEl = document.querySelector('#status');
const dirtyIndicator = document.querySelector('#dirty-indicator');
const saveButton = document.querySelector('#save-button');
const compileButton = document.querySelector('#compile-button');
const outputEl = document.querySelector('#output');
const buildMeta = document.querySelector('#build-meta');
const previewEmpty = document.querySelector('#preview-empty');
const pdfFrame = document.querySelector('#pdf-frame');
const openPdf = document.querySelector('#open-pdf');
const projectLabel = document.querySelector('#project-label');

let dirty = false;
let saving = false;
let compiling = false;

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
  compileButton.disabled = isBusy;
}

function showPdf(hasPdf) {
  previewEmpty.hidden = hasPdf;
  pdfFrame.hidden = !hasPdf;
  openPdf.hidden = !hasPdf;

  if (hasPdf) {
    const url = `/api/pdf?t=${Date.now()}`;
    pdfFrame.src = url;
    openPdf.href = url;
  } else {
    pdfFrame.removeAttribute('src');
    openPdf.removeAttribute('href');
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
    showPdf(data.hasPdf);
    editor.focus();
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

    showPdf(true);
    setStatus('Choose where to save...', 'busy');
    const result = await savePdfFile();
    if (result === 'saved') {
      setStatus('PDF saved', 'success');
    } else if (result === 'downloaded') {
      setStatus('PDF downloaded', 'success');
    } else {
      setStatus('PDF not saved');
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
      setStatus('Compiled', 'success');
      showPdf(true);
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
compileButton.addEventListener('click', compileProject);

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

loadProject();
