if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js?v=32').catch(() => {});
}

const DEF_COV =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 300'%3E%3Crect width='300' height='300' fill='%232c2c2e'/%3E%3Cpath fill='%238e8e93' d='M195 75l-82 18c-5 1-8 5-8 10v81c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22v-78l72-15v58c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22V84c0-6-5-10-10-9z'/%3E%3C/svg%3E";

const SVG_PLAY_SM = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE_SM = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>';
const SVG_PLAY_LG = '<svg width="40" height="40" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE_LG = '<svg width="40" height="40" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1.2"/><rect x="14" y="4" width="4" height="16" rx="1.2"/></svg>';
const SVG_STAR = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2.5 14.95 8.5 21.5 9.45 16.75 14.08 17.87 20.6 12 17.5 6.13 20.6 7.25 14.08 2.5 9.45 9.05 8.5 12 2.5"/></svg>';
const SVG_STAR_FILL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2.5 14.95 8.5 21.5 9.45 16.75 14.08 17.87 20.6 12 17.5 6.13 20.6 7.25 14.08 2.5 9.45 9.05 8.5 12 2.5"/></svg>';
const SVG_MORE_DOTS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.5" cy="12" r="1.9"/></svg>';

function safeParseJSON(raw, fallback) {
  try { return JSON.parse(raw); } catch { return fallback; }
}

let db = null;
let albums = [];
let artistsMap = new Map();
let playlists = (() => {
  const arr = safeParseJSON(localStorage.getItem('amPlaylists') || '[]', []);
  return Array.isArray(arr) ? arr.filter((p) => p && typeof p.name === 'string') : [];
})();
let favIds = new Set(
  (() => {
    const arr = safeParseJSON(localStorage.getItem('favTrackIds') || '[]', []);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
  })()
);

let editingArtistName = null;
let editingAlbumObj = null;
let curAlb = null;
let curSection = null;
let menuTarget = null;
let pendingScrollTrackId = null;

let queue = [];
let nextQueue = [];
let qIdx = -1;
let repeatMode = 'off';
let infinityQueue = false;
let playToken = 0;
let endedLock = false;

let addMode = 'album';
let draftTracks = [];
let modalCoverBlob = null;
let modalPreviewUrl = null;
let isSeeking = false;

let covUrl = null;
let audUrl = null;
let heroCovUrl = null;
let listUrls = [];
let toastTimer = null;

const el = (id) => document.getElementById(id);
const audio = el('audio');
const fmt = (s) => (!Number.isFinite(s) || s < 0 ? '0:00' : `${Math.floor(s / 60)}:${Math.floor(s % 60) < 10 ? '0' : ''}${Math.floor(s % 60)}`);
const cleanTrackName = (filename = '') => filename.replace(/\.[^/.]+$/, '').replace(/^\d+[\s._-]+/, '');
const hasActiveQueue = () => Array.isArray(queue) && queue.length > 0 && qIdx >= 0;

function showToast(msg) {
  const t = el('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

function revokeUrls(arr) {
  arr.forEach((u) => {
    try { if (u && u !== DEF_COV) URL.revokeObjectURL(u); } catch {}
  });
  arr.length = 0;
}

function makeListUrl(blob) {
  if (!blob) return DEF_COV;
  const u = URL.createObjectURL(blob);
  listUrls.push(u);
  return u;
}

function setThemeColorMeta(hex) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', hex);
}

function syncBodyScrollLock() {
  const locked =
    el('fullPlayer').classList.contains('open') ||
    el('addModal').classList.contains('open') ||
    el('amMenuBackdrop').classList.contains('open');
  document.body.style.overflow = locked ? 'hidden' : '';
}

function guessAudioMime(name = '') {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map = { mp3: 'audio/mpeg', m4a: 'audio/mp4', alac: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', aiff: 'audio/aiff', aif: 'audio/aiff', ogg: 'audio/ogg', caf: 'audio/x-caf' };
  return map[ext] || 'audio/*';
}

async function normalizeAudioFile(file) {
  const buf = await file.arrayBuffer();
  return new Blob([buf], { type: file.type || guessAudioMime(file.name) });
}

function readAudioDuration(blob) {
  return new Promise((resolve) => {
    const tmp = new Audio();
    const u = URL.createObjectURL(blob);
    tmp.preload = 'metadata';
    tmp.onloadedmetadata = () => { const d = Number.isFinite(tmp.duration) ? tmp.duration : 0; URL.revokeObjectURL(u); resolve(d); };
    tmp.onerror = () => { URL.revokeObjectURL(u); resolve(0); };
    tmp.src = u;
  });
}

function decodeSynchsafe(bytes, offset) {
  return ((bytes[offset] & 0x7f) << 21) | ((bytes[offset + 1] & 0x7f) << 14) | ((bytes[offset + 2] & 0x7f) << 7) | (bytes[offset + 3] & 0x7f);
}

function decodeTextFrame(bytes) {
  if (!bytes.length) return '';
  const enc = bytes[0];
  try {
    if (enc === 0 || enc === 3) return new TextDecoder(enc === 3 ? 'utf-8' : 'latin1').decode(bytes.subarray(1)).replace(/\0/g, '').trim();
    return new TextDecoder('utf-16').decode(bytes.subarray(1)).replace(/\0/g, '').trim();
  } catch { return ''; }
}

async function extractBasicTags(file) {
  const out = { title: cleanTrackName(file.name), artist: '', coverBlob: null };
  try {
    const buf = await file.slice(0, 262144).arrayBuffer();
    const b = new Uint8Array(buf);
    if (b.length < 10 || b[0] !== 73 || b[1] !== 68 || b[2] !== 51) return out;
    const tagSize = decodeSynchsafe(b, 6);
    let pos = 10;
    const end = Math.min(b.length, 10 + tagSize);
    while (pos + 10 <= end) {
      const id = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]);
      const size = decodeSynchsafe(b, pos + 4);
      if (size <= 0 || pos + 10 + size > end) break;
      const frame = b.subarray(pos + 10, pos + 10 + size);
      if (id === 'TIT2') out.title = decodeTextFrame(frame) || out.title;
      if (id === 'TPE1') out.artist = decodeTextFrame(frame) || out.artist;
      if (id === 'APIC' && !out.coverBlob) {
        let p = 1;
        while (p < frame.length && frame[p] !== 0) p++;
        p += 2;
        while (p < frame.length && frame[p] !== 0) p++;
        p += 1;
        if (p < frame.length) out.coverBlob = new Blob([frame.subarray(p)], { type: 'image/jpeg' });
      }
      pos += 10 + size;
    }
  } catch {}
  return out;
}

async function blobToDataUrl(blob) {
  if (!blob) return DEF_COV;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : DEF_COV);
    reader.onerror = () => resolve(DEF_COV);
    reader.readAsDataURL(blob);
  });
}

function persistFavs() { localStorage.setItem('favTrackIds', JSON.stringify([...favIds])); }
function persistPlaylists() { localStorage.setItem('amPlaylists', JSON.stringify(playlists)); }

function syncAlbumMetaStorage(album) {
  if (!album) return;
  localStorage.setItem(`alb_${album.id}`, JSON.stringify({ title: album.title, artist: album.artist, releaseDate: album.releaseDate || '', isSingle: !!album.isSingle }));
}

function toggleFavId(id) {
  if (!id) return;
  if (favIds.has(id)) favIds.delete(id);
  else favIds.add(id);
  persistFavs();
  syncFavUI();
  syncAlbumFavBtn();
  if (curAlb) renderTracks();
}

function syncLockPositionState() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate || 1, position: Math.min(Math.max(0, audio.currentTime || 0), audio.duration) });
  } catch {}
}

function bindMediaSessionActions() {
  if (!('mediaSession' in navigator)) return;
  const safeSet = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch {} };
  safeSet('play', () => audio.play().catch(() => {}));
  safeSet('pause', () => audio.pause());
  safeSet('previoustrack', prevT);
  safeSet('nexttrack', () => nextT({ manual: true }));
  safeSet('seekto', (details) => {
    if (typeof details.seekTime === 'number' && Number.isFinite(audio.duration)) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, details.seekTime));
      syncLockPositionState();
    }
  });
  safeSet('togglefavorite', () => {
    const cur = queue[qIdx];
    if (cur) toggleFavId(cur.id);
  });
}

async function applyAlbumBackdropTint(blob) {
  const view = el('albumView');
  if (!blob) {
    view.style.setProperty('--album-bg-top', '#3b242c');
    view.style.setProperty('--album-bg', '#1e1418');
    setThemeColorMeta('#1e1418');
    return;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;
    let best = [76, 38, 46], bestScore = -1, sumR = 0, sumG = 0, sumB = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 128) continue;
      sumR += r; sumG += g; sumB += b; n++;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = (r + g + b) / 3;
      if (lum > 32 && lum < 235) {
        const score = sat * 1.6 + (1 - Math.abs(lum - 115) / 140);
        if (score > bestScore) { bestScore = score; best = [r, g, b]; }
      }
    }
    const mixR = best[0] * 0.68 + (n ? sumR / n : 80) * 0.32;
    const mixG = best[1] * 0.68 + (n ? sumG / n : 60) * 0.32;
    const mixB = best[2] * 0.68 + (n ? sumB / n : 55) * 0.32;
    const top = [Math.max(42, Math.min(130, Math.round(mixR * 0.62))), Math.max(30, Math.min(110, Math.round(mixG * 0.58))), Math.max(32, Math.min(115, Math.round(mixB * 0.58)))];
    const bg = [Math.max(24, Math.min(82, Math.round(mixR * 0.36))), Math.max(18, Math.min(72, Math.round(mixG * 0.34))), Math.max(20, Math.min(76, Math.round(mixB * 0.34)))];
    view.style.setProperty('--album-bg-top', `rgb(${top.join(',')})`);
    view.style.setProperty('--album-bg', `rgb(${bg.join(',')})`);
    setThemeColorMeta(`#${bg.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  } catch {
    view.style.setProperty('--album-bg-top', '#3b242c');
    view.style.setProperty('--album-bg', '#1e1418');
    setThemeColorMeta('#1e1418');
  } finally { URL.revokeObjectURL(url); }
}

function initDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open('AppleMusicDB', 2);
    req.onupgradeneeded = (e) => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('albums')) d.createObjectStore('albums', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('artists')) d.createObjectStore('artists', { keyPath: 'name' });
    };
    req.onsuccess = (e) => { db = e.target.result; res(db); };
    req.onerror = rej;
  });
}

const getAlbums = () => new Promise((res, rej) => {
  const req = db.transaction('albums', 'readonly').objectStore('albums').getAll();
  req.onsuccess = () => {
    const valid = (req.result || []).filter((a) => a && a.id && Array.isArray(a.tracks)).map((a) => ({
      ...a,
      tracks: a.tracks.filter((t) => t && t.id && t.audioBlob instanceof Blob),
    }));
    res(valid.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
  };
  req.onerror = rej;
});

const getArtists = () => new Promise((res, rej) => {
  const req = db.transaction('artists', 'readonly').objectStore('artists').getAll();
  req.onsuccess = () => {
    const map = new Map();
    (req.result || []).forEach((x) => { if (x && x.name) map.set(x.name, x.photoBlob || null); });
    res(map);
  };
  req.onerror = rej;
});

const saveArtistPhoto = (name, photoBlob) => new Promise((res, rej) => {
  const tx = db.transaction('artists', 'readwrite');
  tx.objectStore('artists').put({ name, photoBlob });
  tx.oncomplete = res; tx.onerror = rej;
});

const saveAlbum = (album) => new Promise((res, rej) => {
  const tx = db.transaction('albums', 'readwrite');
  tx.objectStore('albums').put(album);
  tx.oncomplete = () => { syncAlbumMetaStorage(album); res(); };
  tx.onerror = rej;
});

const delAlbum = (id) => new Promise((res, rej) => {
  const tx = db.transaction('albums', 'readwrite');
  tx.objectStore('albums').delete(id);
  tx.oncomplete = () => { localStorage.removeItem(`alb_${id}`); res(); };
  tx.onerror = rej;
});

function toPlayableTrack(album, t, idx) {
  return {
    id: t.id, title: t.title || t.name || 'Трек', artist: t.artist || album.artist || 'Неизвестный исполнитель',
    albumId: album.id, albumTitle: album.title, trackNo: t.trackNo || idx + 1, duration: t.duration || 0,
    audioBlob: t.audioBlob, coverBlob: album.coverBlob || null,
  };
}

function buildAlbumCard(a) {
  const url = makeListUrl(a.coverBlob);
  const card = document.createElement('div');
  card.className = 'album-card';
  const wrap = document.createElement('div');
  wrap.className = 'album-cover-wrap';
  const img = document.createElement('img');
  img.src = url; img.alt = '';
  wrap.appendChild(img);
  const t = document.createElement('div');
  t.className = 'album-title'; t.textContent = a.title;
  const ar = document.createElement('div');
  ar.className = 'album-artist'; ar.textContent = a.artist;
  card.append(wrap, t, ar);
  card.onclick = () => openAlbum(a.id);
  return card;
}

async function renderLib() {
  [albums, artistsMap] = await Promise.all([getAlbums(), getArtists()]);
  revokeUrls(listUrls);
  const grid = el('recentGrid');
  grid.innerHTML = '';
  el('emptyState').style.display = albums.length ? 'none' : 'block';
  albums.slice(0, 10).forEach((a) => grid.appendChild(buildAlbumCard(a)));
}

window.addEventListener('scroll', () => {
  const h = el('mainHeader');
  if (!h || el('listView').classList.contains('open') || el('albumView').classList.contains('open')) return;
  h.classList.toggle('scrolled-fade', window.scrollY > 28);
}, { passive: true });

async function openAlbum(id, highlightTrackId = null) {
  curAlb = albums.find((a) => a.id === id);
  if (!curAlb) return;
  pendingScrollTrackId = highlightTrackId;

  if (heroCovUrl && heroCovUrl !== DEF_COV) URL.revokeObjectURL(heroCovUrl);
  heroCovUrl = curAlb.coverBlob ? URL.createObjectURL(curAlb.coverBlob) : DEF_COV;

  const totalDur = (curAlb.tracks || []).reduce((acc, t) => acc + (t.duration || 0), 0);
  el('heroCover').src = heroCovUrl;
  el('heroTitle').textContent = curAlb.title;
  el('heroArtist').textContent = curAlb.artist;
  el('heroMeta').textContent = `${curAlb.isSingle ? 'Сингл' : 'Альбом'} · ${curAlb.tracks.length} треков` + (totalDur > 0 ? ` · ${fmt(totalDur)}` : '');

  const d = (curAlb.releaseDate || '').trim();
  const foot = el('albumFooterMeta');
  foot.innerHTML = '';
  const b1 = document.createElement('div'); b1.className = 'album-footer-badge'; b1.textContent = 'Lossless · Локальная медиатека'; foot.appendChild(b1);
  if (d) { const b2 = document.createElement('div'); b2.textContent = d; foot.appendChild(b2); }
  const b3 = document.createElement('div'); b3.textContent = `${curAlb.tracks.length} треков`; foot.appendChild(b3);
  const b4 = document.createElement('div'); b4.textContent = `℗ ${curAlb.artist}`; foot.appendChild(b4);

  syncAlbumFavBtn();
  await applyAlbumBackdropTint(curAlb.coverBlob || null);
  renderTracks();

  const view = el('albumView');
  view.scrollTop = 0;
  document.documentElement.classList.add('album-open');
  view.classList.add('open');

  if (pendingScrollTrackId) {
    const targetRow = view.querySelector(`[data-track-id="${CSS.escape(pendingScrollTrackId)}"]`);
    if (targetRow) {
      requestAnimationFrame(() => {
        targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
        targetRow.classList.add('highlight-flash');
        setTimeout(() => targetRow.classList.remove('highlight-flash'), 1200);
      });
    }
    pendingScrollTrackId = null;
  }
}

function closeAlbumView() {
  el('albumView').classList.remove('open');
  document.documentElement.classList.remove('album-open');
  if (heroCovUrl && heroCovUrl !== DEF_COV) { URL.revokeObjectURL(heroCovUrl); heroCovUrl = null; }
  setThemeColorMeta('#0b0b0d');
}

function syncAlbumFavBtn() {
  if (!curAlb) return;
  const active = favIds.has(`alb_${curAlb.id}`);
  el('albumFavBtn').classList.toggle('active', active);
  el('albumFavBtn').innerHTML = active ? SVG_STAR_FILL : SVG_STAR;
}

function positionAmPopover(anchorEl) {
  const pop = el('amPopover');
  pop.style.left = ''; pop.style.right = ''; pop.style.top = ''; pop.style.bottom = ''; pop.style.transform = '';
  if (!anchorEl) { pop.style.left = '50%'; pop.style.transform = 'translateX(-50%)'; pop.style.bottom = 'calc(var(--sb) + 24px)'; return; }
  const r = anchorEl.getBoundingClientRect();
  const popWidth = Math.min(330, window.innerWidth - 24);
  const left = Math.max(12, Math.min(window.innerWidth - popWidth - 12, r.right - popWidth));
  pop.style.width = `${popWidth}px`; pop.style.left = `${left}px`;
  if (r.bottom + 340 < window.innerHeight) pop.style.top = `${Math.round(r.bottom + 8)}px`;
  else pop.style.bottom = `${Math.max(16, Math.round(window.innerHeight - r.top + 8))}px`;
}

function addMenuRow(container, label, sub, opts = {}) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `am-menu-row${opts.danger ? ' danger' : ''}`;
  const main = document.createElement('div');
  main.textContent = label;
  btn.appendChild(main);
  if (sub) { const s = document.createElement('div'); s.className = 'am-menu-sub'; s.textContent = sub; btn.appendChild(s); }
  btn.onclick = opts.onClick;
  container.appendChild(btn);
}

function openAmMenu(target, anchorEl = null) {
  menuTarget = target;
  const isTrack = target.type === 'track';
  const favKey = isTrack ? target.track.id : `alb_${target.album.id}`;
  el('amMenuFavIcon').innerHTML = favIds.has(favKey) ? SVG_STAR_FILL : SVG_STAR;

  const rows = el('amMenuRows');
  rows.innerHTML = '';

  addMenuRow(rows, 'Добавить в плейлист', null, { onClick: handleAddToPlaylist });

  if (hasActiveQueue()) {
    addMenuRow(rows, 'Запустить после', target.album.title, {
      onClick: () => {
        const items = targetTracks();
        if (!items.length) return;
        nextQueue.unshift(...items);
        renderQueue();
        showToast('Добавлено в «Далее»');
        closeAmMenu();
      },
    });
    addMenuRow(rows, 'Добавить в конец очереди', null, {
      onClick: () => {
        const items = targetTracks();
        if (!items.length) return;
        queue.push(...items);
        renderQueue();
        showToast('Добавлено в конец очереди');
        closeAmMenu();
      },
    });
  } else if (!isTrack) {
    addMenuRow(rows, 'Воспроизвести', target.album.title, {
      onClick: () => {
        playList(target.album.tracks.map((t, i) => toPlayableTrack(target.album, t, i)), 0, false);
        closeAmMenu();
      },
    });
  }

  addMenuRow(rows, 'Перейти к альбому', null, {
    onClick: () => {
      const albId = target.album.id;
      const trackId = isTrack ? target.track.id : null;
      closeAmMenu();
      el('queueSheet').classList.remove('open');
      el('fullPlayer').classList.remove('open');
      syncBodyScrollLock();
      openAlbum(albId, trackId);
    },
  });

  if (!isTrack) {
    addMenuRow(rows, 'Редактировать альбом', null, {
      onClick: () => { const alb = target.album; closeAmMenu(); openEditAlbumModal(alb); },
    });
    addMenuRow(rows, 'Удалить из медиатеки', null, { danger: true, onClick: handleDeleteAlbum });
  }

  el('amMenuBackdrop').classList.add('open');
  syncBodyScrollLock();
  requestAnimationFrame(() => positionAmPopover(anchorEl));
}

function closeAmMenu() { el('amMenuBackdrop').classList.remove('open'); menuTarget = null; syncBodyScrollLock(); }
el('amMenuBackdrop').onclick = (e) => { if (e.target === el('amMenuBackdrop')) closeAmMenu(); };

el('amMenuFavBtn').onclick = () => {
  if (!menuTarget) return;
  const key = menuTarget.type === 'track' ? menuTarget.track.id : `alb_${menuTarget.album.id}`;
  toggleFavId(key);
  closeAmMenu();
};

el('amMenuShareBtn').onclick = async () => {
  if (!menuTarget) return;
  const text = menuTarget.type === 'track' ? `${menuTarget.track.title || menuTarget.track.name} — ${menuTarget.album.artist}` : `${menuTarget.album.title} — ${menuTarget.album.artist}`;
  if (navigator.share) await navigator.share({ title: text, text }).catch(() => {});
  else showToast(text);
  closeAmMenu();
};

function handleAddToPlaylist() {
  if (!menuTarget) return;
  const existingNames = playlists.map((p, i) => `${i + 1}. ${p.name}`).join('\n');
  const input = prompt(existingNames ? `Номер плейлиста или новое название:\n${existingNames}` : 'Название нового плейлиста:', playlists[0]?.name || 'Мой плейлист');
  if (!input) return;
  let pl = null;
  const idx = Number(input.trim()) - 1;
  if (Number.isInteger(idx) && idx >= 0 && idx < playlists.length) pl = playlists[idx];
  else {
    pl = playlists.find((p) => p.name.toLowerCase() === input.trim().toLowerCase());
    if (!pl) { pl = { id: String(Date.now()), name: input.trim(), trackIds: [] }; playlists.push(pl); }
  }
  const ids = menuTarget.type === 'track' ? [menuTarget.track.id] : menuTarget.album.tracks.map((t) => t.id);
  pl.trackIds = [...new Set([...pl.trackIds, ...ids])];
  persistPlaylists();
  showToast(`Добавлено в «${pl.name}»`);
  closeAmMenu();
}

function targetTracks() {
  if (!menuTarget) return [];
  if (menuTarget.type === 'track') return [toPlayableTrack(menuTarget.album, menuTarget.track, 0)];
  return menuTarget.album.tracks.map((t, i) => toPlayableTrack(menuTarget.album, t, i));
}

async function handleDeleteAlbum() {
  if (!menuTarget || menuTarget.type !== 'album') return;
  const alb = menuTarget.album;
  if (!confirm(`Удалить «${alb.title}» из медиатеки?`)) return;
  const removedIds = new Set((alb.tracks || []).map((t) => t.id));
  favIds.forEach((id) => { if (removedIds.has(id)) favIds.delete(id); });
  favIds.delete(`alb_${alb.id}`);
  persistFavs();
  playlists = playlists.map((p) => ({ ...p, trackIds: p.trackIds.filter((id) => !removedIds.has(id)) }));
  persistPlaylists();
  const playingRemoved = queue[qIdx] && removedIds.has(queue[qIdx].id);
  queue = queue.filter((t) => !removedIds.has(t.id));
  nextQueue = nextQueue.filter((t) => !removedIds.has(t.id));
  await delAlbum(alb.id);
  closeAmMenu(); closeAlbumView(); await renderLib();
  if (playingRemoved) {
    if (queue.length) playAt(Math.min(qIdx, queue.length - 1));
    else { audio.pause(); audio.removeAttribute('src'); qIdx = -1; el('miniDock').classList.remove('visible'); updUI(false); }
  }
  showToast('Удалено из медиатеки');
}

function renderTracks() {
  const list = el('trackList');
  list.innerHTML = '';
  if (!curAlb) return;
  curAlb.tracks.forEach((t, i) => {
    const title = t.title || t.name || 'Трек';
    const isPlaying = queue[qIdx] && queue[qIdx].id === t.id;
    const isFav = favIds.has(t.id);
    const row = document.createElement('div');
    row.className = `track-item${isPlaying ? ' playing' : ''}`;
    row.dataset.trackId = t.id;

    const num = document.createElement('div');
    num.className = 'track-num';
    if (isPlaying) {
      const eq = document.createElement('span');
      eq.className = `eq-bars${audio.paused ? ' paused' : ''}`;
      eq.innerHTML = '<i></i><i></i><i></i>';
      num.appendChild(eq);
    } else num.textContent = String(i + 1);

    const info = document.createElement('div');
    info.className = 'track-info';
    const nameEl = document.createElement('div');
    nameEl.className = 'track-name';
    nameEl.textContent = title;
    info.appendChild(nameEl);

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button'; moreBtn.className = 'icon-sm'; moreBtn.innerHTML = SVG_MORE_DOTS;
    moreBtn.onclick = (e) => { e.stopPropagation(); openAmMenu({ type: 'track', album: curAlb, track: t }, e.currentTarget); };

    row.append(num, info);
    if (isFav) { const star = document.createElement('span'); star.className = 'icon-sm fav'; star.innerHTML = SVG_STAR_FILL; row.appendChild(star); }
    if (t.duration) { const dur = document.createElement('span'); dur.className = 'track-dur'; dur.textContent = fmt(t.duration); row.appendChild(dur); }
    row.appendChild(moreBtn);
    row.onclick = () => playList(curAlb.tracks.map((x, idx) => toPlayableTrack(curAlb, x, idx)), i, false);
    list.appendChild(row);
  });
}

function playList(items, startIdx = 0, shuffle = false) {
  if (!items.length) return;
  queue = items.slice();
  nextQueue = [];
  if (shuffle) {
    const picked = items[startIdx] || items[0];
    const rest = items.filter((_, i) => i !== startIdx);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    queue = [picked, ...rest];
    startIdx = 0;
  }
  playAt(startIdx);
}

async function playAt(idx) {
  if (idx < 0 || idx >= queue.length) return;
  qIdx = idx;
  const token = ++playToken;
  endedLock = false;
  const t = queue[qIdx];

  if (audUrl) URL.revokeObjectURL(audUrl);
  if (covUrl && covUrl !== DEF_COV) URL.revokeObjectURL(covUrl);
  audUrl = URL.createObjectURL(t.audioBlob);
  covUrl = t.coverBlob ? URL.createObjectURL(t.coverBlob) : DEF_COV;

  audio.src = audUrl;
  audio.play().catch((err) => {
    if (token !== playToken || err?.name === 'AbortError') return;
    showToast('Не удалось воспроизвести трек');
  });

  el('miniDock').classList.add('visible');
  el('miniCover').src = covUrl; el('miniTitle').textContent = t.title; el('miniArtist').textContent = `${t.artist} — ${t.albumTitle}`;
  el('fullCover').src = covUrl; el('playerBg').style.backgroundImage = `url("${covUrl}")`;
  el('fullTrackTitle').textContent = t.title; el('fullArtistName').textContent = `${t.artist} — ${t.albumTitle}`;

  syncFavUI(); updUI(true);
  if (curAlb) renderTracks();
  renderQueue();

  if ('mediaSession' in navigator) {
    const artSrc = await blobToDataUrl(t.coverBlob);
    if (token !== playToken) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.albumTitle, artwork: [{ src: artSrc, sizes: '512x512', type: 'image/jpeg' }] });
    navigator.mediaSession.playbackState = 'playing';
    bindMediaSessionActions();
    syncLockPositionState();
  }
}

function updUI(playing) {
  el('miniPlayBtn').innerHTML = playing ? SVG_PAUSE_SM : SVG_PLAY_SM;
  el('playPauseBtn').innerHTML = playing ? SVG_PAUSE_LG : SVG_PLAY_LG;
  el('fullCoverWrap').classList.toggle('paused', !playing);
  document.querySelectorAll('.eq-bars').forEach((eq) => eq.classList.toggle('paused', !playing));
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

function syncFavUI() {
  const cur = queue[qIdx];
  const active = !!(cur && favIds.has(cur.id));
  el('fullFavBtn').classList.toggle('active', active);
  el('fullFavBtn').innerHTML = active ? SVG_STAR_FILL : SVG_STAR;
}

function renderQueue() {
  const cur = queue[qIdx];
  el('queueCurrentTitle').textContent = cur ? cur.title : 'Очередь пуста';
  el('queueCurrentArtist').textContent = cur ? `${cur.artist} — ${cur.albumTitle}` : '';
  el('qRepeatBtn').classList.toggle('active', repeatMode !== 'off');
  el('qRepeatBtn').textContent = repeatMode === 'one' ? 'Повтор 1' : repeatMode === 'all' ? 'Повтор все' : 'Повтор';
  el('qInfinityBtn').classList.toggle('active', infinityQueue);

  const nextEl = el('queueNextList'); nextEl.innerHTML = '';
  nextQueue.forEach((t, i) => {
    const row = document.createElement('div'); row.className = 'queue-row';
    const info = document.createElement('div'); info.className = 'track-info';
    info.innerHTML = `<div class="track-name"></div><div class="track-sub"></div>`;
    info.children[0].textContent = t.title; info.children[1].textContent = t.artist;
    const del = document.createElement('button'); del.type = 'button'; del.className = 'queue-del-btn'; del.textContent = '✕';
    del.onclick = (e) => { e.stopPropagation(); nextQueue.splice(i, 1); renderQueue(); };
    row.append(info, del);
    row.onclick = () => { const picked = nextQueue.splice(i, 1)[0]; queue.splice(qIdx + 1, 0, picked); playAt(qIdx + 1); };
    nextEl.appendChild(row);
  });

  const restEl = el('queueRestList'); restEl.innerHTML = '';
  queue.forEach((t, i) => {
    const row = document.createElement('div'); row.className = `queue-row${i === qIdx ? ' active' : ''}`;
    const info = document.createElement('div'); info.className = 'track-info';
    info.innerHTML = `<div class="track-name"></div><div class="track-sub"></div>`;
    info.children[0].textContent = t.title; info.children[1].textContent = t.artist;
    row.appendChild(info);
    row.onclick = () => playAt(i);
    restEl.appendChild(row);
  });
}

function openSection(section, query = '') {
  curSection = section;
  revokeUrls(listUrls);
  const content = el('listViewContent'); content.innerHTML = '';
  const actionBtn = el('listActionBtn'); actionBtn.style.display = 'none';
  const searchWrap = el('searchWrap');
  const q = query.trim().toLowerCase();

  if (section === 'playlists') {
    searchWrap.style.display = 'none';
    el('listViewTitle').textContent = 'Плейлисты';
    actionBtn.textContent = '+ Плейлист'; actionBtn.style.display = 'inline-flex'; actionBtn.onclick = createPlaylistPrompt;
    if (!playlists.length) content.innerHTML = '<div class="empty-txt">Плейлистов пока нет</div>';
    playlists.forEach((pl) => {
      const row = document.createElement('div'); row.className = 'artist-row';
      const title = document.createElement('div'); title.className = 'artist-name-wrap'; title.textContent = `${pl.name} · ${pl.trackIds.length} треков`;
      const ren = document.createElement('button'); ren.type = 'button'; ren.className = 'artist-photo-btn'; ren.textContent = 'Переименовать';
      const del = document.createElement('button'); del.type = 'button'; del.className = 'artist-photo-btn'; del.textContent = '✕';
      ren.onclick = (e) => { e.stopPropagation(); const name = prompt('Новое название:', pl.name); if (name && name.trim()) { pl.name = name.trim(); persistPlaylists(); openSection('playlists'); } };
      del.onclick = (e) => { e.stopPropagation(); if (confirm(`Удалить плейлист «${pl.name}»?`)) { playlists = playlists.filter((p) => p.id !== pl.id); persistPlaylists(); openSection('playlists'); } };
      row.append(title, ren, del);
      row.onclick = () => {
        const items = [];
        albums.forEach((a) => a.tracks.forEach((t, idx) => { if (pl.trackIds.includes(t.id)) items.push(toPlayableTrack(a, t, idx)); }));
        if (items.length) playList(items, 0, false); else showToast('Плейлист пуст');
      };
      content.appendChild(row);
    });
  } else if (section === 'albums') {
    searchWrap.style.display = 'flex';
    el('listViewTitle').textContent = 'Альбомы';
    const filtered = q ? albums.filter((a) => `${a.title} ${a.artist}`.toLowerCase().includes(q)) : albums;
    const grid = document.createElement('div'); grid.className = 'albums-grid';
    filtered.forEach((a) => grid.appendChild(buildAlbumCard(a)));
    content.appendChild(grid);
  } else if (section === 'artists') {
    searchWrap.style.display = 'none';
    el('listViewTitle').textContent = 'Артисты';
    const map = new Map();
    albums.forEach((a) => { const prev = map.get(a.artist) || { album: a, albumsCount: 0, tracksCount: 0 }; prev.albumsCount += 1; prev.tracksCount += (a.tracks || []).length; map.set(a.artist, prev); });
    if (!map.size) content.innerHTML = '<div class="empty-txt">Артистов пока нет</div>';
    map.forEach((info, artist) => {
      const url = makeListUrl(artistsMap.get(artist) || info.album.coverBlob || null);
      const row = document.createElement('div'); row.className = 'artist-row';
      row.innerHTML = `<img class="artist-ava" src="${url}" alt="" /><div class="artist-name-wrap"><div></div><div class="track-sub"></div></div><button class="artist-photo-btn" type="button">Фото</button>`;
      row.children[1].children[0].textContent = artist;
      row.children[1].children[1].textContent = `${info.albumsCount} рел. · ${info.tracksCount} тр.`;
      row.onclick = () => openAlbum(info.album.id);
      row.querySelector('.artist-photo-btn').onclick = (e) => { e.stopPropagation(); editingArtistName = artist; el('artistPhotoInput').value = ''; el('artistPhotoInput').click(); };
      content.appendChild(row);
    });
  } else {
    const isFavs = section === 'favs';
    searchWrap.style.display = isFavs ? 'none' : 'flex';
    el('listViewTitle').textContent = isFavs ? 'Избранное' : 'Песни';
    const all = [];
    albums.forEach((a) => a.tracks.forEach((t, idx) => all.push(toPlayableTrack(a, t, idx))));
    let items = isFavs ? all.filter((t) => favIds.has(t.id)) : all;
    if (!isFavs && q) items = items.filter((t) => `${t.title} ${t.artist} ${t.albumTitle}`.toLowerCase().includes(q));
    if (items.length) { actionBtn.textContent = 'Перемешать'; actionBtn.style.display = 'inline-flex'; actionBtn.onclick = () => playList(items, 0, true); }
    if (!items.length) content.innerHTML = '<div class="empty-txt">Здесь пока пусто</div>';
    else {
      const wrap = document.createElement('div'); wrap.className = 'track-list';
      items.forEach((t, i) => {
        const url = makeListUrl(t.coverBlob);
        const row = document.createElement('div'); row.className = `track-item${queue[qIdx]?.id === t.id ? ' playing' : ''}`;
        row.innerHTML = `<div class="track-num">${i + 1}</div><img class="track-thumb" src="${url}" alt="" /><div class="track-info"><div class="track-name"></div><div class="track-sub"></div></div>`;
        row.children[2].children[0].textContent = t.title;
        row.children[2].children[1].textContent = `${t.artist} · ${t.albumTitle}`;
        row.onclick = () => playList(items, i, false);
        wrap.appendChild(row);
      });
      content.appendChild(wrap);
    }
  }

  el('mainHeader').classList.remove('scrolled-fade');
  el('listView').classList.add('open');
}

el('listSearchInput').oninput = (e) => { if (curSection) openSection(curSection, e.target.value); };
el('searchClearBtn').onclick = () => { el('listSearchInput').value = ''; if (curSection) openSection(curSection, ''); };

function createPlaylistPrompt() {
  const name = prompt('Название плейлиста:');
  if (!name || !name.trim()) return;
  playlists.push({ id: String(Date.now()), name: name.trim(), trackIds: [] });
  persistPlaylists(); openSection('playlists');
}

el('artistPhotoInput').onchange = async () => {
  const file = el('artistPhotoInput').files[0];
  if (!file || !editingArtistName) return;
  await saveArtistPhoto(editingArtistName, file);
  artistsMap = await getArtists(); editingArtistName = null; openSection('artists');
};

function moveDraftTrack(fromIdx, toIdx) {
  if (toIdx < 0 || toIdx >= draftTracks.length || fromIdx === toIdx) return;
  const [moved] = draftTracks.splice(fromIdx, 1); draftTracks.splice(toIdx, 0, moved); renderDraftTracks();
}

function renderDraftTracks() {
  const wrap = el('draftTracksWrap'), list = el('draftTracksList');
  if (!draftTracks.length) { wrap.style.display = 'none'; list.innerHTML = ''; return; }
  wrap.style.display = 'block'; list.innerHTML = '';
  draftTracks.forEach((item, idx) => {
    const row = document.createElement('div'); row.className = 'draft-track-row';
    row.innerHTML = `<span class="draft-num">${idx + 1}</span><input class="draft-title-input" type="text" /><button class="draft-move-btn" type="button">↑</button><button class="draft-move-btn" type="button">↓</button><button class="draft-move-btn" type="button">✕</button>`;
    const inp = row.querySelector('.draft-title-input'); inp.value = item.title; inp.oninput = (e) => { item.title = e.target.value; };
    const [up, down, del] = row.querySelectorAll('.draft-move-btn');
    up.onclick = () => moveDraftTrack(idx, idx - 1);
    down.onclick = () => moveDraftTrack(idx, idx + 1);
    del.onclick = () => { draftTracks.splice(idx, 1); renderDraftTracks(); };
    list.appendChild(row);
  });
}

const toggle = () => { if (!audio.src) return; if (audio.paused) audio.play().catch(() => {}); else audio.pause(); };

function nextT({ manual = false } = {}) {
  if (!manual && repeatMode === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
  if (nextQueue.length) { const nextItem = nextQueue.shift(); queue.splice(qIdx + 1, 0, nextItem); return playAt(qIdx + 1); }
  if (qIdx + 1 < queue.length) return playAt(qIdx + 1);
  if (repeatMode === 'all' && queue.length) return playAt(0);
  if (infinityQueue && albums.length) {
    const recentIds = new Set(queue.slice(Math.max(0, qIdx - 3), qIdx + 1).map((t) => t.id));
    const all = albums.flatMap((a) => a.tracks.map((t, i) => toPlayableTrack(a, t, i)));
    const pool = all.filter((t) => !recentIds.has(t.id));
    const src = pool.length ? pool : all;
    if (src.length) { queue.push(src[Math.floor(Math.random() * src.length)]); return playAt(queue.length - 1); }
  }
}

const prevT = () => { if (audio.currentTime > 3) audio.currentTime = 0; else if (qIdx > 0) playAt(qIdx - 1); };

audio.onloadedmetadata = syncLockPositionState;
audio.onseeked = syncLockPositionState;
audio.onplay = () => { endedLock = false; updUI(true); syncLockPositionState(); };
audio.onpause = () => { updUI(false); syncLockPositionState(); };
audio.onended = () => { if (endedLock) return; endedLock = true; nextT({ manual: false }); };
audio.onerror = () => { showToast('Битый или неподдерживаемый файл'); if (qIdx + 1 < queue.length) setTimeout(() => nextT({ manual: true }), 350); };

audio.ontimeupdate = () => {
  if (!audio.duration || isSeeking) return;
  const pct = (audio.currentTime / audio.duration) * 100;
  el('seekBar').value = pct; el('miniProgressFill').style.width = `${pct}%`;
  el('currentTime').textContent = fmt(audio.currentTime); el('remainingTime').textContent = '-' + fmt(audio.duration - audio.currentTime);
};

el('seekBar').onpointerdown = () => { isSeeking = true; el('seekBar').classList.add('scrubbing'); };
el('seekBar').onpointerup = () => { isSeeking = false; el('seekBar').classList.remove('scrubbing'); syncLockPositionState(); };
el('seekBar').oninput = (e) => {
  if (!audio.duration) return;
  const targetTime = (Number(e.target.value) / 100) * audio.duration;
  el('currentTime').textContent = fmt(targetTime); el('remainingTime').textContent = '-' + fmt(audio.duration - targetTime);
  audio.currentTime = targetTime;
};
el('volumeBar').oninput = (e) => { audio.volume = Math.max(0, Math.min(1, Number(e.target.value))); };

const syncOnReturn = () => {
  if (!audio.src) return;
  syncLockPositionState(); updUI(!audio.paused); syncFavUI();
  if (!audio.paused && Number.isFinite(audio.duration) && audio.currentTime >= audio.duration - 0.35) nextT({ manual: false });
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncOnReturn(); });
window.addEventListener('pageshow', syncOnReturn);

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (el('amMenuBackdrop').classList.contains('open')) return closeAmMenu();
  if (el('addModal').classList.contains('open')) return closeAddModal();
  if (el('queueSheet').classList.contains('open')) return el('queueSheet').classList.remove('open');
  if (el('fullPlayer').classList.contains('open')) { el('fullPlayer').classList.remove('open'); return syncBodyScrollLock(); }
  if (el('albumView').classList.contains('open')) return closeAlbumView();
  if (el('listView').classList.contains('open')) return el('listView').classList.remove('open');
});

el('miniPlayBtn').onclick = (e) => { e.stopPropagation(); toggle(); };
el('miniNextBtn').onclick = (e) => { e.stopPropagation(); nextT({ manual: true }); };
el('playPauseBtn').onclick = toggle;
el('nextBtn').onclick = () => nextT({ manual: true });
el('prevBtn').onclick = prevT;
el('fullFavBtn').onclick = () => { const cur = queue[qIdx]; if (cur) toggleFavId(cur.id); };
el('fullMoreBtn').onclick = (e) => {
  const cur = queue[qIdx]; if (!cur) return;
  const alb = albums.find((a) => a.id === cur.albumId) || { id: cur.albumId, title: cur.albumTitle, artist: cur.artist, tracks: [cur] };
  openAmMenu({ type: 'track', album: alb, track: cur }, e.currentTarget);
};

el('openQueueBtn').onclick = () => { renderQueue(); el('queueSheet').classList.add('open'); };
el('closeQueueBtn').onclick = () => el('queueSheet').classList.remove('open');
el('qShuffleBtn').onclick = () => {
  if (queue.length <= 1) return;
  const cur = queue[qIdx], rest = queue.filter((_, i) => i !== qIdx);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  queue = [cur, ...rest]; qIdx = 0; renderQueue();
};
el('qRepeatBtn').onclick = () => { repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off'; renderQueue(); };
el('qInfinityBtn').onclick = () => { infinityQueue = !infinityQueue; renderQueue(); };
el('clearQueueBtn').onclick = () => { nextQueue = []; queue = queue[qIdx] ? [queue[qIdx]] : []; qIdx = queue.length ? 0 : -1; renderQueue(); };
el('addSongsToQueueBtn').onclick = () => {
  const all = albums.flatMap((a) => a.tracks.map((t, i) => toPlayableTrack(a, t, i)));
  if (!all.length) return;
  queue.push(all[Math.floor(Math.random() * all.length)]); renderQueue();
};

const fullPlayer = el('fullPlayer');
let fpStartY = 0, fpStartX = 0, fpDeltaY = 0, fpDragging = false;
fullPlayer.addEventListener('touchstart', (e) => {
  if (!fullPlayer.classList.contains('open') || el('queueSheet').classList.contains('open')) return;
  if (e.target.closest('input[type="range"], button')) return;
  fpStartY = e.touches[0].clientY; fpStartX = e.touches[0].clientX; fpDeltaY = 0; fpDragging = true;
  fullPlayer.style.transition = 'none';
}, { passive: true });
fullPlayer.addEventListener('touchmove', (e) => {
  if (!fpDragging) return;
  const dy = e.touches[0].clientY - fpStartY, dx = e.touches[0].clientX - fpStartX;
  if (Math.abs(dx) > Math.abs(dy) * 1.4 && dy < 20) return;
  fpDeltaY = Math.max(0, dy);
  fullPlayer.style.transform = `translateY(${fpDeltaY}px)`;
}, { passive: true });
fullPlayer.addEventListener('touchend', () => {
  if (!fpDragging) return;
  fpDragging = false; fullPlayer.style.transition = '';
  if (fpDeltaY > 120) { fullPlayer.classList.remove('open'); syncBodyScrollLock(); }
  fullPlayer.style.transform = ''; fpDeltaY = 0;
});

el('miniPlayer').onclick = () => { el('fullPlayer').classList.add('open'); syncBodyScrollLock(); };
el('closeFullPlayerBtn').onclick = () => { el('queueSheet').classList.remove('open'); el('fullPlayer').classList.remove('open'); syncBodyScrollLock(); };
el('closeAlbumViewBtn').onclick = closeAlbumView;
el('closeListViewBtn').onclick = () => { el('listSearchInput').value = ''; el('listView').classList.remove('open'); };

el('playAlbumBtn').onclick = () => curAlb && playList(curAlb.tracks.map((x, i) => toPlayableTrack(curAlb, x, i)), 0, false);
el('shuffleAlbumBtn').onclick = () => curAlb && playList(curAlb.tracks.map((x, i) => toPlayableTrack(curAlb, x, i)), 0, true);
el('albumFavBtn').onclick = () => { if (curAlb) toggleFavId(`alb_${curAlb.id}`); };
el('albumMoreBtn').onclick = (e) => curAlb && openAmMenu({ type: 'album', album: curAlb }, e.currentTarget);

el('moreMenuBtn').onclick = (e) => { e.stopPropagation(); el('topDropdown').classList.toggle('open'); };
document.body.onclick = () => el('topDropdown').classList.remove('open');
el('navPlaylists').onclick = () => openSection('playlists');
el('navArtists').onclick = () => openSection('artists');
el('navAlbums').onclick = () => openSection('albums');
el('navSongs').onclick = () => openSection('songs');
el('navFavs').onclick = () => openSection('favs');
el('createPlaylistTopBtn').onclick = () => { el('topDropdown').classList.remove('open'); createPlaylistPrompt(); };

el('exportBackupBtn').onclick = () => {
  el('topDropdown').classList.remove('open');
  const payload = {
    version: 32, exportedAt: new Date().toISOString(),
    favTrackIds: [...favIds], playlists,
    albums: albums.map((a) => ({ id: a.id, title: a.title, artist: a.artist, releaseDate: a.releaseDate || '', isSingle: !!a.isSingle, tracks: a.tracks.map((t) => ({ id: t.id, title: t.title, trackNo: t.trackNo, duration: t.duration })) })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'apple-music-backup.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Бэкап экспортирован');
};

el('importBackupBtn').onclick = () => { el('topDropdown').classList.remove('open'); el('backupFileInput').value = ''; el('backupFileInput').click(); };
el('backupFileInput').onchange = async () => {
  const f = el('backupFileInput').files[0]; if (!f) return;
  const data = safeParseJSON(await f.text(), null);
  if (!data || typeof data !== 'object') return showToast('Некорректный JSON');
  if (Array.isArray(data.favTrackIds)) { favIds = new Set(data.favTrackIds.filter((x) => typeof x === 'string')); persistFavs(); }
  if (Array.isArray(data.playlists)) { playlists = data.playlists.filter((p) => p && typeof p.name === 'string'); persistPlaylists(); }
  showToast('Списки и избранное импортированы');
};

el('storageInfoBtn').onclick = async () => {
  el('topDropdown').classList.remove('open');
  if (navigator.storage?.estimate) {
    const est = await navigator.storage.estimate();
    const usedMb = ((est.usage || 0) / 1048576).toFixed(1);
    const quotaMb = ((est.quota || 0) / 1048576).toFixed(0);
    showToast(`Занято ~${usedMb} МБ из ${quotaMb} МБ`);
  } else showToast('Квота недоступна в браузере');
};

function resetModalState() {
  editingAlbumObj = null; draftTracks = []; modalCoverBlob = null;
  if (modalPreviewUrl) { URL.revokeObjectURL(modalPreviewUrl); modalPreviewUrl = null; }
  el('coverPreview').style.display = 'none'; el('saveStatus').style.display = 'none'; renderDraftTracks();
  ['albumNameInput', 'artistNameInput', 'albumDateInput', 'coverInput', 'tracksInput'].forEach((id) => (el(id).value = ''));
  el('isSingleCheck').checked = false; el('coverLabel').textContent = 'Выбрать картинку'; el('tracksLabel').textContent = 'Выбрать треки (MP3, M4A, WAV, FLAC)';
}

function openAddModal(mode) {
  resetModalState(); addMode = mode; el('topDropdown').classList.remove('open');
  el('modalTitle').textContent = mode === 'song' ? 'Добавить песню' : 'Новый альбом / сингл';
  el('albumNameField').style.display = mode === 'song' ? 'none' : 'block';
  el('albumDateField').style.display = mode === 'song' ? 'none' : 'block';
  el('singleToggleRow').style.display = mode === 'song' ? 'none' : 'flex';
  el('tracksField').style.display = 'block';
  el('tracksFieldLabel').textContent = mode === 'song' ? 'Аудиофайл' : 'Аудиофайлы (весь альбом)';
  el('addModal').classList.add('open'); syncBodyScrollLock();
}

function openEditAlbumModal(alb) {
  resetModalState(); addMode = 'edit'; editingAlbumObj = alb;
  el('modalTitle').textContent = 'Редактировать альбом';
  el('albumNameField').style.display = 'block'; el('albumDateField').style.display = 'block'; el('singleToggleRow').style.display = 'flex'; el('tracksField').style.display = 'none';
  el('albumNameInput').value = alb.title || ''; el('artistNameInput').value = alb.artist || ''; el('albumDateInput').value = alb.releaseDate || ''; el('isSingleCheck').checked = !!alb.isSingle;
  modalCoverBlob = alb.coverBlob || null;
  if (modalCoverBlob) { modalPreviewUrl = URL.createObjectURL(modalCoverBlob); el('coverPreview').src = modalPreviewUrl; el('coverPreview').style.display = 'block'; }
  el('addModal').classList.add('open'); syncBodyScrollLock();
}

function closeAddModal() { el('addModal').classList.remove('open'); syncBodyScrollLock(); }
el('openAddAlbumBtn').onclick = () => openAddModal('album');
el('openAddSongBtn').onclick = () => openAddModal('song');
el('emptyAddBtn').onclick = () => openAddModal('album');
el('closeModalBtn').onclick = closeAddModal;

el('coverInput').onchange = () => {
  const f = el('coverInput').files[0]; if (!f) return;
  modalCoverBlob = f;
  if (modalPreviewUrl) URL.revokeObjectURL(modalPreviewUrl);
  modalPreviewUrl = URL.createObjectURL(f); el('coverPreview').src = modalPreviewUrl; el('coverPreview').style.display = 'block'; el('coverLabel').textContent = `✓ ${f.name}`;
};

el('tracksInput').onchange = async () => {
  const files = Array.from(el('tracksInput').files || []); if (!files.length) return;
  el('tracksLabel').textContent = `✓ Выбрано файлов: ${files.length}`;
  draftTracks = await Promise.all(files.map(async (f, i) => {
    const tags = await extractBasicTags(f);
    if (!el('artistNameInput').value.trim() && tags.artist) el('artistNameInput').value = tags.artist;
    if (!modalCoverBlob && tags.coverBlob) { modalCoverBlob = tags.coverBlob; modalPreviewUrl = URL.createObjectURL(modalCoverBlob); el('coverPreview').src = modalPreviewUrl; el('coverPreview').style.display = 'block'; }
    const audioBlob = await normalizeAudioFile(f);
    const duration = await readAudioDuration(audioBlob);
    return { id: `${Date.now()}_${i}`, title: tags.title, duration, audioBlob };
  }));
  renderDraftTracks();
};

el('saveAlbumBtn').onclick = async () => {
  const btn = el('saveAlbumBtn'), status = el('saveStatus');
  btn.disabled = true; status.style.display = 'block'; status.textContent = 'Сохранение в IndexedDB...';
  try {
    if (addMode === 'edit' && editingAlbumObj) {
      const updated = { ...editingAlbumObj, title: el('albumNameInput').value.trim() || 'Без названия', artist: el('artistNameInput').value.trim() || 'Неизвестный исполнитель', releaseDate: el('albumDateInput').value.trim(), isSingle: el('isSingleCheck').checked, coverBlob: modalCoverBlob };
      await saveAlbum(updated); closeAddModal(); await renderLib();
      if (curAlb && curAlb.id === updated.id) openAlbum(updated.id);
      showToast('Альбом обновлён'); return;
    }
    if (!draftTracks.length) return showToast('Выбери хотя бы один аудиофайл');
    const isSingle = addMode === 'song' || el('isSingleCheck').checked;
    const albumId = String(Date.now());
    const artist = el('artistNameInput').value.trim() || 'Неизвестный исполнитель';
    const title = addMode === 'song' ? 'Синглы' : (el('albumNameInput').value.trim() || 'Без названия');
    const tracks = draftTracks.map((t, i) => ({ id: `${albumId}_${i}`, title: (t.title || 'Трек').trim(), artist, albumId, trackNo: i + 1, duration: t.duration || 0, audioBlob: t.audioBlob }));
    await saveAlbum({ id: albumId, title, artist, releaseDate: addMode === 'song' ? '' : el('albumDateInput').value.trim(), coverBlob: modalCoverBlob, tracks, isSingle, createdAt: Date.now() });
    closeAddModal(); await renderLib(); showToast('Сохранено в медиатеку');
  } catch (err) {
    status.textContent = err?.name === 'QuotaExceededError' ? 'Не хватает места в хранилище устройства' : 'Ошибка сохранения';
    showToast('Ошибка при сохранении');
  } finally { btn.disabled = false; }
};

updUI(false);
initDB().then(renderLib);
