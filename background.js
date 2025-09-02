// background.js (v1.6.0)
let creatingOffscreen;
async function ensureOffscreen() {
  const path = 'offscreen/offscreen.html';
  const url = chrome.runtime.getURL(path);
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
  if (existing.length) return true;
  if (creatingOffscreen) { await creatingOffscreen; return true; }
  creatingOffscreen = chrome.offscreen.createDocument({ url: path, reasons: ['BLOBS'], justification: 'Create blob URLs for downloads in MV3' });
  await creatingOffscreen; creatingOffscreen = null; return true;
}

chrome.runtime.onMessage.addListener(async (msg, sender, sendResponse) => {
  if (msg?.type === 'START_CAPTURE') {
    const tab = await getActiveTab(); if (!tab?.id) return;
    try {
      await chrome.scripting.executeScript({ target:{tabId: tab.id}, files:['libs/html2canvas.min.js'] });
      await chrome.scripting.executeScript({ target:{tabId: tab.id}, files:['libs/jspdf.umd.min.js'] });
      await chrome.scripting.executeScript({ target:{tabId: tab.id}, files:['content/capture.js'] });
      await chrome.tabs.sendMessage(tab.id, { type:'CAPTURE_OPTIONS', payload: msg.payload });
      sendResponse({ ok:true });
    } catch (e) { console.error('Injection failed', e); sendResponse({ ok:false, error:String(e) }); }
    return true;
  }

  if (msg?.type === 'DOWNLOAD_PDF_PAYLOAD') {
    try {
      const { buffer, dataUri, filename, openAfterDownload } = msg;
      const ok = await tryOffscreenDownload(buffer, filename, sender.tab?.id, openAfterDownload);
      if (!ok && dataUri) {
        console.warn('Offscreen/objectURL download failed; falling back to data URI');
        chrome.downloads.download({ url: dataUri, filename: sanitizeFilename(filename), conflictAction:'uniquify', saveAs:false }, id => {
          if (sender.tab?.id) chrome.tabs.sendMessage(sender.tab.id, { type:'DOWNLOAD_STARTED', payload:{ downloadId:id, filename, openAfterDownload } });
        });
      }
    } catch (e) { console.error('DOWNLOAD_PDF_PAYLOAD failed', e); }
    return true;
  }

  if (msg?.type === 'OPEN_DOWNLOAD') { const { id } = msg; try { chrome.downloads.open(id); } catch(e){ console.warn('downloads.open failed', e); } return true; }
  if (msg?.type === 'SHOW_IN_FOLDER') { const { downloadId } = msg; if (typeof downloadId === 'number') chrome.downloads.show(downloadId); return true; }
  if (msg?.type === 'OPEN_DOWNLOADS_PAGE') { chrome.tabs.create({ url:'chrome://downloads' }); return true; }
});

async function tryOffscreenDownload(buffer, filename, tabId, openAfter){
  try {
    await ensureOffscreen();
    const res = await sendToOffscreen({ type:'OFFSCREEN_MAKE_OBJECT_URL', payload:{ buffer, mime:'application/pdf' } });
    const objectUrl = res && res.objectUrl; if (!objectUrl) return false;
    const id = await new Promise((resolve) => chrome.downloads.download({ url: objectUrl, filename: sanitizeFilename(filename), conflictAction:'uniquify', saveAs:false }, resolve));
    if (tabId) chrome.tabs.sendMessage(tabId, { type:'DOWNLOAD_STARTED', payload:{ downloadId:id, filename, openAfterDownload: !!openAfter } });
    // Revoke later
    sendToOffscreen({ type:'OFFSCREEN_REVOKE_URL_LATER', payload:{ objectUrl } }).catch(()=>{});
    return true;
  } catch (e) { console.error('tryOffscreenDownload failed', e); return false; }
}

function sendToOffscreen(message){ return new Promise((resolve) => { chrome.runtime.sendMessage(message, (res) => { resolve(res); }); }); }

chrome.downloads.onChanged.addListener(async (delta) => {
  if (!delta || !delta.id) return;
  try {
    const [tab] = await chrome.tabs.query({ active:true, currentWindow:true });
    if (tab?.id) chrome.tabs.sendMessage(tab.id, { type:'DOWNLOAD_PROGRESS', payload: delta });
    if (delta.state && delta.state.current === 'complete') {
      const [item] = await chrome.downloads.search({ id: delta.id });
      const path = item?.filename || '';
      const tabs = await chrome.tabs.query({});
      for (const t of tabs) { try { await chrome.tabs.sendMessage(t.id, { type:'DOWNLOAD_COMPLETE', payload:{ downloadId: delta.id, path } }); } catch {} }
    }
  } catch (e) { console.warn('onChanged notify error', e); }
});

function sanitizeFilename(name){ return name.replace(/[<>:"\/\\|?*\u0000-\u001F]/g,'_').replace(/\s+/g,' ').trim(); }
async function getActiveTab(){ const [t] = await chrome.tabs.query({active:true,currentWindow:true}); return t; }
