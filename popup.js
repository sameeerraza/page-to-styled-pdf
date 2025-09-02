const DEFAULT_PRESETS = {
  "Court Filing": { mode:'text', pageSize:'letter', margins:'normal', orientation:'portrait', smartOrientation:true, showTitle:true, showURL:true, showTimestamp:true, showPageNumbers:true, watermarkText:'FILED' },
  "Client Share": { mode:'image', captureMode:'full', autoSize:true, smartOrientation:true, hideSticky:true, smartBreaks:true, pageSize:'a4', margins:'normal', jpegQuality:0.85, showTitle:true, showURL:false, showTimestamp:true, showPageNumbers:false },
  "Internal Draft": { mode:'text', pageSize:'a4', margins:'narrow', smartOrientation:true, showTitle:true, showURL:true, showTimestamp:true, showPageNumbers:true, watermarkText:'DRAFT' }
};

function getRadioValue(name){ const el = document.querySelector(`input[name="${name}"]:checked`); return el? el.value: null; }
function setRadioValue(name, val){ const el = document.querySelector(`input[name="${name}"][value="${val}"]`); if (el) el.checked = true; }
function sanitize(str){ return str.replace(/[<>:"/\\|?*\u0000-\u001F]/g,'_').replace(/\s+/g,' ').trim(); }
function readUI(){
  return {
    mode: getRadioValue('mode'),
    captureMode: getRadioValue('captureMode'),
    pageSize: document.getElementById('pageSize').value,
    orientation: document.getElementById('orientation').value,
    margins: document.getElementById('margins').value,
    scale: parseFloat(document.getElementById('scale').value),
    hideSticky: document.getElementById('hideSticky').checked,
    smartBreaks: document.getElementById('smartBreaks').checked,
    autoSize: document.getElementById('autoSize').checked,
    smartOrientation: document.getElementById('smartOrientation').checked,
    autoDark: document.getElementById('autoDark').checked,
    jpegQuality: parseFloat(document.getElementById('jpegQuality').value),
    excludeSelectors: document.getElementById('excludeSelectors').value.trim(),
    showTitle: document.getElementById('showTitle').checked,
    showURL: document.getElementById('showURL').checked,
    showTimestamp: document.getElementById('showTimestamp').checked,
    showPageNumbers: document.getElementById('showPageNumbers').checked,
    makeOutlines: document.getElementById('makeOutlines').checked,
    openAfter: document.getElementById('openAfter').checked,
    watermarkText: document.getElementById('watermarkText').value.trim(),
    nameMode: getRadioValue('nameMode'),
    customName: document.getElementById('customName').value.trim()
  };
}
function writeUI(cfg){
  if (!cfg) return;
  if (cfg.mode) setRadioValue('mode', cfg.mode);
  if (cfg.captureMode) setRadioValue('captureMode', cfg.captureMode);
  ['pageSize','orientation','margins','scale','jpegQuality','excludeSelectors','watermarkText'].forEach(id=>{ if(cfg[id]!=null){ const el=document.getElementById(id); if(el){ el.value = String(cfg[id]); if(id==='scale'||id==='jpegQuality') el.value = cfg[id]; }} });
  ['hideSticky','smartBreaks','autoSize','smartOrientation','autoDark','showTitle','showURL','showTimestamp','showPageNumbers','makeOutlines','openAfter'].forEach(id=>{ if(cfg[id]!=null){ const el=document.getElementById(id); if(el) el.checked = !!cfg[id]; }});
}

async function loadPresets(){
  const { ptsp_presets } = await chrome.storage.sync.get('ptsp_presets');
  const presets = Object.assign({}, DEFAULT_PRESETS, ptsp_presets||{});
  const sel = document.getElementById('presetSelect');
  sel.innerHTML = '';
  Object.keys(presets).forEach(name=>{ const opt=document.createElement('option'); opt.value=name; opt.textContent=name; sel.appendChild(opt); });
  return presets;
}

async function savePresets(presets){ await chrome.storage.sync.set({ ptsp_presets: presets }); }

function currentPresetName(){ const sel=document.getElementById('presetSelect'); return sel.value || 'Custom'; }

document.addEventListener('DOMContentLoaded', async () => {
  const customNameInput = document.getElementById('customName');
  document.querySelectorAll('input[name="mode"]').forEach(r => { r.addEventListener('change', () => { document.getElementById('imageOptions').style.display = (getRadioValue('mode') === 'image') ? '' : 'none'; }); });
  document.querySelectorAll('input[name="nameMode"]').forEach(r => { r.addEventListener('change', () => { customNameInput.disabled = r.value !== 'custom' || !r.checked; }); });

  let presets = await loadPresets();
  document.getElementById('applyPreset').addEventListener('click', () => { const n=currentPresetName(); writeUI(presets[n]); });
  document.getElementById('savePreset').addEventListener('click', async () => { const n=currentPresetName(); presets[n] = readUI(); await savePresets(presets); });
  document.getElementById('deletePreset').addEventListener('click', async () => { const n=currentPresetName(); if (DEFAULT_PRESETS[n]) return alert('Cannot delete built-in preset'); delete presets[n]; await savePresets(presets); presets = await loadPresets(); });

  document.getElementById('generateBtn').addEventListener('click', async () => {
    const cfg = readUI();
    const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
    const defaultTitle = sanitize(tab?.title || 'page');
    const filenameBase = (cfg.nameMode==='custom' && cfg.customName)? sanitize(cfg.customName): defaultTitle;
    chrome.runtime.sendMessage({ type:'START_CAPTURE', payload:{ ...cfg, filenameBase } });
    window.close();
  });
});
