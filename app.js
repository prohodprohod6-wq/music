if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

const DEF_COV = "data:image/svg+xml,%3Csvg xmlns='http://w3.org' viewBox='0 0 300 300'%3E%3Crect width='300' height='300' fill='%232c2c2e'/%3E%3Cpath fill='%238e8e93' d='M195 75l-82 18c-5 1-8 5-8 10v81c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22v-78l72-15v58c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22V84c0-6-5-10-10-9z'/%3E%3C/svg%3E";

let db, albums = [], curAlb = null, queue = [], qIdx = -1, covUrl = null, audUrl = null;
const $ = id => document.getElementById(id);
const audio = $('audio');

function initDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('AppleMusicDB', 1);
    r.onupgradeneeded = e => e.target.result.createObjectStore('albums', { keyPath: 'id' });
    r.onsuccess = e => { db = e.target.result; res(db); };
    r.onerror = rej;
  });
}

const getAlbums = () => new Promise(res => {
  const r = db.transaction('albums', 'readonly').objectStore('albums').getAll();
  r.onsuccess = () => res(r.result.sort((a, b) => b.createdAt - a.createdAt));
});

const saveAlbum = a => new Promise((res, rej) => {
  const tx = db.transaction('albums', 'readwrite');
  tx.objectStore('albums').put(a);
  tx.oncomplete = res;
  tx.onerror = rej;
});

const delAlbum = id => new Promise(res => {
  const tx = db.transaction('albums', 'readwrite');
  tx.objectStore('albums').delete(id);
  tx.oncomplete = res;
});

async function renderLib() {
  albums = await getAlbums();
  const g = $('albumsGrid');
  g.innerHTML = '';
  $('emptyState').style.display = albums.length ? 'none' : 'block';
  albums.forEach(a => {
    const u = a.coverBlob ? URL.createObjectURL(a.coverBlob) : DEF_COV;
    const d = document.createElement('div');
    d.className = 'album-card';
    d.innerHTML = `<div class="album-cover-wrap"><img src="${u}"></div><div class="album-title">${esc(a.title)}</div><div class="album-artist">${esc(a.artist)}</div>`;
    d.onclick = () => openAlb(a.id);
    g.appendChild(d);
  });
}

function openAlb(id) {
  curAlb = albums.find(a => a.id === id);
  if (!curAlb) return;
  $('heroCover').src = curAlb.coverBlob ? URL.createObjectURL(curAlb.coverBlob) : DEF_COV;
  $('heroTitle').textContent = curAlb.title;
  $('heroArtist').textContent = curAlb.artist;
  renderTracks();
  $('albumView').classList.add('open');
}

function renderTracks() {
  const l = $('trackList');
  l.innerHTML = '';
  curAlb.tracks.forEach((t, i) => {
    const pl = queue[qIdx] && queue[qIdx].id === t.id;
    const r = document.createElement('div');
    r.className = 'track-item' + (pl ? ' playing' : '');
    r.innerHTML = `<div class="track-num">${i + 1}</div><div class="track-info"><div class="track-name">${esc(t.name)}</div></div><div class="track-controls-inline"><button class="order-btn" data-d="-1">↑</button><button class="order-btn" data-d="1">↓</button></div>`;
    r.querySelector('.track-info').onclick = () => playQ(curAlb, i);
    r.querySelector('.track-num').onclick = () => playQ(curAlb, i);
    r.querySelectorAll('.order-btn').forEach(b => b.onclick = async e => {
      e.stopPropagation();
      const ti = i + Number(b.dataset.d);
      if (ti < 0 || ti >= curAlb.tracks.length) return;
      [curAlb.tracks[i], curAlb.tracks[ti]] = [curAlb.tracks[ti], curAlb.tracks[i]];
      await saveAlbum(curAlb);
      renderTracks();
    });
    l.appendChild(r);
  });
}

function playQ(alb, idx, shuf = false) {
  let c = alb.tracks.map(t => ({ ...t, albumTitle: alb.title, artist: alb.artist, coverBlob: alb.coverBlob }));
  if (shuf) {
    c.sort(() => Math.random() - 0.5);
    idx = 0;
  }
  queue = c;
  playAt(idx);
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
  audio.play();
  $('miniPlayer').classList.add('visible');
  $('miniCover').src = covUrl;
  $('miniTitle').textContent = t.name;
  $('fullCover').src = covUrl;
  $('playerBg').style.backgroundImage = `url('${covUrl}')`;
  $('fullTrackTitle').textContent = t.name;
  $('fullArtistName').textContent = `${t.artist} — ${t.albumTitle}`;
  updUI(true);
  if (curAlb) renderTracks();

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.name,
      artist: t.artist,
      album: t.albumTitle,
      artwork: [{ src: covUrl, sizes: '512x512', type: 'image/png' }]
    });
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('previoustrack', prevT);
    navigator.mediaSession.setActionHandler('nexttrack', nextT);
  }
}

function updUI(p) {
  const ic = p ? '❚❚' : '▶';
  $('miniPlayBtn').textContent = ic;
  $('playPauseBtn').textContent = ic;
  $('fullCoverWrap').classList.toggle('paused', !p);
}

const toggle = () => audio.src && (audio.paused ? audio.play() : audio.pause());
const nextT = () => qIdx + 1 < queue.length && playAt(qIdx + 1);
const prevT = () => audio.currentTime > 3 ? (audio.currentTime = 0) : (qIdx > 0 && playAt(qIdx - 1));

audio.onplay = () => updUI(true);
audio.onpause = () => updUI(false);
audio.onended = nextT;
audio.ontimeupdate = () => {
  if (!audio.duration) return;
  $('seekBar').value = (audio.currentTime / audio.duration) * 100;
  $('currentTime').textContent = fmt(audio.currentTime);
  $('remainingTime').textContent = '-' + fmt(audio.duration - audio.currentTime);
};

$('seekBar').oninput = e => {
  if (audio.duration) audio.currentTime = (e.target.value / 100) * audio.duration;
};

$('miniPlayBtn').onclick = e => { e.stopPropagation(); toggle(); };
$('miniNextBtn').onclick = e => { e.stopPropagation(); nextT(); };
$('playPauseBtn').onclick = toggle;
$('nextBtn').onclick = nextT;
$('prevBtn').onclick = prevT;
$('miniPlayer').onclick = () => $('fullPlayer').classList.add('open');
$('closeFullPlayerBtn').onclick = () => $('fullPlayer').classList.remove('open');
$('closeAlbumViewBtn').onclick = () => $('albumView').classList.remove('open');
$('playAlbumBtn').onclick = () => curAlb?.tracks.length && playQ(curAlb, 0, false);
$('shuffleAlbumBtn').onclick = () => curAlb?.tracks.length && playQ(curAlb, 0, true);

$('deleteAlbumBtn').onclick = async () => {
  if (curAlb && confirm(`Удалить альбом «${curAlb.title}»?`)) {
    await delAlbum(curAlb.id);
    $('albumView').classList.remove('open');
    await renderLib();
  }
};

$('openAddModalBtn').onclick = () => $('addModal').classList.add('open');
$('closeModalBtn').onclick = () => $('addModal').classList.remove('open');

$('coverInput').onchange = () => {
  $('coverLabel').textContent = $('coverInput').files[0] ? `✓ ${$('coverInput').files[0].name}` : 'Выбрать картинку';
};

$('tracksInput').onchange = () => {
  const c = $('tracksInput').files.length;
  $('tracksLabel').textContent = c ? `✓ Выбрано треков: ${c}` : 'Выбрать треки (MP3, M4A, WAV, FLAC)';
};

$('saveAlbumBtn').onclick = async () => {
  const files = Array.from($('tracksInput').files);
  if (!files.length) return alert('Выбери хотя бы один аудиофайл!');
  const b = $('saveAlbumBtn');
  b.disabled = true;
  b.textContent = 'Сохранение...';

  files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const tracks = files.map((f, i) => ({
    id: `${Date.now()}_${i}`,
    name: f.name.replace(/\.[^/.]+$/, '').replace(/^\d+[\s._-]+/, ''),
    audioBlob: f
  }));

  await saveAlbum({
    id: String(Date.now()),
    title: $('albumNameInput').value.trim() || 'Без названия',
    artist: $('artistNameInput').value.trim() || 'Неизвестный исполнитель',
    coverBlob: $('coverInput').files[0] || null,
    tracks,
    createdAt: Date.now()
  });

  $('albumNameInput').value = '';
  $('artistNameInput').value = '';
  $('coverInput').value = '';
  $('tracksInput').value = '';
  $('coverLabel').textContent = 'Выбрать картинку';
  $('tracksLabel').textContent = 'Выбрать треки (MP3, M4A, WAV, FLAC)';
  b.disabled = false;
  b.textContent = 'Сохранить в медиатеку';
  $('addModal').classList.remove('open');
  await renderLib();
};

const fmt = s => !isFinite(s) ? '0:00' : `${Math.floor(s / 60)}:${Math.floor(s % 60) < 10 ? '0' : ''}${Math.floor(s % 60)}`;
const esc = s => s.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

initDB().then(renderLib);
