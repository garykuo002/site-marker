
(() => {
  const dialog = $('#stampDialog');
  const preview = $('#stampPreview');
  let draft, batch = false, finish, logo;
  let presets = [];
  try {
    const saved = JSON.parse(localStorage.getItem('sm_photo_notes') || '[]');
    if (Array.isArray(saved)) presets = saved.filter(note => typeof note === 'string').slice(0, 8);
  } catch {}
  let savedLogo;
  try { savedLogo = localStorage.getItem('sm_photo_logo'); } catch {}
  const restoreLogo = savedLogo ? loadImage(savedLogo).then(img => { logo = img; }).catch(() => {}) : Promise.resolve();

  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  async function fileImage(file) {
    const url = URL.createObjectURL(file);
    try { return await loadImage(url); }
    finally { URL.revokeObjectURL(url); }
  }

  function readTiff(bytes, start) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start);
    const le = view.getUint16(0) === 0x4949;
    if (!le && view.getUint16(0) !== 0x4d4d) return {};
    const u16 = offset => view.getUint16(offset, le);
    const u32 = offset => view.getUint32(offset, le);
    if (u16(2) !== 42) return {};
    function directory(offset) {
      const entries = new Map();
      const count = u16(offset);
      if (count > 512 || offset + 2 + count * 12 > view.byteLength) return entries;
      for (let i = 0; i < count; i++) {
        const pos = offset + 2 + i * 12;
        entries.set(u16(pos), pos);
      }
      return entries;
    }
    const root = directory(u32(4));
    function pointer(entries, tag) {
      const pos = entries.get(tag);
      return pos === undefined ? new Map() : directory(u32(pos + 8));
    }
    function ascii(entries, tag) {
      const pos = entries.get(tag);
      if (pos === undefined || u16(pos + 2) !== 2) return '';
      const count = u32(pos + 4);
      const at = count <= 4 ? pos + 8 : u32(pos + 8);
      if (count > 40 || at + count > view.byteLength) return '';
      return String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, count)).split('\0')[0];
    }
    function coordinate(entries, tag, signTag, positive, negative, limit) {
      const pos = entries.get(tag);
      const ref = ascii(entries, signTag);
      if (pos === undefined || (ref !== positive && ref !== negative) ||
          u16(pos + 2) !== 5 || u32(pos + 4) !== 3) return NaN;
      const at = u32(pos + 8);
      if (at + 24 > view.byteLength) return NaN;
      const part = i => u32(at + i * 8) / u32(at + i * 8 + 4);
      const value = part(0) + part(1) / 60 + part(2) / 3600;
      return value <= limit ? (ref === negative ? -value : value) : NaN;
    }
    const exif = pointer(root, 0x8769);
    const gps = pointer(root, 0x8825);
    const original = ascii(exif, 0x9003);
    const offset = ascii(exif, 0x9011);
    const lat = coordinate(gps, 2, 1, 'N', 'S', 90);
    const lon = coordinate(gps, 4, 3, 'E', 'W', 180);
    const position = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    return { original, offset, position };
  }

  async function metadata(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // JPEG and HEIF carry a TIFF EXIF header. PNG can carry the same header in eXIf.
    for (let i = 0; i + 8 <= bytes.length; i++) {
      const order = bytes[i];
      if (order !== bytes[i + 1] ||
          !((order === 73 && bytes[i + 2] === 42 && bytes[i + 3] === 0) ||
            (order === 77 && bytes[i + 2] === 0 && bytes[i + 3] === 42))) continue;
      try {
        const result = readTiff(bytes, i);
        if (result.original || result.position) return result;
      } catch { /* A malformed EXIF block cannot supply a timestamp or location. */ }
    }
    return {};
  }

  function photoTime(meta, capturedAt) {
    const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(meta.original || '');
    if (match) {
      const [, y, m, d, hh, mm, ss] = match;
      const civil = new Date(`${y}-${m}-${d}T${hh}:${mm}:${ss}Z`);
      if (Number.isFinite(+civil) && civil.toISOString().slice(0, 19) === `${y}-${m}-${d}T${hh}:${mm}:${ss}`) {
        const zone = /^[+-]\d{2}:\d{2}$/.test(meta.offset) ? meta.offset : '';
        const taken = Date.parse(`${y}-${m}-${d}T${hh}:${mm}:${ss}${zone}`);
        if (Number.isFinite(taken)) return { taken, label: `${y}/${m}/${d}（${'日一二三四五六'[civil.getUTCDay()]}） ${hh}:${mm}:${ss}` };
      }
    }
    if (capturedAt) {
      const time = new Date(capturedAt);
      return {
        taken: capturedAt,
        label: new Intl.DateTimeFormat('zh-TW', {
          year:'numeric', month:'2-digit', day:'2-digit', weekday:'short',
          hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
        }).format(time)
      };
    }
    return { taken: null, label: '' };
  }

  function compose(c, item, plain) {
    const { width:w, height:h } = c;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(item.img, 0, 0, w, h);
    if (plain) return;
    const unit = Math.min(w,h);
    const pad = unit * .025;
    const font = unit * .039;
    const step = font * 1.32;
    const maxText = w - pad * 4;
    const lines = [];
    ctx.font = `600 ${font}px system-ui, sans-serif`;
    function wrap(text) {
      let line = '';
      for (const ch of text) {
        if (line && ctx.measureText(line + ch).width > maxText) {
          lines.push(line);
          line = '';
        }
        line += ch;
      }
      if (line) lines.push(line);
    }
    if ($('#stampTime').checked && item.time.label) wrap(item.time.label);
    if ($('#stampAddressOn').checked && $('#stampAddress').value.trim()) wrap($('#stampAddress').value.trim());
    if ($('#stampNoteOn').checked) {
      wrap(item.title);
      if ($('#stampNote').value.trim()) wrap($('#stampNote').value.trim());
    }
    const visible = lines.slice(0, Math.max(1, Math.floor((h * .6 - pad * 3) / step)));
    if (visible.length < lines.length) visible[visible.length - 1] = visible.at(-1).slice(0, -1) + '…';
    if (visible.length) {
      const box = visible.length * step + pad * 2;
      ctx.fillStyle = '#111b';
      ctx.fillRect(pad, h - pad - box, Math.min(w-pad*2, Math.max(...visible.map(line => ctx.measureText(line).width)) + pad * 2), box);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'top';
      visible.forEach((line, i) => ctx.fillText(line, pad*2, h - box + i*step, maxText));
    }
    if ($('#stampMapOn').checked && item.map) {
      const mapWidth = unit * .45;
      const mapHeight = mapWidth * item.map.naturalHeight / item.map.naturalWidth;
      ctx.drawImage(item.map, pad, pad, mapWidth, mapHeight);
      ctx.font = `${unit * .022}px system-ui, sans-serif`;
      ctx.fillStyle = '#111d';
      ctx.fillRect(pad, pad + mapHeight, mapWidth, unit * .058);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'top';
      ctx.fillText('© OpenStreetMap contributors', pad * 1.18, pad + mapHeight + unit * .004, mapWidth - pad * .36);
      ctx.fillText('openstreetmap.org/copyright', pad * 1.18, pad + mapHeight + unit * .031, mapWidth - pad * .36);
    }
    if ($('#stampLogoOn').checked && logo) {
      const ratio = Math.min(unit * .22 / logo.naturalWidth, unit * .14 / logo.naturalHeight);
      const lw = logo.naturalWidth * ratio;
      ctx.drawImage(logo, w-pad-lw, pad, lw, logo.naturalHeight*ratio);
    }
  }

  function paint() {
    if (!draft) return;
    compose(preview, draft, false);
    $('#stampLogoOn').disabled = !logo;
    $('#stampRemoveLogo').disabled = !logo;
  }

  function setBusy(item, busy) {
    item.busy = busy;
    $('#stampMapOn').disabled = busy || (!item.capturedAt && !item.position);
    $('#stampLocate').disabled = busy || (!item.capturedAt && !item.position);
    $('#stampSubmit').disabled = busy || item.sending;
  }

  function phonePosition() {
    const location = navigator.geolocation;
    if (!location || !window.isSecureContext) {
      return Promise.reject(new Error('請用 Safari 開啟正式網站以取得定位，或手動輸入地址。'));
    }
    return new Promise((resolve, reject) => {
      const accept = ({ coords }) => resolve({ lat: coords.latitude, lon: coords.longitude });
      const fail = error => {
        const messages = {
          1: '定位權限未開放。請在 iPhone「設定 → 隱私權與安全性 → 定位服務」開啟定位，並允許 Safari 網站使用位置。',
          2: '手機目前無法判斷位置。請確認定位服務已開啟，或手動輸入地址。',
          3: '定位逾時。請到收訊較好的地方再試，或手動輸入地址。'
        };
        reject(new Error(messages[error.code] || messages[2]));
      };
      location.getCurrentPosition(accept, error => {
        if (error.code === 1) return fail(error);
        location.getCurrentPosition(accept, fail, {
          enableHighAccuracy: false, timeout: 8000, maximumAge: 30000
        });
      }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
    });
  }

  async function loadLocation(kind) {
    const item = draft;
    if (!item || item.busy) return;
    setBusy(item, true);
    $('#stampStatus').textContent = kind === 'map' ? '正在載入地圖…' : '正在查詢地址…';
    const addressBefore = $('#stampAddress').value;
    try {
      if (!item.position) item.position = await phonePosition();
      if (draft !== item) return;
      const result = await api('photoLocation', { ...item.position, kind });
      if (draft !== item) return;
      if (kind === 'map') {
        const image = await loadImage('data:image/png;base64,' + result.map);
        if (draft !== item) return;
        item.map = image;
      } else if ($('#stampAddress').value === addressBefore) {
        $('#stampAddress').value = result.address || '';
      }
      $('#stampStatus').textContent = kind === 'address'
        ? (result.address ? '地址已帶入，可直接修改。圖資與地址來源：Geoapify／OpenStreetMap。' : '找不到地址，可手動輸入。')
        : '地圖已加入。';
      paint();
    } catch (error) {
      if (draft !== item) return;
      if (kind === 'map') $('#stampMapOn').checked = false;
      $('#stampStatus').textContent = error.message || '位置服務暫時無法使用';
      paint();
    } finally {
      if (draft === item) setBusy(item, false);
    }
  }

  function showPresets() {
    $('#stampPresets').replaceChildren(...presets.map(note => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = note;
      button.onclick = () => { $('#stampNote').value = note; paint(); };
      return button;
    }));
  }

  function edit(item, index, total) {
    draft = item;
    const ratio = Math.min(1, 650 / Math.max(item.img.naturalWidth,item.img.naturalHeight));
    preview.width = Math.max(1, Math.round(item.img.naturalWidth * ratio));
    preview.height = Math.max(1, Math.round(item.img.naturalHeight * ratio));
    $('#stampTitle').textContent = `照片浮水印（${index + 1}/${total}）`;
    $('#stampAddress').value = '';
    $('#stampNote').value = '';
    $('#stampMapOn').checked = false;
    $('#stampTime').disabled = !item.time.label;
    $('#stampStatus').textContent = [
      item.time.label ? '' : '照片沒有可讀的拍攝時間。',
      item.position || item.capturedAt ? '' : '照片沒有可讀的位置資料。'
    ].filter(Boolean).join(' ');
    setBusy(item, false);
    showPresets();
    paint();
    return new Promise(resolve => {
      finish = resolve;
      dialog.showModal();
    });
  }

  function encode(c, quality) {
    return new Promise((resolve,reject) => c.toBlob(blob => {
      if (blob) resolve(blob.arrayBuffer());
      else reject(new Error('無法輸出照片'));
    }, 'image/jpeg', quality));
  }

  function closeEditor() {
    const resolve = finish;
    finish = null;
    draft = null;
    dialog.close();
    if (resolve) resolve(null);
  }

  async function submit(plain) {
    if (!draft || draft.sending || (!plain && draft.busy)) return;
    const item = draft;
    item.sending = true;
    for (const id of ['stampPlain','stampSubmit']) $('#' + id).disabled = true;
    try {
      const img = item.img;
      const scale = Math.min(1,1800/Math.max(img.naturalWidth,img.naturalHeight));
      const full = canvas(img.naturalWidth * scale,img.naturalHeight * scale);
      compose(full,item,plain);
      const small = Math.min(1,400/Math.max(full.width,full.height));
      const thumb = canvas(full.width*small,full.height*small);
      thumb.getContext('2d').drawImage(full,0,0,thumb.width,thumb.height);
      const [data, miniature] = await Promise.all([encode(full,.8),encode(thumb,.72)]);
      if (draft !== item) return;
      const p = await api('addPhoto', {
        markerId:item.markerId, stage:item.stage, taken:item.time.taken,
        data:ab2b64(data), thumb:ab2b64(miniature)
      }, true);
      norm({projects:[],markers:[],photos:[p]});
      remember(p.fileId,data);
      remember(p.thumbId,miniature);
      if (!S.photos.some(photo => photo.id === p.id)) S.photos.push(p);
      if (cur.project?.id === p.projectId) bump();
      changed();
      const resolve = finish;
      finish = null;
      draft = null;
      dialog.close();
      resolve(true);
    } catch (error) {
      $('#stampStatus').textContent = '上傳失敗：' + error.message;
    } finally {
      item.sending = false;
      $('#stampPlain').disabled = false;
      $('#stampSubmit').disabled = item.busy;
      $('#stampCancel').disabled = false;
    }
  }

  async function pick(event, camera) {
    const files = [...event.target.files];
    event.target.value = '';
    if (!files.length || !cur.sel || !cur.project || batch) return;
    batch = true;
    const context = {
      markerId:cur.sel.id, stage:cur.stage,
      title:`${cur.project.name} ・ #${cur.sel.n} ・ ${STAGES.find(([key]) => key === cur.stage)[1]}`
    };
    const capturedAt = camera ? Date.now() : null;
    let count = 0, unreadable = 0;
    try {
      await restoreLogo;
      for (let i = 0; i < files.length; i++) {
        let img, meta;
        try {
          [img, meta] = await Promise.all([fileImage(files[i]),metadata(files[i]).catch(() => ({}))]);
        } catch {
          unreadable++;
          continue;
        }
        const saved = await edit({ ...context,img,capturedAt,time:photoTime(meta,capturedAt),position:meta.position },i,files.length);
        if (!saved) break;
        count++;
      }
      if (count || unreadable) toast(`已上傳 ${count} 張${unreadable ? `，${unreadable} 張圖片無法開啟` : ''}`);
    } finally {
      batch = false;
    }
  }

  $('#cameraFile').onchange = event => pick(event,true);
  $('#photoFile').onchange = event => pick(event,false);
  $('#stampLocate').onclick = () => loadLocation('address');
  $('#stampMapOn').onchange = () => {
    if ($('#stampMapOn').checked && !draft.map) loadLocation('map');
    else paint();
  };
  for (const id of ['stampTime','stampAddressOn','stampNoteOn','stampLogoOn','stampAddress','stampNote']) {
    $('#' + id).oninput = paint;
  }
  $('#stampSaveNote').onclick = () => {
    const note = $('#stampNote').value.trim();
    if (!note) return;
    presets = [note,...presets.filter(x => x !== note)].slice(0,8);
    try { localStorage.setItem('sm_photo_notes',JSON.stringify(presets)); }
    catch { $('#stampStatus').textContent = '常用備註只能保留到關閉 App 為止。'; }
    showPresets();
  };
  $('#stampImportLogo').onclick = () => $('#stampLogoFile').click();
  $('#stampLogoFile').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !draft) return;
    const item = draft;
    try {
      const img = await fileImage(file);
      const scale = Math.min(1,480/Math.max(img.naturalWidth,img.naturalHeight));
      const c = canvas(img.naturalWidth * scale,img.naturalHeight * scale);
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);
      const data = c.toDataURL('image/png');
      const next = await loadImage(data);
      if (draft !== item) return;
      logo = next;
      try { localStorage.setItem('sm_photo_logo',data); }
      catch { $('#stampStatus').textContent = 'Logo 只能保留到關閉 App 為止。'; }
      $('#stampLogoOn').checked = true;
      paint();
    } catch (error) {
      if (draft === item) $('#stampStatus').textContent = error.message;
    }
  };
  $('#stampRemoveLogo').onclick = () => {
    logo = undefined;
    try { localStorage.removeItem('sm_photo_logo'); } catch {}
    paint();
  };
  $('#stampPlain').onclick = () => submit(true);
  $('#stampSubmit').onclick = () => submit(false);
  $('#stampCancel').onclick = () => { if (!draft?.sending) closeEditor(); };
  dialog.oncancel = event => {
    event.preventDefault();
    if (!draft?.sending) closeEditor();
  };
})();

