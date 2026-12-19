if ('serviceWorker' in navigator) {
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  navigator.serviceWorker.register('./sw.js?v=22').catch(() => {});
}

const DEF_COV =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 300'%3E%3Crect width='300' height='300' fill='%232c2c2e'/%3E%3Cpath fill='%238e8e93' d='M195 75l-82 18c-5 1-8 5-8 10v81c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22v-78l72-15v58c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22V84c0-6-5-10-10-9z'/%3E%3C/svg%3E";

const SVG_PLAY_SM =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE_SM =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const SVG_PLAY_LG =
  '<svg width="42" height="42" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE_LG =
  '<svg width="42" height="42" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const SVG_STAR =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const SVG_STAR_FILL =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
const SVG_DOWN_BADGE =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>';

let db = null;
let albums = [];
let artistsMap = new Map();
let editingArtistName = null;
let curAlb = null;
let queue = [];
let qIdx = -1;
let addMode = 'album';
let draftFiles = [];
let dragIdx = null;
let covUrl = null;
let audUrl = null;
let favIds = new Set(JSON.parse(localStorage.getItem('favTrackIds') || '[]'));

const el = (id) => document.getElementById(id);
const audio = el('audio');

const fmt = (s) =>
  !isFinite(s)
    ? '0:00'
    : `${Math.floor(s / 60)}:${Math.floor(s % 60) < 10 ? '0' : ''}${Math.floor(s % 60)}`;

const esc = (s = '') =>
  String(s).replace(/[&<>"']/g, (m) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])
  );

const cleanTrackName = (filename = '') =>
  filename.replace(/\.[^/.]+$/, '').replace(/^\d+[\s._-]+/, '');

function guessAudioMime(name = '') {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const map = {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    alac: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    flac: 'audio/flac',
    aiff: 'audio/aiff',
    aif: 'audio/aiff',
    ogg: 'audio/ogg',
    caf: 'audio/x-caf',
  };
  return map[ext] || 'audio/*';
}

async function normalizeAudioFile(file) {
  return new Blob([await file.arrayBuffer()], {
    type: file.type || guessAudioMime(file.name),
  });
}

function setThemeColorMeta(hexOrRgb) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', hexOrRgb);
}

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
  );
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
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      img.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 32, 32);
    const data = ctx.getImageData(0, 0, 32, 32).data;

    let bestR = 76, bestG = 38, bestB = 46;
    let bestScore = -1;
    let sumR = 0, sumG = 0, sumB = 0, n = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 128) continue;
      sumR += r; sumG += g; sumB += b; n++;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max === 0 ? 0 : (max - min) / max;
      const lum = (r + g + b) / 3;
      if (lum > 32 && lum < 235) {
        const score = sat * 1.6 + (1 - Math.abs(lum - 115) / 140);
        if (score > bestScore) {
          bestScore = score;
          bestR = r; bestG = g; bestB = b;
        }
      }
    }

    const baseR = n ? sumR / n : 80;
    const baseG = n ? sumG / n : 60;
    const baseB = n ? sumB / n : 55;

    const mixR = bestR * 0.68 + baseR * 0.32;
    const mixG = bestG * 0.68 + baseG * 0.32;
    const mixB = bestB * 0.68 + baseB * 0.32;

    const topR = Math.max(42, Math.min(130, Math.round(mixR * 0.62)));
    const topG = Math.max(30, Math.min(110, Math.round(mixG * 0.58)));
    const topB = Math.max(32, Math.min(115, Math.round(mixB * 0.58)));

    const bgR = Math.max(24, Math.min(82, Math.round(mixR * 0.36)));
    const bgG = Math.max(18, Math.min(72, Math.round(mixG * 0.34)));
    const bgB = Math.max(20, Math.min(76, Math.round(mixB * 0.34)));

    view.style.setProperty('--album-bg-top', `rgb(${topR}, ${topG}, ${topB})`);
    view.style.setProperty('--album-bg', `rgb(${bgR}, ${bgG}, ${bgB})`);
    setThemeColorMeta(rgbToHex(bgR, bgG, bgB));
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
      const database = e.target.result;
      if (!database.objectStoreNames.contains('albums')) {
        database.createObjectStore('albums', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('artists')) {
        database.createObjectStore('artists', { keyPath: 'name' });
      }
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      res(db);
    };
    req.onerror = rej;
  });
}

const getAlbums = () =>
  new Promise((res, rej) => {
    const req = db.transaction('albums', 'readonly').objectStore('albums').getAll();
    req.onsuccess = () => res(req.result.sort((a, b) => b.createdAt - a.createdAt));
    req.onerror = rej;
  });

const getArtists = () =>
  new Promise((res, rej) => {
    const req = db.transaction('artists', 'readonly').objectStore('artists').getAll();
    req.onsuccess = () => {
      const map = new Map();
      req.result.forEach((item) => map.set(item.name, item.photoBlob || null));
      res(map);
    };
    req.onerror = rej;
  });

const saveArtistPhoto = (name, photoBlob) =>
  new Promise((res, rej) => {
    const tx = db.transaction('artists', 'readwrite');
    tx.objectStore('artists').put({ name, photoBlob });
    tx.oncomplete = res;
    tx.onerror = rej;
  });

const saveAlbum = (album) =>
  new Promise((res, rej) => {
    const tx = db.transaction('albums', 'readwrite');
    tx.objectStore('albums').put(album);
    tx.oncomplete = res;
    tx.onerror = rej;
  });

const delAlbum = (id) =>
  new Promise((res, rej) => {
    const tx = db.transaction('albums', 'readwrite');
    tx.objectStore('albums').delete(id);
    tx.oncomplete = res;
    tx.onerror = rej;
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
    card.innerHTML = `
      <div class="album-cover-wrap"><img src="${url}" alt="" /></div>
      <div class="album-title">${esc(a.title)}</div>
      <div class="album-artist">${esc(a.artist)}</div>
    `;
    card.onclick = () => openAlbum(a.id);
    grid.appendChild(card);
  });
}

async function openAlbum(id) {
  curAlb = albums.find((a) => a.id === id);
  if (!curAlb) return;
  const coverUrl = curAlb.coverBlob ? URL.createObjectURL(curAlb.coverBlob) : DEF_COV;
  el('heroCover').src = coverUrl;
  el('heroTitle').textContent = curAlb.title;
  el('heroArtist').textContent = curAlb.artist;
  el('heroMeta').textContent = curAlb.isSingle
    ? `Сингл · ${curAlb.tracks.length} трек`
    : `Альбом · ${curAlb.tracks.length} треков`;

  const releaseDate = (curAlb.releaseDate || '').trim();
  el('albumFooterMeta').innerHTML = `
    <div class="album-footer-badge">Lossless · Локальная медиатека</div>
    ${releaseDate ? `<div>${esc(releaseDate)}</div>` : ''}
    <div>${curAlb.tracks.length} треков</div>
    <div>℗ ${esc(curAlb.artist)}</div>
  `;

  await applyAlbumBackdropTint(curAlb.coverBlob || null);
  renderTracks();
  const view = el('albumView');
  view.scrollTop = 0;
  document.body.classList.add('album-open');
  view.classList.add('open');
}

function closeAlbumView() {
  el('albumView').classList.remove('open');
  document.body.classList.remove('album-open');
  setThemeColorMeta('#000000');
}

function renderTracks() {
  const list = el('trackList');
  list.innerHTML = '';
  if (!curAlb) return;

  curAlb.tracks.forEach((t, i) => {
    const isPlaying = queue[qIdx] && queue[qIdx].id === t.id;
    const isFav = favIds.has(t.id);
    const row = document.createElement('div');
    row.className = `track-item${isPlaying ? ' playing' : ''}`;
    row.innerHTML = `
      <div class="track-num">${i + 1}</div>
      <div class="track-info">
        <div class="track-name">${esc(t.name)}</div>
      </div>
      <span class="track-badge" title="Сохранено локально">${SVG_DOWN_BADGE}</span>
      <button class="icon-sm${isFav ? ' fav' : ''}" type="button" aria-label="Избранное">${isFav ? SVG_STAR_FILL : SVG_STAR}</button>
    `;

    row.onclick = () =>
      playList(
        curAlb.tracks.map((x) => ({
          ...x,
          albumTitle: curAlb.title,
          artist: curAlb.artist,
          coverBlob: curAlb.coverBlob,
        })),
        i,
        false
      );

    const favBtn = row.querySelector('.icon-sm');
    favBtn.onclick = (e) => {
      e.stopPropagation();
      toggleFav(t.id);
    };

    list.appendChild(row);
  });
}

function playList(items, startIdx = 0, shuffle = false) {
  queue = items.slice();
  if (shuffle) {
    queue.sort(() => Math.random() - 0.5);
    startIdx = 0;
  }
  playAt(startIdx);
}

function playAt(idx) {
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

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.name,
      artist: t.artist,
      album: t.albumTitle,
      artwork: [{ src: covUrl, sizes: '512x512', type: 'image/png' }],
    });
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', prevT);
    navigator.mediaSession.setActionHandler('nexttrack', nextT);
  }
}

function updUI(playing) {
  el('miniPlayBtn').innerHTML = playing ? SVG_PAUSE_SM : SVG_PLAY_SM;
  el('playPauseBtn').innerHTML = playing ? SVG_PAUSE_LG : SVG_PLAY_LG;
  el('fullCoverWrap').classList.toggle('paused', !playing);
}

function toggleFav(trackId) {
  if (favIds.has(trackId)) favIds.delete(trackId);
  else favIds.add(trackId);
  localStorage.setItem('favTrackIds', JSON.stringify([...favIds]));
  syncFavUI();
  if (curAlb) renderTracks();
}

function syncFavUI() {
  const cur = queue[qIdx];
  const active = !!(cur && favIds.has(cur.id));
  el('fullFavBtn').classList.toggle('active', active);
  el('fullFavBtn').innerHTML = active ? SVG_STAR_FILL : SVG_STAR;
}

function openSection(section) {
  const content = el('listViewContent');
  content.innerHTML = '';

  if (section === 'albums' || section === 'playlists') {
    el('listViewTitle').textContent = section === 'albums' ? 'Альбомы' : 'Плейлисты';
    const grid = document.createElement('div');
    grid.className = 'albums-grid';
    albums.forEach((a) => {
      const url = a.coverBlob ? URL.createObjectURL(a.coverBlob) : DEF_COV;
      const card = document.createElement('div');
      card.className = 'album-card';
      card.innerHTML = `
        <div class="album-cover-wrap"><img src="${url}" alt="" /></div>
        <div class="album-title">${esc(a.title)}</div>
        <div class="album-artist">${esc(a.artist)}</div>
      `;
      card.onclick = () => openAlbum(a.id);
      grid.appendChild(card);
    });
    content.appendChild(grid);
  } else if (section === 'artists') {
    el('listViewTitle').textContent = 'Артисты';
    const map = new Map();
    albums.forEach((a) => {
      if (!map.has(a.artist)) map.set(a.artist, a);
    });
    if (!map.size) content.innerHTML = '<div class="empty-txt">Артистов пока нет</div>';
    map.forEach((a, artist) => {
      const row = document.createElement('div');
      row.className = 'artist-row';
      const customPhoto = artistsMap.get(artist);
      const photoBlob = customPhoto || a.coverBlob || null;
      const url = photoBlob ? URL.createObjectURL(photoBlob) : DEF_COV;
      row.innerHTML = `
        <img class="artist-ava" src="${url}" alt="" />
        <div class="artist-name-wrap">${esc(artist)}</div>
        <button class="artist-photo-btn" type="button">Фото</button>
      `;
      row.onclick = () => openAlbum(a.id);
      const photoBtn = row.querySelector('.artist-photo-btn');
      photoBtn.onclick = (e) => {
        e.stopPropagation();
        editingArtistName = artist;
        el('artistPhotoInput').value = '';
        el('artistPhotoInput').click();
      };
      content.appendChild(row);
    });
  } else {
    el('listViewTitle').textContent = section === 'favs' ? 'Избранное' : 'Песни';
    const allTracks = [];
    albums.forEach((a) =>
      a.tracks.forEach((t) =>
        allTracks.push({ ...t, albumTitle: a.title, artist: a.artist, coverBlob: a.coverBlob })
      )
    );
    const items = section === 'favs' ? allTracks.filter((t) => favIds.has(t.id)) : allTracks;
    if (!items.length) {
      content.innerHTML = '<div class="empty-txt">Здесь пока пусто</div>';
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'track-list';
      items.forEach((t, i) => {
        const url = t.coverBlob ? URL.createObjectURL(t.coverBlob) : DEF_COV;
        const row = document.createElement('div');
        row.className = 'track-item';
        row.innerHTML = `
          <div class="track-num">${i + 1}</div>
          <img class="track-thumb" src="${url}" alt="" />
          <div class="track-info">
            <div class="track-name">${esc(t.name)}</div>
            <div class="track-sub">${esc(t.artist)} · ${esc(t.albumTitle)}</div>
          </div>
        `;
        row.onclick = () => playList(items, i, false);
        wrap.appendChild(row);
      });
      content.appendChild(wrap);
    }
  }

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
  const wrap = el('draftTracksWrap');
  const list = el('draftTracksList');
  if (!draftFiles.length) {
    wrap.style.display = 'none';
    list.innerHTML = '';
    return;
  }

  wrap.style.display = 'block';
  list.innerHTML = '';

  draftFiles.forEach((file, idx) => {
    const row = document.createElement('div');
    row.className = 'draft-track-row';
    row.draggable = true;
    row.innerHTML = `
      <span class="draft-num">${idx + 1}</span>
      <span class="draft-name">${esc(cleanTrackName(file.name))}</span>
      <button class="draft-move-btn" type="button" aria-label="Вверх">↑</button>
      <button class="draft-move-btn" type="button" aria-label="Вниз">↓</button>
    `;

    row.addEventListener('dragstart', () => {
      dragIdx = idx;
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => {
      dragIdx = null;
      row.classList.remove('dragging');
    });
    row.addEventListener('dragover', (e) => e.preventDefault());
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      if (dragIdx !== null && dragIdx !== idx) moveDraftTrack(dragIdx, idx);
    });

    const [upBtn, downBtn] = row.querySelectorAll('.draft-move-btn');
    upBtn.onclick = () => moveDraftTrack(idx, idx - 1);
    downBtn.onclick = () => moveDraftTrack(idx, idx + 1);

    list.appendChild(row);
  });
}

const toggle = () => audio.src && (audio.paused ? audio.play() : audio.pause());
const nextT = () => qIdx + 1 < queue.length && playAt(qIdx + 1);
const prevT = () => (audio.currentTime > 3 ? (audio.currentTime = 0) : qIdx > 0 && playAt(qIdx - 1));

audio.onplay = () => updUI(true);
audio.onpause = () => updUI(false);
audio.onended = nextT;
audio.ontimeupdate = () => {
  if (!audio.duration) return;
  el('seekBar').value = (audio.currentTime / audio.duration) * 100;
  el('currentTime').textContent = fmt(audio.currentTime);
  el('remainingTime').textContent = '-' + fmt(audio.duration - audio.currentTime);
};
el('seekBar').oninput = (e) => {
  if (audio.duration) audio.currentTime = (e.target.value / 100) * audio.duration;
};

el('miniPlayBtn').onclick = (e) => {
  e.stopPropagation();
  toggle();
};
el('miniNextBtn').onclick = (e) => {
  e.stopPropagation();
  nextT();
};
el('playPauseBtn').onclick = toggle;
el('nextBtn').onclick = nextT;
el('prevBtn').onclick = prevT;
el('fullFavBtn').onclick = () => queue[qIdx] && toggleFav(queue[qIdx].id);
el('miniPlayer').onclick = () => el('fullPlayer').classList.add('open');
el('closeFullPlayerBtn').onclick = () => el('fullPlayer').classList.remove('open');
el('closeAlbumViewBtn').onclick = closeAlbumView;
el('closeListViewBtn').onclick = () => el('listView').classList.remove('open');

el('playAlbumBtn').onclick = () =>
  curAlb &&
  curAlb.tracks.length &&
  playList(
    curAlb.tracks.map((x) => ({
      ...x,
      albumTitle: curAlb.title,
      artist: curAlb.artist,
      coverBlob: curAlb.coverBlob,
    })),
    0,
    false
  );

el('shuffleAlbumBtn').onclick = () =>
  curAlb &&
  curAlb.tracks.length &&
  playList(
    curAlb.tracks.map((x) => ({
      ...x,
      albumTitle: curAlb.title,
      artist: curAlb.artist,
      coverBlob: curAlb.coverBlob,
    })),
    0,
    true
  );

el('albumCheckBtn').onclick = () => {
  if (!curAlb) return;
  const firstFav = curAlb.tracks[0];
  if (firstFav) toggleFav(firstFav.id);
};

el('albumMoreBtn').onclick = async () => {
  if (curAlb && confirm(`Удалить альбом «${curAlb.title}»?`)) {
    await delAlbum(curAlb.id);
    closeAlbumView();
    await renderLib();
  }
};

el('moreMenuBtn').onclick = (e) => {
  e.stopPropagation();
  el('topDropdown').classList.toggle('open');
};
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
el('coverInput').onchange = () => {
  const f = el('coverInput').files[0];
  el('coverLabel').textContent = f ? `✓ ${f.name}` : 'Выбрать картинку';
};
el('tracksInput').onchange = () => {
  draftFiles = Array.from(el('tracksInput').files);
  const c = draftFiles.length;
  el('tracksLabel').textContent = c ? `✓ Выбрано файлов: ${c}` : 'Выбрать треки (MP3, M4A, WAV, FLAC)';
  renderDraftTracks();
};

el('saveAlbumBtn').onclick = async () => {
  if (!draftFiles.length) return alert('Выбери хотя бы один аудиофайл!');
  const btn = el('saveAlbumBtn');
  btn.disabled = true;
  btn.textContent = 'Сохранение...';

  const tracks = await Promise.all(
    draftFiles.map(async (f, i) => ({
      id: `${Date.now()}_${i}`,
      name: cleanTrackName(f.name),
      audioBlob: await normalizeAudioFile(f),
    }))
  );

  const isSingle = addMode === 'song';
  await saveAlbum({
    id: String(Date.now()),
    title: isSingle ? 'Синглы' : el('albumNameInput').value.trim() || 'Без названия',
    artist: el('artistNameInput').value.trim() || 'Неизвестный исполнитель',
    releaseDate: isSingle ? '' : el('albumDateInput').value.trim(),
    coverBlob: el('coverInput').files[0] || null,
    tracks,
    isSingle,
    createdAt: Date.now(),
  });

  draftFiles = [];
  renderDraftTracks();
  el('albumNameInput').value = '';
  el('artistNameInput').value = '';
  el('albumDateInput').value = '';
  el('coverInput').value = '';
  el('tracksInput').value = '';
  el('coverLabel').textContent = 'Выбрать картинку';
  el('tracksLabel').textContent = 'Выбрать треки (MP3, M4A, WAV, FLAC)';
  btn.disabled = false;
  btn.textContent = 'Сохранить в медиатеку';
  el('addModal').classList.remove('open');
  await renderLib();
};

updUI(false);
initDB().then(renderLib);
