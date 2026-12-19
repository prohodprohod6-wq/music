if ('serviceWorker' in navigator) {
navigator.serviceWorker.register('./sw.js').catch(() => {});
}

const DEFAULT_COVER = "data:image/svg+xml,%3Csvg xmlns='http://w3.org' viewBox='0 0 300 300'%3E%3Crect width='300' height='300' fill='%232c2c2e'/%3E%3Cpath fill='%238e8e93' d='M195 75l-82 18c-5 1-8 5-8 10v81c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22v-78l72-15v58c-5-3-12-4-20-3-14 2-24 14-22 26 2 11 15 18 29 16 12-2 22-11 22-22V84c0-6-5-10-10-9z'/%3E%3C/svg%3E";

const DB_NAME = 'AppleMusicOfflineDB';
const DB_VERSION = 1;
let db;

function initDB() {
return new Promise((resolve, reject) => {
const req = indexedDB.open(DB_NAME, DB_VERSION);
req.onupgradeneeded = (e) => {
const database = e.target.result;
if (!database.objectStoreNames.contains('albums')) {
database.createObjectStore('albums', { keyPath: 'id' });
}
};
req.onsuccess = (e) => { db = e.target.result; resolve(db); };
req.onerror = (e) => reject(e);
});
}

function getAllAlbums() {
return new Promise((resolve) => {
const tx = db.transaction('albums', 'readonly');
const req = tx.objectStore('albums').getAll();
req.onsuccess = () => resolve(req.result.sort((a, b) => b.createdAt - a.createdAt));
});
}

function saveAlbumToDB(album) {
return new Promise((resolve, reject) => {
const tx = db.transaction('albums', 'readwrite');
tx.objectStore('albums').put(album);
tx.oncomplete = () => resolve();
tx.onerror = (e) => reject(e);
});
}

function deleteAlbumFromDB(id) {
return new Promise((resolve) => {
const tx = db.transaction('albums', 'readwrite');
tx.objectStore('albums').delete(id);
tx.oncomplete = () => resolve();
});
}

let albums = [], currentAlbum = null, queue = [], queueIndex = -1;
let activeCoverUrl = null, activeAudioUrl = null;

const audio = document.getElementById('audio');
const albumsGrid = document.getElementById('albumsGrid');
const emptyState = document.getElementById('emptyState');
const albumView = document.getElementById('albumView');
const miniPlayer = document.getElementById('miniPlayer');
const fullPlayer = document.getElementById('fullPlayer');

async function renderLibrary() {
albums = await getAllAlbums();
albumsGrid.innerHTML = '';
emptyState.style.display = albums.length ? 'none' : 'block';

albums.forEach((album) => {
const coverUrl = album.coverBlob ? URL.createObjectURL(album.coverBlob) : DEFAULT_COVER;
const card = document.createElement('div');
card.className = 'album-card';
card.innerHTML = <div class="album-cover-wrap"><img src="${coverUrl}" alt="" /></div> <div class="album-title">${escapeHtml(album.title)}</div> <div class="album-artist">${escapeHtml(album.artist)}</div>;
card.onclick = () => openAlbum(album.id);
albumsGrid.appendChild(card);
});
}

function openAlbum(albumId) {
currentAlbum = albums.find((a) => a.id === albumId);
if (!currentAlbum) return;
const coverUrl = currentAlbum.coverBlob ? URL.createObjectURL(currentAlbum.coverBlob) : DEFAULT_COVER;
document.getElementById('heroCover').src = coverUrl;
document.getElementById('heroTitle').textContent = currentAlbum.title;
document.getElementById('heroArtist').textContent = currentAlbum.artist;
renderTrackList();
albumView.classList.add('open');
}

function renderTrackList() {
const trackList = document.getElementById('trackList');
trackList.innerHTML = '';

currentAlbum.tracks.forEach((track, idx) => {
const isPlaying = queue[queueIndex] && queue[queueIndex].id === track.id;
const row = document.createElement('div');
row.className = 'track-item' + (isPlaying ? ' playing' : '');
row.innerHTML = <div class="track-num">${idx + 1}</div> <div class="track-info"><div class="track-name">${escapeHtml(track.name)}</div></div> <div class="track-controls-inline"> <button class="order-btn" data-dir="-1">↑</button> <button class="order-btn" data-dir="1">↓</button> </div>;
row.querySelector('.track-info').onclick = () => playQueue(currentAlbum, idx);
row.querySelector('.track-num').onclick = () => playQueue(currentAlbum, idx);

row.querySelectorAll('.order-btn').forEach((btn) => {
  btn.onclick = async (e) => {
    e.stopPropagation();
    const dir = Number(btn.dataset.dir);
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= currentAlbum.tracks.length) return;
    [currentAlbum.tracks[idx], currentAlbum.tracks[targetIdx]] = [currentAlbum.tracks[targetIdx], currentAlbum.tracks[idx]];
    await saveAlbumToDB(currentAlbum);
    renderTrackList();
  };
});
trackList.appendChild(row);
});
}
function playQueue(album, startIndex, shuffle = false) {
let tracksCopy = album.tracks.map((t) => ({
...t, albumTitle: album.title, artist: album.artist, coverBlob: album.coverBlob
}));
if (shuffle) {
tracksCopy.sort(() => Math.random() - 0.5);
startIndex = 0;
}
queue = tracksCopy;
playTrackAt(startIndex);
}

function playTrackAt(index) {
if (index < 0 || index >= queue.length) return;
queueIndex = index;
const track = queue[queueIndex];

if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl);
if (activeCoverUrl) URL.revokeObjectURL(activeCoverUrl);

activeAudioUrl = URL.createObjectURL(track.audioBlob);
activeCoverUrl = track.coverBlob ? URL.createObjectURL(track.coverBlob) : DEFAULT_COVER;

audio.src = activeAudioUrl;
audio.play();

miniPlayer.classList.add('visible');
document.getElementById('miniCover').src = activeCoverUrl;
document.getElementById('miniTitle').textContent = track.name;
document.getElementById('fullCover').src = activeCoverUrl;
document.getElementById('playerBg').style.backgroundImage = url('${activeCoverUrl}');
document.getElementById('fullTrackTitle').textContent = track.name;
document.getElementById('fullArtistName').textContent = ${track.artist} — ${track.albumTitle};

updatePlayStateUI(true);
if (currentAlbum) renderTrackList();

if ('mediaSession' in navigator) {
navigator.mediaSession.metadata = new MediaMetadata({
title: track.name,
artist: track.artist,
album: track.albumTitle,
artwork: [{ src: activeCoverUrl, sizes: '512x512', type: 'image/png' }]
});
navigator.mediaSession.setActionHandler('play', () => audio.play());
navigator.mediaSession.setActionHandler('pause', () => audio.pause());
navigator.mediaSession.setActionHandler('previoustrack', prevTrack);
navigator.mediaSession.setActionHandler('nexttrack', nextTrack);
}
}

function updatePlayStateUI(isPlaying) {
const icon = isPlaying ? '❚❚' : '▶';
document.getElementById('miniPlayBtn').textContent = icon;
document.getElementById('playPauseBtn').textContent = icon;
document.getElementById('fullCoverWrap').classList.toggle('paused', !isPlaying);
}

function togglePlay() {
if (!audio.src) return;
audio.paused ? audio.play() : audio.pause();
}

function nextTrack() { if (queueIndex + 1 < queue.length) playTrackAt(queueIndex + 1); }
function prevTrack() {
if (audio.currentTime > 3) audio.currentTime = 0;
else if (queueIndex > 0) playTrackAt(queueIndex - 1);
}

audio.addEventListener('play', () => updatePlayStateUI(true));
audio.addEventListener('pause', () => updatePlayStateUI(false));
audio.addEventListener('ended', nextTrack);
audio.addEventListener('timeupdate', () => {
if (!audio.duration) return;
document.getElementById('seekBar').value = (audio.currentTime / audio.duration) * 100;
document.getElementById('currentTime').textContent = formatTime(audio.currentTime);
document.getElementById('remainingTime').textContent = '-' + formatTime(audio.duration - audio.currentTime);
});

document.getElementById('seekBar').addEventListener('input', (e) => {
if (audio.duration) audio.currentTime = (e.target.value / 100) * audio.duration;
});

document.getElementById('miniPlayBtn').onclick = (e) => { e.stopPropagation(); togglePlay(); };
document.getElementById('miniNextBtn').onclick = (e) => { e.stopPropagation(); nextTrack(); };
document.getElementById('playPauseBtn').onclick = togglePlay;
document.getElementById('nextBtn').onclick = nextTrack;
document.getElementById('prevBtn').onclick = prevTrack;
miniPlayer.onclick = () => fullPlayer.classList.add('open');
document.getElementById('closeFullPlayerBtn').onclick = () => fullPlayer.classList.remove('open');
document.getElementById('closeAlbumViewBtn').onclick = () => albumView.classList.remove('open');

document.getElementById('playAlbumBtn').onclick = () => { if (currentAlbum?.tracks.length) playQueue(currentAlbum, 0, false); };
document.getElementById('shuffleAlbumBtn').onclick = () => { if (currentAlbum?.tracks.length) playQueue(currentAlbum, 0, true); };

document.getElementById('deleteAlbumBtn').onclick = async () => {
if (currentAlbum && confirm(Удалить альбом «${currentAlbum.title}»?)) {
  await deleteAlbumFromDB(currentAlbum.id);
albumView.classList.remove('open');
await renderLibrary();
}
};

const addModal = document.getElementById('addModal');
const coverInput = document.getElementById('coverInput');
const tracksInput = document.getElementById('tracksInput');

document.getElementById('openAddModalBtn').onclick = () => addModal.classList.add('open');
document.getElementById('closeModalBtn').onclick = () => addModal.classList.remove('open');

coverInput.onchange = () => {
document.getElementById('coverLabel').textContent = coverInput.files[0] ? ✓ ${coverInput.files[0].name} : 'Выбрать картинку';
};
tracksInput.onchange = () => {
const c = tracksInput.files.length;
document.getElementById('tracksLabel').textContent = c ? ✓ Выбрано треков: ${c} : 'Выбрать треки (MP3, M4A, WAV, FLAC)';
};

document.getElementById('saveAlbumBtn').onclick = async () => {
const files = Array.from(tracksInput.files);
if (!files.length) return alert('Выбери хотя бы один аудиофайл!');

const saveBtn = document.getElementById('saveAlbumBtn');
saveBtn.disabled = true;
saveBtn.textContent = 'Сохранение в память...';

files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

const tracks = files.map((file, i) => ({
id: ${Date.now()}_${i},
name: file.name.replace(/.[^/.]+$/, '').replace(/^\d+[\s._-]+/, ''),
audioBlob: file
}));

await saveAlbumToDB({
id: String(Date.now()),
title: document.getElementById('albumNameInput').value.trim() || 'Без названия',
artist: document.getElementById('artistNameInput').value.trim() || 'Неизвестный исполнитель',
coverBlob: coverInput.files[0] || null,
tracks,
createdAt: Date.now()
});

document.getElementById('albumNameInput').value = '';
document.getElementById('artistNameInput').value = '';
coverInput.value = '';
tracksInput.value = '';
document.getElementById('coverLabel').textContent = 'Выбрать картинку';
document.getElementById('tracksLabel').textContent = 'Выбрать треки (MP3, M4A, WAV, FLAC)';
saveBtn.disabled = false;
saveBtn.textContent = 'Сохранить в медиатеку';

addModal.classList.remove('open');
await renderLibrary();
};

function formatTime(sec) {
if (!isFinite(sec)) return '0:00';
const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
return ${m}:${s < 10 ? '0' : ''}${s};
}

function escapeHtml(str) {
return str.replace(/[&<>"']/g, (m) => ({ '&': '&', '<': '<', '>': '>', '"': '"', "'": ''' }[m]));
}

initDB().then(renderLibrary);
