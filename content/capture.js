(function(){
  let inProgress = false; let lastDownloadId = null; let lastOpenAfter = false; let stickyHidden = [];
  chrome.runtime.onMessage.addListener(async (msg) => {
    if (msg?.type === 'CAPTURE_OPTIONS'){
      if (inProgress) return; inProgress = true;
      try{
        await ensureToastStyles();
        const opts = msg.payload || {};
        if (opts.mode === 'text') { await textModePrint(opts); inProgress = false; return; }
        showToast('Generating PDF...', 0); markToastIgnorable();
        if (opts.hideSticky) hideStickyNow();
        const result = await imageModeGenerate(opts);
        restoreSticky();
        chrome.runtime.sendMessage({ type:'DOWNLOAD_PDF_PAYLOAD', ...result, openAfterDownload: !!opts.openAfter });
      } catch(e){ console.error(e); showToast('Failed to generate PDF. See console.', 0, true); restoreSticky(); inProgress = false; }
    }
    else if (msg?.type === 'DOWNLOAD_PROGRESS'){
      const d = msg.payload; if (!d) return; if (d.state && d.state.current) updateProgress(99, 'Saving…');
      if (d.bytesReceived && d.totalBytes) { const pct = Math.min(99, Math.floor((d.bytesReceived.current||0) / (d.totalBytes.current||1) * 100)); updateProgress(pct, `Saving… ${pct}%`); }
    }
    else if (msg?.type === 'DOWNLOAD_STARTED'){ const { downloadId, openAfterDownload } = msg.payload || {}; lastDownloadId = downloadId; lastOpenAfter = !!openAfterDownload; updateProgress(98, 'Saving…'); }
    else if (msg?.type === 'DOWNLOAD_COMPLETE'){ const { downloadId, path } = msg.payload || {}; lastDownloadId = downloadId; showToast(`Saved to: ${path}`, 100); injectActions(); if (lastOpenAfter) autoTryOpen(downloadId); setTimeout(hideToast, 5000); inProgress = false; }
  });

  function autoTryOpen(id){ try { // will likely require a user gesture; we show a prominent button
    // Attempt might fail silently due to lack of user gesture; keep the button visible
    chrome.runtime.sendMessage({ type:'OPEN_DOWNLOAD', id });
  } catch(e) {}
  }

  function buildFilename(base){ const ts=new Date(); const yyyy=ts.getFullYear(); const mm=String(ts.getMonth()+1).padStart(2,'0'); const dd=String(ts.getDate()).padStart(2,'0'); return `${base||'page'}_${yyyy}-${mm}-${dd}.pdf`; }
  function resolveJsPDF(){ const w = window; return (w.jspdf && w.jspdf.jsPDF) ? w.jspdf.jsPDF : (w.jsPDF || undefined); }

  function hideStickyNow(){ stickyHidden = []; const vw = document.documentElement.clientWidth; const nodes = Array.from(document.querySelectorAll('body *')); for (const el of nodes){ const cs = getComputedStyle(el); if (cs.position === 'fixed'){ const rect = el.getBoundingClientRect(); const wide = rect.width >= vw * 0.6; const lowH = rect.height <= 200; const atTop = rect.top <= 4; const atBottom = (window.innerHeight - rect.bottom) <= 4; if ((wide && lowH && (atTop || atBottom)) || el.getAttribute('data-ptsp-sticky')){ stickyHidden.push({el, vis: el.style.visibility}); el.style.setProperty('visibility','hidden','important'); el.setAttribute('data-ptsp-sticky','1'); } } } }
  function restoreSticky(){ if (!stickyHidden) return; for (const it of stickyHidden){ try { it.el.style.visibility = it.vis; } catch {} } stickyHidden = [] }

  function gatherHeadings(){ const hs = Array.from(document.querySelectorAll('h1, h2')); return hs.map(el=>({ level: el.tagName.toLowerCase(), text: (el.textContent||'').trim().replace(/\s+/g,' ').slice(0,160), top: el.getBoundingClientRect().top + window.scrollY })).filter(h=>h.text); }
  function luminance(rgb){ const m=rgb.match(/rgba?\(([^)]+)\)/); if(!m) return null; const [r,g,b]=m[1].split(',').map(v=>parseFloat(v)); const srgb=[r,g,b].map(v=>{v/=255; return v<=0.03928? v/12.92: Math.pow((v+0.055)/1.055,2.4)}); return 0.2126*srgb[0]+0.7152*srgb[1]+0.0722*srgb[2]; }

  async function textModePrint(options){
    try {
      const sizes = { a4:'A4', letter:'letter', legal:'legal' };
      let orient = options.orientation;
      if (orient==='auto' && options.smartOrientation){ const w = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth); const h = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight); orient = w>=h ? 'landscape' : 'portrait'; }
      const pageName = sizes[options.pageSize] || 'A4';
      const adv = document.createElement('style'); adv.id='ptsp-print-css-adv'; adv.textContent = `@page{ size: ${pageName} ${orient==='landscape'?'landscape':'portrait'}; }`; document.documentElement.appendChild(adv);
      const href = chrome.runtime.getURL('content/print.css'); const link = document.createElement('link'); link.rel='stylesheet'; link.href=href; link.id='ptsp-print-css'; document.documentElement.appendChild(link);
      hideStickyNow(); showToast('Opening system print dialog…', 30);
      await new Promise(r => setTimeout(r, 200)); window.print();
      setTimeout(() => { restoreSticky(); ['ptsp-print-css','ptsp-print-css-adv'].forEach(id=>{ const el=document.getElementById(id); if (el) el.remove(); }); hideToast(); }, 2000);
    } catch (e) { console.error('textModePrint failed', e); restoreSticky(); }
  }

  async function imageModeGenerate(options){
    const JSPDF = resolveJsPDF(); if (!JSPDF || !window.html2canvas) throw new Error('Libraries missing: html2canvas or jsPDF');
    const { captureMode='full', pageSize='a4', orientation='auto', margins='normal', scale=1.0, smartBreaks=true, autoSize=true, smartOrientation=true, jpegQuality=0.92, excludeSelectors='', autoDark=true, showTitle=true, showURL=true, showTimestamp=true, showPageNumbers=true, watermarkText='', makeOutlines=true, filenameBase='page' } = options;
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio||1)) * (scale || 1.0);
    const sizes = { a4:[210,297], letter:[216,279], legal:[216,356] }; const mmBase = sizes[pageSize] || sizes.a4;
    const marginMap = { none:0, narrow:5, normal:10 }; const margin = marginMap[margins] ?? 10;

    // Heading scan first, before we change anything
    const headings = makeOutlines ? gatherHeadings() : [];

    const bodyCS = getComputedStyle(document.body);
    const bgLum = luminance(bodyCS.backgroundColor||'rgb(255,255,255)');
    const textLum = luminance(bodyCS.color||'rgb(0,0,0)');

    const ignore = (el) => { try { if (!el) return false; if (el.id === 'ptsp-toast') return true; if (el.hasAttribute && el.hasAttribute('data-html2canvas-ignore')) return true; if (el.closest && el.closest('#ptsp-toast')) return true; if (excludeSelectors){ const sels = excludeSelectors.split(',').map(s=>s.trim()).filter(Boolean); for (const s of sels){ try { if (el.matches && el.matches(s)) return true; } catch(_){} } } return false; } catch { return false; } };

    const onclone = (docCloned) => { try { const t = docCloned.getElementById('ptsp-toast'); if (t) t.style.display='none'; if (smartBreaks){ const style = docCloned.createElement('style'); style.textContent = 'img, svg, table, pre, code, blockquote, h1, h2, h3, h4 { break-inside: avoid; }'; docCloned.documentElement.appendChild(style); }
      if (autoDark && bgLum!=null && textLum!=null && bgLum < 0.25 && textLum > 0.7){ const fix = docCloned.createElement('style'); fix.textContent = 'html,body{background:#fff!important;color:#111!important}'; docCloned.documentElement.appendChild(fix); }
    } catch {} };

    const footerPieces = (()=>{ const url = location.href; const title = document.title || 'Untitled'; const ts = new Date().toLocaleString(); const parts=[]; if (showTitle) parts.push(title); if (showURL) parts.push(url); if (showTimestamp) parts.push(ts); return parts; })();

    const addFooter = (doc, pdfW, pdfH, margin, pageIndex, pageCount) => {
      const textLeft = footerPieces.join('  •  '); const textRight = (showPageNumbers? `Page ${pageIndex} of ${pageCount}` : '');
      doc.setFont('helvetica','normal'); doc.setFontSize(8); doc.setTextColor(100);
      const y = pdfH - margin; const x = margin; const maxWidth = pdfW - margin*2; if (textLeft){ doc.text(textLeft, x, y, { baseline:'bottom', maxWidth }); } if (textRight){ doc.text(textRight, pdfW - margin, y, { baseline:'bottom', align:'right' }); } doc.setTextColor(0);
    };

    const fitTo = (maxWmm, maxHmm, imgWx, imgHx) => { const ratio = imgWx/imgHx; let wmm = maxWmm; let hmm = wmm/ratio; if (hmm>maxHmm){ hmm=maxHmm; wmm=hmm*ratio } return {wmm, hmm}; };

    let doc = null; let pageMetas = []; const headingToPage = new Map();

    async function renderCanvas(scrollY, sliceHeight){ return await window.html2canvas(document.documentElement, { backgroundColor:'#ffffff', useCORS:true, allowTaint:true, logging:false, timeout:60000, scale:dpr, windowWidth:document.documentElement.clientWidth, windowHeight: sliceHeight, scrollX:0, scrollY, ignoreElements: ignore, onclone }); }

    if (captureMode==='viewport'){
      const canvas = await renderCanvas(window.scrollY, window.innerHeight);
      const pxW = canvas.width, pxH = canvas.height; const aspect = pxW/pxH;
      let orient = orientation; if (orient==='auto' && smartOrientation){ orient = aspect>=1 ? 'landscape' : 'portrait'; }
      let pdfW, pdfH, contentW, contentH;
      if (autoSize){ const ratio = pxW/pxH; const baseContentW = mmBase[0] - 2*margin; let wmm = baseContentW; let hmm = wmm/ratio; const maxContentH = mmBase[1] - 2*margin - 6; if (hmm>maxContentH){ hmm=maxContentH; wmm=hmm*ratio; } pdfW = wmm + 2*margin; pdfH = hmm + 2*margin + 6; doc = new JSPDF({ unit:'mm', format: [pdfW, pdfH] }); contentW = wmm; contentH = hmm; }
      else { doc = new JSPDF({ orientation:orient==='landscape'?'landscape':'portrait', unit:'mm', format:mmBase }); pdfW = doc.internal.pageSize.getWidth(); pdfH = doc.internal.pageSize.getHeight(); contentW = pdfW - margin*2; contentH = pdfH - margin*2 - 6; }
      const imgData = canvas.toDataURL('image/jpeg', jpegQuality); const dims = fitTo(contentW, contentH, pxW, pxH); doc.addImage(imgData, 'JPEG', margin, margin, dims.wmm, dims.hmm); pageMetas.push({ pdfW, pdfH });
      // Map headings in this viewport to page 1
      const y0 = window.scrollY, y1 = y0 + window.innerHeight; headings.forEach(h=>{ if (h.top>=y0 && h.top<y1) headingToPage.set(h, 1); });
    } else {
      const totalHeight = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      const viewportHeight = window.innerHeight; let sliceHeight = Math.max(1200, Math.min(2400, Math.floor(viewportHeight*1.5)));
      const step = sliceHeight - 12; let y = 0; let idx = 0;
      while (y < totalHeight){
        const canvas = await renderCanvas(y, sliceHeight);
        const pxW = canvas.width, pxH = canvas.height; const aspect = pxW/pxH;
        let pageOrientation = 'portrait'; if (smartOrientation){ pageOrientation = aspect>=1 ? 'landscape' : 'portrait'; }
        let pdfW, pdfH, contentW, contentH;
        if (autoSize){ const ratio = pxW/pxH; const baseContentW = mmBase[0] - 2*margin; let wmm = baseContentW; let hmm = wmm/ratio; const maxContentH = mmBase[1] - 2*margin - 6; if (hmm>maxContentH){ hmm = maxContentH; wmm = hmm*ratio; } pdfW = wmm + 2*margin; pdfH = hmm + 2*margin + 6; if (!doc) doc = new JSPDF({ unit:'mm', format:[pdfW, pdfH] }); else doc.addPage([pdfW, pdfH]); contentW = wmm; contentH = hmm; }
        else { if (!doc) doc = new JSPDF({ orientation:pageOrientation, unit:'mm', format:mmBase }); else doc.addPage(pageOrientation); pdfW = doc.internal.pageSize.getWidth(); pdfH = doc.internal.pageSize.getHeight(); contentW = pdfW - margin*2; contentH = pdfH - margin*2 - 6; }
        const imgData = canvas.toDataURL('image/jpeg', jpegQuality); const dims = fitTo(contentW, contentH, pxW, pxH); doc.addImage(imgData, 'JPEG', margin, margin, dims.wmm, dims.hmm); pageMetas.push({ pdfW, pdfH });
        // map headings to this page
        const y0 = y, y1 = y + sliceHeight; headings.forEach(h=>{ if (!headingToPage.has(h) && h.top>=y0 && h.top<y1) headingToPage.set(h, idx+1); });
        idx++; y += step; updateProgress(Math.min(98, Math.round((y/totalHeight)*90)), `Rendering ${idx}…`); await new Promise(r=>requestAnimationFrame(r));
      }
    }

    // Footer + watermark
    const totalPages = doc.getNumberOfPages();
    for (let i=1;i<=totalPages;i++){ doc.setPage(i); const meta = pageMetas[i-1] || { pdfW: doc.internal.pageSize.getWidth(), pdfH: doc.internal.pageSize.getHeight() }; addFooter(doc, meta.pdfW, meta.pdfH, margin, i, totalPages); if (watermarkText) drawWatermark(doc, meta.pdfW, meta.pdfH, watermarkText); }

    // Bookmarks/Outlines (H1/H2 → outline tree)
    if (makeOutlines && doc.outline && typeof doc.outline.add === 'function'){ let currentH1 = null; const ordered = headings.slice().sort((a,b)=>a.top-b.top); for (const h of ordered){ const pg = headingToPage.get(h) || 1; if (h.level==='h1'){ currentH1 = doc.outline.add(null, h.text, { pageNumber: pg }); } else if (h.level==='h2'){ doc.outline.add(currentH1||null, h.text, { pageNumber: pg }); } }
      // Try to open outline panel on load if supported by this build
      try { doc.setDisplayMode && doc.setDisplayMode(fullwidth=undefined, continuous=undefined, mode='UseOutlines'); } catch(e){}
    }

    // Output
    let buffer = doc.output('arraybuffer'); let bytes = buffer ? buffer.byteLength : 0; if (!bytes) { try { const blob = doc.output('blob'); buffer = await blob.arrayBuffer(); bytes = buffer.byteLength; } catch {} }
    let dataUri = ''; try { dataUri = doc.output('datauristring'); } catch {}
    const filename = buildFilename(filenameBase); return { buffer, dataUri, filename };
  }

  function drawWatermark(doc, pdfW, pdfH, text){ if (!text) return; if (doc.saveGraphicsState) doc.saveGraphicsState(); doc.setFont('helvetica','bold'); doc.setFontSize(Math.min(pdfW, pdfH) * 0.2); doc.setTextColor(200,200,200); const angle = -30; doc.text(text, pdfW/2, pdfH/2, { angle, align:'center', baseline:'middle' }); doc.setTextColor(0); if (doc.restoreGraphicsState) doc.restoreGraphicsState(); }

  async function ensureToastStyles(){ if (document.getElementById('ptsp-toast-style')) return; const href = chrome.runtime.getURL('content/toast.css'); const link = document.createElement('link'); link.id='ptsp-toast-style'; link.rel='stylesheet'; link.href=href; document.documentElement.appendChild(link); }
  let toastEl, barEl, msgEl, actionsEl;
  function showToast(message, pct, isError){ if (!toastEl){ toastEl=document.createElement('div'); toastEl.id='ptsp-toast'; toastEl.setAttribute('data-html2canvas-ignore','true'); toastEl.innerHTML='<span class="dot"></span><span class="msg"></span><div id="ptsp-bar"><span></span></div><div id="ptsp-actions"></div>'; document.body.appendChild(toastEl); msgEl=toastEl.querySelector('.msg'); barEl=toastEl.querySelector('#ptsp-bar>span'); actionsEl=toastEl.querySelector('#ptsp-actions'); } msgEl.textContent=message||''; toastEl.classList.remove('hide'); if (typeof pct==='number'){ barEl.style.width=Math.max(0,Math.min(100,pct))+'%'; } if (isError){ barEl.style.background='#ff5b6e'; } }
  function updateProgress(pct, message){ showToast(message||'Working…', pct); }
  function hideToast(){ if (toastEl) toastEl.classList.add('hide'); }
  function injectActions(){ if (!actionsEl) return; actionsEl.innerHTML=''; const openBtn=document.createElement('button'); openBtn.textContent='Open file'; openBtn.addEventListener('click',()=>{ if (lastDownloadId!=null) chrome.runtime.sendMessage({ type:'OPEN_DOWNLOAD', id:lastDownloadId });}); const showBtn=document.createElement('button'); showBtn.textContent='Show in folder'; showBtn.addEventListener('click',()=>{ if (lastDownloadId!=null) chrome.runtime.sendMessage({ type:'SHOW_IN_FOLDER', downloadId:lastDownloadId });}); const dlBtn=document.createElement('button'); dlBtn.textContent='Open Downloads'; dlBtn.addEventListener('click',()=>{ chrome.runtime.sendMessage({ type:'OPEN_DOWNLOADS_PAGE' });}); actionsEl.append(openBtn, showBtn, dlBtn); }
  function markToastIgnorable(){ if (toastEl) toastEl.setAttribute('data-html2canvas-ignore','true'); }
})();
