// offscreen.js (v1.6.0)
const pending = new Set();
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'OFFSCREEN_MAKE_OBJECT_URL') {
    try { const { buffer, mime } = msg.payload || {}; if (!buffer || !buffer.byteLength) { sendResponse({ error: 'empty buffer' }); return true; } const blob = new Blob([new Uint8Array(buffer)], { type: mime || 'application/pdf' }); const url = URL.createObjectURL(blob); pending.add(url); sendResponse({ objectUrl: url }); } catch (e) { console.error('OFFSCREEN_MAKE_OBJECT_URL failed', e); sendResponse({ error: String(e) }); }
    return true;
  }
  if (msg?.type === 'OFFSCREEN_REVOKE_URL_LATER') { const { objectUrl, delayMs = 120000 } = msg.payload || {}; if (objectUrl && pending.has(objectUrl)) setTimeout(() => { try { URL.revokeObjectURL(objectUrl); pending.delete(objectUrl); } catch {} }, delayMs); sendResponse({ ok:true }); return true; }
});
