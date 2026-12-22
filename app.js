if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  navigator.serviceWorker.register('./sw.js?v=28').catch(() => {});
}

const DEF_COV =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 300'%3E%3Crect width='300' height='300' fill='%232c2c2e'/%3E%3Cpath fill='%238e8e93' d='M195 75l-82 18c-5 1-8 5-8 10v81c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22v-78l72-15v58c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22V84c0-6-5-10-10-9z'/%3E%3C/svg%3E";

const SVG_PLAY_SM = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE_SM = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const SVG_PLAY_LG = '<svg width="42" height="42" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE_LG = '<svg width="42" height="42" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const SVG_STAR = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const SVG_STAR_FILL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const SVG_DOWN_BADGE = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';
const SVG_MORE_DOTS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>';

let db = null;
let albums = [];
let artistsMap = new Map();
let playlists = JSON.parse(localStorage.getItem('amPlaylists') || '[]');
let editingArtistName = null;
let curAlb = null;
let menuTarget = null;
let queue = [];
let qIdx = -1;
let repeatMode = 'off';
let infinityQueue = false;
let addMode = 'album';
let draftFiles = [];
let dragIdx = null;
let covUrl = null;
let audUrl = null;
let favIds = new Set(JSON.parse(localStorage.getItem('favTrackIds') || '[]'));
let bgWatchTimer = null;

const el = (id) => document.getElementById(id);
const audio = el('audio');
const fmt = (s) => (!isFinite(s) ? '0:00' : `${Math.floor(s / 60)}:${Math.floor(s % 60) < 10 ? '0' : ''}${Math.floor(s % 60)}`);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const cleanTrackName = (filename = '') => filename.replace(/\.[^/.]+$/, '').replace(/^\d+[\s._-]+/, '');

function setThemeColorMeta(hex) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', hex);
}

function guessAudioMime(name = '') {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map = { mp3: 'audio/mpeg', m4a: 'audio/mp4', alac: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', aiff: 'audio/aiff', aif: 'audio/aiff', ogg: 'audio/ogg', caf: 'audio/x-caf' };
  return map[ext] || 'audio/*';
}

async function normalizeAudioFile(file) {
  return new Blob([await file.arrayBuffer()], { type: file.type || guessAudioMime(file.name) });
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

function syncLockPositionState() {
  if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
  if (!isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate || 1,
      position: Math.min(audio.currentTime || 0, audio.duration),
    });
  } catch {}
}

function bindMediaSessionActions() {
  if (!('mediaSession' in navigator)) return;
  const safeSet = (action, fn) => {
    try { navigator.mediaSession.setActionHandler(action, fn); } catch {}
  };
  safeSet('play', () => audio.play().catch(() => {}));
  safeSet('pause', () => audio.pause());
  safeSet('previoustrack', prevT);
  safeSet('nexttrack', nextT);
  safeSet('seekto', (details) => {
    if (typeof details.seekTime === 'number' && isFinite(audio.duration)) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, details.seekTime));
      syncLockPositionState();
    }
  });
  safeSet('togglefavorite', () => {
    const cur = queue[qIdx];
    if (!cur) return;
    if (favIds.has(cur.id)) favIds.delete(cur.id); else favIds.add(cur.id);
    localStorage.setItem('favTrackIds', JSON.stringify([...favIds]));
    syncFavUI();
    if (curAlb) renderTracks();
  });
}

async function applyAlbumBackdropTint(blob) {
  const view = el('albumView');
  if (!blob) {
    view.style.setProperty('--album-bg-top', '#4c2530');
    view.style.setProperty('--album-bg', '#29151b');
    setThemeColorMeta('#29151b');
    return;
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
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
    view.style.setProperty('--album-bg-top', '#4c2530');
    view.style.setProperty('--album-bg', '#29151b');
    setThemeColorMeta('#29151b');
  } finally {
    URL.revokeObjectURL(url);
  }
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
  req.onsuccess = () => res(req.result.sort((a, b) => b.createdAt - a.createdAt));
  req.onerror = rej;
});

const getArtists = () => new Promise((res, rej) => {
  const req = db.transaction('artists', 'readonly').objectStore('artists').getAll();
  req.onsuccess = () => {
    const map = new Map();
    req.result.forEach((x) => map.set(x.name, x.photoBlob || null));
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
  tx.oncomplete = res; tx.onerror = rej;
});

const delAlbum = (id) => new Promise((res, rej) => {
  const tx = db.transaction('albums', 'readwrite');
  tx.objectStore('albums').delete(id);
  tx.oncomplete = res; tx.onerror = rej;
});

async function renderLib() {
  [albums, artistsMap] = await Promise.all([getAlbums(), getArtists()]);
  const grid = el('recentGrid');
  grid.innerHTML = '';
  el('emptyState').style.display = albums.length ? 'none' : 'block';
  albums.forEach((a) => {
    const url = a.coverBlob ? URL.createObjectURL(a.coverBlob) : DEF_COV;
    const card = document.createElement('div');
    card.className = 'album-card';
    card.innerHTML = `<div class="album-cover-wrap"><img src="${url}" alt="" /></div><div class="album-title">${esc(a.title)}</div><div class="album-artist">${esc(a.artist)}</div>`;
    card.onclick = () => openAlbum(a.id);
    grid.appendChild(card);
  });
}

window.addEventListener('scroll', () => {
  const h = el('mainHeader');
  if (!h) return;
  h.classList.toggle('scrolled-fade', window.scrollY > 28);
}, { passive: true });

async function openAlbum(id) {
  curAlb = albums.find((a) => a.id === id);
  if (!curAlb) return;
  el('heroCover').src = curAlb.coverBlob ? URL.createObjectURL(curAlb.coverBlob) : DEF_COV;
  el('heroTitle').textContent = curAlb.title;
  el('heroArtist').textContent = curAlb.artist;
  el('heroMeta').textContent = curAlb.isSingle ? `Сингл · ${curAlb.tracks.length} трек` : `Альбом · ${curAlb.tracks.length} треков`;
  const d = (curAlb.releaseDate || '').trim();
  el('albumFooterMeta').innerHTML = `<div class="album-footer-badge">Lossless · Локальная медиатека</div>${d ? `<div>${esc(d)}</div>` : ''}<div>${curAlb.tracks.length} треков</div><div>℗ ${esc(curAlb.artist)}</div>`;
  await applyAlbumBackdropTint(curAlb.coverBlob || null);
  renderTracks();
  const view = el('albumView');
  view.scrollTop = 0;
  document.documentElement.classList.add('album-open');
  view.classList.add('open');
}

function closeAlbumView() {
  el('albumView').classList.remove('open');
  document.documentElement.classList.remove('album-open');
  setThemeColorMeta('#000000');
}

function positionAmPopover(anchorEl) {
  const pop = el('amPopover');
  pop.style.left = '';
  pop.style.right = '';
  pop.style.top = '';
  pop.style.bottom = '';
  if (!anchorEl) {
    pop.style.right = '12px';
    pop.style.top = '96px';
    return;
  }
  const r = anchorEl.getBoundingClientRect();
  const popWidth = Math.min(330, window.innerWidth - 24);
  const left = Math.max(12, Math.min(window.innerWidth - popWidth - 12, r.right - popWidth));
  pop.style.width = `${popWidth}px`;
  pop.style.left = `${left}px`;
  const estHeight = 360;
  if (r.bottom + 8 + estHeight < window.innerHeight) {
    pop.style.top = `${Math.round(r.bottom + 8)}px`;
  } else {
    pop.style.bottom = `${Math.max(16, Math.round(window.innerHeight - r.top + 8))}px`;
  }
}

function openAmMenu(target, anchorEl = null) {
  menuTarget = target;
  const isTrack = target.type === 'track';
  const favKey = isTrack ? target.track.id : `alb_${target.album.id}`;
  const isFav = favIds.has(favKey);
  el('amMenuFavIcon').innerHTML = isFav ? SVG_STAR_FILL : SVG_STAR;
  el('amMenuAlbumSub').textContent = target.album.title;
  el('amMenuDeleteBtn').style.display = isTrack ? 'none' : 'block';
  el('amMenuBackdrop').classList.add('open');
  requestAnimationFrame(() => positionAmPopover(anchorEl));
}

function closeAmMenu() {
  el('amMenuBackdrop').classList.remove('open');
  menuTarget = null;
}

el('amMenuBackdrop').onclick = (e) => { if (e.target === el('amMenuBackdrop')) closeAmMenu(); };

el('amMenuFavBtn').onclick = () => {
  if (!menuTarget) return;
  const key = menuTarget.type === 'track' ? menuTarget.track.id : `alb_${menuTarget.album.id}`;
  if (favIds.has(key)) favIds.delete(key); else favIds.add(key);
  localStorage.setItem('favTrackIds', JSON.stringify([...favIds]));
  if (curAlb) renderTracks();
  syncFavUI();
  closeAmMenu();
};

el('amMenuShareBtn').onclick = async () => {
  if (!menuTarget) return;
  const text = menuTarget.type === 'track' ? `${menuTarget.track.name} — ${menuTarget.album.artist}` : `${menuTarget.album.title} — ${menuTarget.album.artist}`;
  if (navigator.share) await navigator.share({ title: text, text }).catch(() => {});
  else alert(text);
  closeAmMenu();
};

el('amMenuPlaylistBtn').onclick = () => {
  if (!menuTarget) return;
  const name = prompt('Название плейлиста:', playlists[0]?.name || 'Мой плейлист');
  if (!name) return;
  let pl = playlists.find((p) => p.name === name);
  if (!pl) { pl = { name, trackIds: [] }; playlists.push(pl); }
  const ids = menuTarget.type === 'track' ? [menuTarget.track.id] : menuTarget.album.tracks.map((t) => t.id);
  pl.trackIds = [...new Set([...pl.trackIds, ...ids])];
  localStorage.setItem('amPlaylists', JSON.stringify(playlists));
  closeAmMenu();
};

function targetTracks() {
  if (!menuTarget) return [];
  if (menuTarget.type === 'track') {
    return [{ ...menuTarget.track, albumTitle: menuTarget.album.title, artist: menuTarget.album.artist, coverBlob: menuTarget.album.coverBlob }];
  }
  return menuTarget.album.tracks.map((t) => ({ ...t, albumTitle: menuTarget.album.title, artist: menuTarget.album.artist, coverBlob: menuTarget.album.coverBlob }));
}

el('amMenuPlayNextBtn').onclick = () => {
  const items = targetTracks();
  if (!items.length) return;
  if (!queue.length) playList(items, 0, false);
  else { queue.splice(qIdx + 1, 0, ...items); renderQueue(); }
  closeAmMenu();
};

el('amMenuPlayLaterBtn').onclick = () => {
  const items = targetTracks();
  if (!items.length) return;
  if (!queue.length) playList(items, 0, false);
  else { queue.push(...items); renderQueue(); }
  closeAmMenu();
};

el('amMenuDeleteBtn').onclick = async () => {
  if (!menuTarget || menuTarget.type !== 'album') return;
  if (confirm(`Удалить альбом «${menuTarget.album.title}»?`)) {
    await delAlbum(menuTarget.album.id);
    closeAmMenu();
    closeAlbumView();
    await renderLib();
  }
};

function renderTracks() {
  const list = el('trackList');
  list.innerHTML = '';
  if (!curAlb) return;
  curAlb.tracks.forEach((t, i) => {
    const isPlaying = queue[qIdx] && queue[qIdx].id === t.id;
    const row = document.createElement('div');
    row.className = `track-item${isPlaying ? ' playing' : ''}`;
    row.innerHTML = `
      <div class="track-num">${i + 1}</div>
      <div class="track-info"><div class="track-name">${esc(t.name)}</div></div>
      <span class="track-badge">${SVG_DOWN_BADGE}</span>
      <button class="icon-sm" type="button" aria-label="Меню трека">${SVG_MORE_DOTS}</button>
    `;
    row.onclick = () => playList(curAlb.tracks.map((x) => ({ ...x, albumTitle: curAlb.title, artist: curAlb.artist, coverBlob: curAlb.coverBlob })), i, false);
    row.querySelector('.icon-sm').onclick = (e) => {
      e.stopPropagation();
      openAmMenu({ type: 'track', album: curAlb, track: t }, e.currentTarget);
    };
    list.appendChild(row);
  });
}

function playList(items, startIdx = 0, shuffle = false) {
  queue = items.slice();
  if (shuffle) { queue.sort(() => Math.random() - 0.5); startIdx = 0; }
  playAt(startIdx);
}

async function playAt(idx) {
  if (idx < 0 || idx >= queue.length) return;
  qIdx = idx;
  const t = queue[qIdx];
  if (audUrl) URL.revokeObjectURL(audUrl);
  if (covUrl) URL.revokeObjectURL(covUrl);
  audUrl = URL.createObjectURL(t.audioBlob);
  covUrl = t.coverBlob ? URL.createObjectURL(t.coverBlob) : DEF_COV;
  audio.src = audUrl;
  audio.play().catch(() => {});
  el('miniPlayer').classList.add('visible');
  el('miniCover').src = covUrl;
  el('miniTitle').textContent = t.name;
  el('miniArtist').textContent = `${t.artist} — ${t.albumTitle}`;
  el('fullCover').src = covUrl;
  el('playerBg').style.backgroundImage = `url("${covUrl}")`;
  el('fullTrackTitle').textContent = t.name;
  el('fullArtistName').textContent = `${t.artist} — ${t.albumTitle}`;
  syncFavUI();
  updUI(true);
  if (curAlb) renderTracks();
  renderQueue();

  if ('mediaSession' in navigator) {
    const artSrc = await blobToDataUrl(t.coverBlob);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.name,
      artist: t.artist,
      album: t.albumTitle,
      artwork: [{ src: artSrc, sizes: '512x512', type: 'image/jpeg' }],
    });
    navigator.mediaSession.playbackState = 'playing';
    bindMediaSessionActions();
    syncLockPositionState();
  }
}

function updUI(playing) {
  el('miniPlayBtn').innerHTML = playing ? SVG_PAUSE_SM : SVG_PLAY_SM;
  el('playPauseBtn').innerHTML = playing ? SVG_PAUSE_LG : SVG_PLAY_LG;
  el('fullCoverWrap').classList.toggle('paused', !playing);
  if ('mediaSession' in navigator) {
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }
}

function syncFavUI() {
  const cur = queue[qIdx];
  const active = !!(cur && favIds.has(cur.id));
  el('fullFavBtn').classList.toggle('active', active);
  el('fullFavBtn').innerHTML = active ? SVG_STAR_FILL : SVG_STAR;
}

function renderQueue() {
  const cur = queue[qIdx];
  el('queueCurrentTitle').textContent = cur ? cur.name : 'Очередь пуста';
  el('queueCurrentArtist').textContent = cur ? `${cur.artist} — ${cur.albumTitle}` : '';
  el('qRepeatBtn').classList.toggle('active', repeatMode !== 'off');
  el('qRepeatBtn').textContent = repeatMode === 'one' ? 'Повтор 1' : 'Повтор';
  el('qInfinityBtn').classList.toggle('active', infinityQueue);
  const list = el('queueList');
  list.innerHTML = '';
  queue.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = `queue-row${i === qIdx ? ' active' : ''}`;
    row.innerHTML = `<div class="track-num">${i + 1}</div><div class="track-info"><div class="track-name">${esc(t.name)}</div><div class="track-sub">${esc(t.artist)}</div></div>`;
    row.onclick = () => playAt(i);
    list.appendChild(row);
  });
}

function openSection(section) {
  const content = el('listViewContent');
  content.innerHTML = '';
  if (section === 'playlists') {
    el('listViewTitle').textContent = 'Плейлисты';
    if (!playlists.length) content.innerHTML = '<div class="empty-txt">Плейлистов пока нет</div>';
    playlists.forEach((pl) => {
      const row = document.createElement('div');
      row.className = 'artist-row';
      row.innerHTML = `<div class="artist-name-wrap">${esc(pl.name)} · ${pl.trackIds.length} треков</div>`;
      row.onclick = () => {
        const items = [];
        albums.forEach((a) => a.tracks.forEach((t) => { if (pl.trackIds.includes(t.id)) items.push({ ...t, albumTitle: a.title, artist: a.artist, coverBlob: a.coverBlob }); }));
        if (items.length) playList(items, 0, false);
      };
      content.appendChild(row);
    });
  } else if (section === 'albums') {
    el('listViewTitle').textContent = 'Альбомы';
    const grid = document.createElement('div');
    grid.className = 'albums-grid';
    albums.forEach((a) => {
      const url = a.coverBlob ? URL.createObjectURL(a.coverBlob) : DEF_COV;
      const card = document.createElement('div');
      card.className = 'album-card';
      card.innerHTML = `<div class="album-cover-wrap"><img src="${url}" alt="" /></div><div class="album-title">${esc(a.title)}</div><div class="album-artist">${esc(a.artist)}</div>`;
      card.onclick = () => openAlbum(a.id);
      grid.appendChild(card);
    });
    content.appendChild(grid);
  } else if (section === 'artists') {
    el('listViewTitle').textContent = 'Артисты';
    const map = new Map();
    albums.forEach((a) => { if (!map.has(a.artist)) map.set(a.artist, a); });
    if (!map.size) content.innerHTML = '<div class="empty-txt">Артистов пока нет</div>';
    map.forEach((a, artist) => {
      const photo = artistsMap.get(artist) || a.coverBlob || null;
      const url = photo ? URL.createObjectURL(photo) : DEF_COV;
      const row = document.createElement('div');
      row.className = 'artist-row';
      row.innerHTML = `<img class="artist-ava" src="${url}" alt="" /><div class="artist-name-wrap">${esc(artist)}</div><button class="artist-photo-btn" type="button">Фото</button>`;
      row.onclick = () => openAlbum(a.id);
      row.querySelector('.artist-photo-btn').onclick = (e) => { e.stopPropagation(); editingArtistName = artist; el('artistPhotoInput').value = ''; el('artistPhotoInput').click(); };
      content.appendChild(row);
    });
  } else {
    el('listViewTitle').textContent = section === 'favs' ? 'Избранное' : 'Песни';
    const all = [];
    albums.forEach((a) => a.tracks.forEach((t) => all.push({ ...t, albumTitle: a.title, artist: a.artist, coverBlob: a.coverBlob })));
    const items = section === 'favs' ? all.filter((t) => favIds.has(t.id)) : all;
    if (!items.length) content.innerHTML = '<div class="empty-txt">Здесь пока пусто</div>';
    else {
      const wrap = document.createElement('div');
      wrap.className = 'track-list';
      items.forEach((t, i) => {
        const url = t.coverBlob ? URL.createObjectURL(t.coverBlob) : DEF_COV;
        const row = document.createElement('div');
        row.className = 'track-item';
        row.innerHTML = `<div class="track-num">${i + 1}</div><img class="track-thumb" src="${url}" alt="" /><div class="track-info"><div class="track-name">${esc(t.name)}</div><div class="track-sub">${esc(t.artist)} · ${esc(t.albumTitle)}</div></div>`;
        row.onclick = () => playList(items, i, false);
        wrap.appendChild(row);
      });
      content.appendChild(wrap);
    }
  }
  el('listView').scrollTop = 0;
  el('listView').classList.add('open');
}

el('artistPhotoInput').onchange = async () => {
  const file = el('artistPhotoInput').files[0];
  if (!file || !editingArtistName) return;
  await saveArtistPhoto(editingArtistName, file);
  artistsMap = await getArtists();
  editingArtistName = null;
  openSection('artists');
};

function moveDraftTrack(fromIdx, toIdx) {
  if (toIdx < 0 || toIdx >= draftFiles.length || fromIdx === toIdx) return;
  const [moved] = draftFiles.splice(fromIdx, 1);
  draftFiles.splice(toIdx, 0, moved);
  renderDraftTracks();
}

function renderDraftTracks() {
  const wrap = el('draftTracksWrap'), list = el('draftTracksList');
  if (!draftFiles.length) { wrap.style.display = 'none'; list.innerHTML = ''; return; }
  wrap.style.display = 'block'; list.innerHTML = '';
  draftFiles.forEach((file, idx) => {
    const row = document.createElement('div');
    row.className = 'draft-track-row';
    row.draggable = true;
    row.innerHTML = `<span class="draft-num">${idx + 1}</span><span class="draft-name">${esc(cleanTrackName(file.name))}</span><button class="draft-move-btn" type="button">↑</button><button class="draft-move-btn" type="button">↓</button>`;
    row.addEventListener('dragstart', () => { dragIdx = idx; });
    row.addEventListener('dragover', (e) => e.preventDefault());
    row.addEventListener('drop', (e) => { e.preventDefault(); if (dragIdx !== null && dragIdx !== idx) moveDraftTrack(dragIdx, idx); });
    const [up, down] = row.querySelectorAll('.draft-move-btn');
    up.onclick = () => moveDraftTrack(idx, idx - 1);
    down.onclick = () => moveDraftTrack(idx, idx + 1);
    list.appendChild(row);
  });
}

const toggle = () => audio.src && (audio.paused ? audio.play() : audio.pause());
const nextT = () => {
  if (repeatMode === 'one') return playAt(qIdx);
  if (qIdx + 1 < queue.length) return playAt(qIdx + 1);
  if (repeatMode === 'all' && queue.length) return playAt(0);
  if (infinityQueue && albums.length) {
    const all = albums.flatMap((a) => a.tracks.map((t) => ({ ...t, albumTitle: a.title, artist: a.artist, coverBlob: a.coverBlob })));
    if (all.length) { queue.push(all[Math.floor(Math.random() * all.length)]); playAt(queue.length - 1); }
  }
};
const prevT = () => (audio.currentTime > 3 ? (audio.currentTime = 0) : qIdx > 0 && playAt(qIdx - 1));

audio.onloadedmetadata = syncLockPositionState;
audio.onplay = () => {
  updUI(true);
  syncLockPositionState();
  clearInterval(bgWatchTimer);
  bgWatchTimer = setInterval(() => {
    if (audio.src && !audio.paused && isFinite(audio.duration) && audio.duration > 0) {
      syncLockPositionState();
      if (audio.duration - audio.currentTime <= 0.35) nextT();
    }
  }, 1500);
};
audio.onpause = () => {
  updUI(false);
  syncLockPositionState();
  clearInterval(bgWatchTimer);
};
audio.onended = nextT;
audio.ontimeupdate = () => {
  if (!audio.duration) return;
  el('seekBar').value = (audio.currentTime / audio.duration) * 100;
  el('currentTime').textContent = fmt(audio.currentTime);
  el('remainingTime').textContent = '-' + fmt(audio.duration - audio.currentTime);
};
el('seekBar').oninput = (e) => {
  if (audio.duration) {
    audio.currentTime = (e.target.value / 100) * audio.duration;
    syncLockPositionState();
  }
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && audio.src) {
    syncLockPositionState();
    if (!audio.paused && isFinite(audio.duration) && audio.currentTime >= audio.duration - 0.35) {
      nextT();
    }
  }
});

el('miniPlayBtn').onclick = (e) => { e.stopPropagation(); toggle(); };
el('miniNextBtn').onclick = (e) => { e.stopPropagation(); nextT(); };
el('playPauseBtn').onclick = toggle;
el('nextBtn').onclick = nextT;
el('prevBtn').onclick = prevT;
el('fullFavBtn').onclick = () => {
  const cur = queue[qIdx];
  if (!cur) return;
  if (favIds.has(cur.id)) favIds.delete(cur.id); else favIds.add(cur.id);
  localStorage.setItem('favTrackIds', JSON.stringify([...favIds]));
  syncFavUI();
  if (curAlb) renderTracks();
};
el('fullMoreBtn').onclick = (e) => {
  const cur = queue[qIdx];
  if (!cur) return;
  const alb = albums.find((a) => a.tracks.some((t) => t.id === cur.id)) || { id: 'q', title: cur.albumTitle, artist: cur.artist, tracks: [cur] };
  openAmMenu({ type: 'track', album: alb, track: cur }, e.currentTarget);
};
el('openQueueBtn').onclick = () => { renderQueue(); el('queueSheet').classList.add('open'); };
el('closeQueueBtn').onclick = () => el('queueSheet').classList.remove('open');
el('qShuffleBtn').onclick = () => { if (queue.length > 1) { const cur = queue[qIdx]; queue.sort(() => Math.random() - 0.5); qIdx = Math.max(0, queue.indexOf(cur)); renderQueue(); } };
el('qRepeatBtn').onclick = () => { repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off'; renderQueue(); };
el('qInfinityBtn').onclick = () => { infinityQueue = !infinityQueue; renderQueue(); };
el('clearQueueBtn').onclick = () => { const cur = queue[qIdx]; queue = cur ? [cur] : []; qIdx = cur ? 0 : -1; renderQueue(); };
el('addSongsToQueueBtn').onclick = () => {
  const all = albums.flatMap((a) => a.tracks.map((t) => ({ ...t, albumTitle: a.title, artist: a.artist, coverBlob: a.coverBlob })));
  if (!all.length) return;
  queue.push(all[Math.floor(Math.random() * all.length)]);
  renderQueue();
};

const fullPlayer = el('fullPlayer');
let fpStartY = 0, fpDeltaY = 0, fpDragging = false;
fullPlayer.addEventListener('touchstart', (e) => {
  if (!fullPlayer.classList.contains('open') || el('queueSheet').classList.contains('open')) return;
  if (e.target.closest('input[type="range"], button')) return;
  fpStartY = e.touches[0].clientY;
  fpDeltaY = 0;
  fpDragging = true;
  fullPlayer.style.transition = 'none';
}, { passive: true });
fullPlayer.addEventListener('touchmove', (e) => {
  if (!fpDragging) return;
  fpDeltaY = Math.max(0, e.touches[0].clientY - fpStartY);
  fullPlayer.style.transform = `translateY(${fpDeltaY}px)`;
}, { passive: true });
fullPlayer.addEventListener('touchend', () => {
  if (!fpDragging) return;
  fpDragging = false;
  fullPlayer.style.transition = '';
  if (fpDeltaY > 120) fullPlayer.classList.remove('open');
  fullPlayer.style.transform = '';
  fpDeltaY = 0;
});

el('miniPlayer').onclick = () => el('fullPlayer').classList.add('open');
el('closeFullPlayerBtn').onclick = () => { el('queueSheet').classList.remove('open'); el('fullPlayer').classList.remove('open'); };
el('closeAlbumViewBtn').onclick = closeAlbumView;
el('closeListViewBtn').onclick = () => el('listView').classList.remove('open');

el('playAlbumBtn').onclick = () => curAlb && curAlb.tracks.length && playList(curAlb.tracks.map((x) => ({ ...x, albumTitle: curAlb.title, artist: curAlb.artist, coverBlob: curAlb.coverBlob })), 0, false);
el('shuffleAlbumBtn').onclick = () => curAlb && curAlb.tracks.length && playList(curAlb.tracks.map((x) => ({ ...x, albumTitle: curAlb.title, artist: curAlb.artist, coverBlob: curAlb.coverBlob })), 0, true);
el('albumCheckBtn').onclick = () => { if (curAlb?.tracks[0]) { const id = curAlb.tracks[0].id; if (favIds.has(id)) favIds.delete(id); else favIds.add(id); localStorage.setItem('favTrackIds', JSON.stringify([...favIds])); renderTracks(); } };
el('albumMoreBtn').onclick = (e) => curAlb && openAmMenu({ type: 'album', album: curAlb }, e.currentTarget);

el('moreMenuBtn').onclick = (e) => { e.stopPropagation(); el('topDropdown').classList.toggle('open'); };
document.body.onclick = () => el('topDropdown').classList.remove('open');
el('navPlaylists').onclick = () => openSection('playlists');
el('navArtists').onclick = () => openSection('artists');
el('navAlbums').onclick = () => openSection('albums');
el('navSongs').onclick = () => openSection('songs');
el('navFavs').onclick = () => openSection('favs');

function openAddModal(mode) {
  addMode = mode;
  el('topDropdown').classList.remove('open');
  el('modalTitle').textContent = mode === 'song' ? 'Добавить песню' : 'Новый альбом';
  el('albumNameField').style.display = mode === 'song' ? 'none' : 'block';
  el('albumDateField').style.display = mode === 'song' ? 'none' : 'block';
  el('tracksFieldLabel').textContent = mode === 'song' ? 'Аудиофайл' : 'Аудиофайлы (весь альбом)';
  el('addModal').classList.add('open');
}

el('openAddAlbumBtn').onclick = () => openAddModal('album');
el('openAddSongBtn').onclick = () => openAddModal('song');
el('closeModalBtn').onclick = () => el('addModal').classList.remove('open');
el('coverInput').onchange = () => { const f = el('coverInput').files[0]; el('coverLabel').textContent = f ? `✓ ${f.name}` : 'Выбрать картинку'; };
el('tracksInput').onchange = () => { draftFiles = Array.from(el('tracksInput').files); el('tracksLabel').textContent = draftFiles.length ? `✓ Выбрано файлов: ${draftFiles.length}` : 'Выбрать треки (MP3, M4A, WAV, FLAC)'; renderDraftTracks(); };

el('saveAlbumBtn').onclick = async () => {
  if (!draftFiles.length) return alert('Выбери хотя бы один аудиофайл!');
  const btn = el('saveAlbumBtn'); btn.disabled = true; btn.textContent = 'Сохранение...';
  const tracks = await Promise.all(draftFiles.map(async (f, i) => ({ id: `${Date.now()}_${i}`, name: cleanTrackName(f.name), audioBlob: await normalizeAudioFile(f) })));
  const isSingle = addMode === 'song';
  await saveAlbum({
    id: String(Date.now()),
    title: isSingle ? 'Синглы' : el('albumNameInput').value.trim() || 'Без названия',
    artist: el('artistNameInput').value.trim() || 'Неизвестный исполнитель',
    releaseDate: isSingle ? '' : el('albumDateInput').value.trim(),
    coverBlob: el('coverInput').files[0] || null,
    tracks, isSingle, createdAt: Date.now(),
  });
  draftFiles = []; renderDraftTracks();
  ['albumNameInput', 'artistNameInput', 'albumDateInput', 'coverInput', 'tracksInput'].forEach((id) => (el(id).value = ''));
  el('coverLabel').textContent = 'Выбрать картинку';
  el('tracksLabel').textContent = 'Выбрать треки (MP3, M4A, WAV, FLAC)';
  btn.disabled = false; btn.textContent = 'Сохранить в медиатеку';
  el('addModal').classList.remove('open');
  await renderLib();
};

updUI(false);
initDB().then(renderLib);
