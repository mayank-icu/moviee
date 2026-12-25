const $ = (selector) => document.querySelector(selector);
const stickerPath = '/assets/stickers/';
const sticker = (name, className = '') =>
  '<img class="sticker ' + className + '" src="' + stickerPath + name + '.webp" alt="" draggable="false">';
const controlIcon = (name) => sticker(name === 'minimize' ? 'fullscreen' : name) +
  (name === 'back' || name === 'forward' ? '<span class="skip-count" aria-hidden="true">10</span>' : '');
const profileSticker = (name) => name === 'Siyue' ? 'bunny' : 'bear';

const en = {
  brand: 'Frame by Frame', choose: 'Who’s watching?', switchProfile: 'Switch profile',
  movieSection: 'Movie player', demo: 'The Quiet Frontier', movie: 'Movie',
  play: 'Play', pause: 'Pause', rewind: 'Back 10 seconds', forward: 'Forward 10 seconds',
  seek: 'Playback position', mute: 'Mute', unmute: 'Unmute',
  fullscreen: 'Full screen', exitFullscreen: 'Exit full screen',
  showControls: 'Show playback controls', hideControls: 'Hide playback controls',
  reactions: 'Reactions', reactionNames: ['Love', 'Laugh', 'Surprised', 'Sad', 'Applause'],
  chat: 'Chat', messages: 'Messages', message: 'Message…', send: 'Send',
  openChat: 'Open chat', closeChat: 'Close chat', chatEmpty: 'Say hello 👋', latest: 'Latest messages',
  unreadOne: '1 unread message', unreadMany: '{count} unread messages',
  online: 'online', waiting: 'offline', reconnecting: 'Reconnecting…', connecting: 'Connecting…',
  tap: 'Tap play to join playback.', mediaError: 'The movie couldn’t load.', offline: 'Couldn’t connect. Try again.',
  buffering: 'Buffering…', recoveringVideo: 'Reconnecting the video…', chineseSubtitles: 'Chinese subtitles',
  seat_taken: 'This profile is already in use. Try again in a few seconds.',
  bad_input: 'That didn’t go through. Try again.', slow_down: 'Try again in a moment.'
};
const zh = {
  brand: '一帧一帧', choose: '谁在看？', switchProfile: '切换身份',
  movieSection: '电影播放器', demo: '静谧边境', movie: '电影',
  play: '播放', pause: '暂停', rewind: '后退 10 秒', forward: '快进 10 秒',
  seek: '播放进度', mute: '静音', unmute: '取消静音',
  fullscreen: '全屏', exitFullscreen: '退出全屏',
  showControls: '显示播放控制', hideControls: '隐藏播放控制',
  reactions: '表情', reactionNames: ['喜欢', '大笑', '惊讶', '难过', '鼓掌'],
  chat: '聊天', messages: '聊天记录', message: '输入消息…', send: '发送',
  openChat: '打开聊天', closeChat: '关闭聊天', chatEmpty: '打个招呼吧 👋', latest: '最新消息',
  unreadOne: '1 条未读消息', unreadMany: '{count} 条未读消息',
  online: '在线', waiting: '离线', reconnecting: '正在重连…', connecting: '正在连接…',
  tap: '轻点播放，加入同步观影。', mediaError: '无法加载影片。', offline: '连接失败，请重试。',
  buffering: '正在缓冲…', recoveringVideo: '正在重新连接视频…', chineseSubtitles: '简体中文字幕',
  seat_taken: '此身份正在使用，请稍后再试。',
  bad_input: '操作失败，请重试。', slow_down: '请稍后再试。'
};

const names = ['Mayank', 'Siyue'];
const reactionStickers = new Map([
  ['❤️', 'heart'], ['😂', 'laugh'], ['😮', 'surprised'], ['😢', 'sad'], ['👏', 'clap']
]);
const video = $('#video');
const subtitleOverlay = $('#subtitle-overlay');
const subtitleToggle = $('#subtitle-toggle');
const seek = $('#seek');
const screen = $('#screen');
const overlay = $('#player-overlay');
const bigPlay = $('#big-play');
const chat = $('#chat-panel');
const log = $('#messages');
const messageInput = $('#message');
const compactLandscapeViewport = () => window.innerWidth > window.innerHeight && window.innerHeight <= 540;
let compactLandscape = compactLandscapeViewport();
let viewportWidth = window.innerWidth;
let profile = null;
let language = navigator.language.startsWith('zh') ? zh : en;
const t = (key) => language[key] ?? language.offline;

let room = null;
let connected = false;
let generation = 0;
let pending = 0;
let polling = false;
let lastPollAt = 0;
let liveStream = null;
let streamHealthy = false;
let streamRetryAt = 0;
let busy = false;
let offset = 0;
let queued = Promise.resolve();
let seeking = false;
let stagedPosition = null;
let blockAutoplay = false;
let startingPlayback = false;
let bufferingTimer;
let mediaRetryTimer;
let mediaRetries = 0;
let subtitleTrack = null;
let subtitlesEnabled = true;
let noteKey = '';
let toastTimer;
let lastMessage = null;
let unread = 0;
let sending = false;
let chatOpen = false;
let theater = false;
let landscapeDismissed = false;
let controlsTimer;
let pointerOnControls = false;
let reactionSample = null;
let shownReactions = new Set();
let appliedSeek = null;
let seekFloor = -Infinity;
let reactionFrame = 0;

function session(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else if (value !== undefined) sessionStorage.setItem(key, value);
    else return sessionStorage.getItem(key);
  } catch { return null; }
}

function label(element, key) {
  element.dataset.label = key;
  element.setAttribute('aria-label', t(key));
  if (element.tagName === 'BUTTON') element.title = t(key);
}

function translate() {
  document.documentElement.lang = language === zh ? 'zh-CN' : 'en';
  document.title = t('brand');
  document.querySelectorAll('[data-t]').forEach((element) => { element.textContent = t(element.dataset.t); });
  document.querySelectorAll('[data-label]').forEach((element) => label(element, element.dataset.label));
  document.querySelectorAll('[data-placeholder]').forEach((element) => { element.placeholder = t(element.dataset.placeholder); });
  $('#emoji-buttons').innerHTML = [...reactionStickers].map(([item, icon], index) =>
    '<button type="button" class="emoji" aria-label="' + t('reactionNames')[index] + '" title="' +
    t('reactionNames')[index] + '" data-reaction="' + item + '">' + sticker(icon) + '</button>'
  ).join('');
}

function profileError(key) {
  const feedback = $('#profile-error');
  feedback.hidden = !key;
  feedback.textContent = key ? t(key) : '';
}

function setNote(key) {
  noteKey = key;
  const note = $('#player-note');
  note.hidden = !key;
  note.textContent = key ? t(key) : '';
}

function toast(key) {
  const element = $('#toast');
  element.textContent = t(key);
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 2500);
}

function sizeSubtitles() {
  if (!video.videoWidth || !video.clientHeight) return;
  const scale = Math.min(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
  const height = video.videoHeight * scale;
  subtitleOverlay.style.setProperty('--subtitle-bottom', ((video.clientHeight - height) / 2 + height * .23) + 'px');
  subtitleOverlay.style.setProperty('--subtitle-width', (video.videoWidth * scale * .92) + 'px');
}

function renderSubtitles() {
  const cues = subtitlesEnabled && subtitleTrack?.track.activeCues;
  const text = cues ? Array.from(cues, cue => cue.getCueAsHTML().textContent).join('\n').trim() : '';
  subtitleOverlay.hidden = !text;
  if (subtitleOverlay.firstElementChild.textContent !== text) subtitleOverlay.firstElementChild.textContent = text;
}

function setChineseSubtitles(source) {
  subtitleTrack?.remove();
  subtitleTrack = null;
  subtitlesEnabled = true;
  subtitleToggle.hidden = !source;
  subtitleToggle.setAttribute('aria-pressed', 'true');
  if (source) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.srclang = 'zh-Hans';
    track.label = '简体中文';
    track.src = source;
    video.append(track);
    track.track.mode = 'hidden';
    track.track.addEventListener('cuechange', renderSubtitles);
    track.addEventListener('load', renderSubtitles);
    subtitleTrack = track;
    sizeSubtitles();
  }
  renderSubtitles();
}

subtitleToggle.onclick = () => {
  subtitlesEnabled = !subtitlesEnabled;
  subtitleToggle.setAttribute('aria-pressed', String(subtitlesEnabled));
  renderSubtitles();
};
new ResizeObserver(sizeSubtitles).observe(video);

function renderRoom() {
  const presence = $('#presence');
  const partner = names.find((name) => name !== profile);
  const online = connected && room.members[partner];
  presence.textContent = connected ? partner + ' · ' + t(online ? 'online' : 'waiting') : t('reconnecting');
  presence.classList.toggle('online', Boolean(online));

  renderChat();
}

function nearChatBottom() {
  return log.scrollHeight - log.clientHeight - log.scrollTop < 28;
}

function renderChatBadge() {
  const badge = $('#open-chat .unread-badge');
  badge.hidden = unread === 0;
  badge.textContent = unread > 99 ? '99+' : unread;
  $('#chat-unread').textContent = unread ? t(unread === 1 ? 'unreadOne' : 'unreadMany').replace('{count}', unread) : '';
  $('#chat-latest').hidden = chat.hidden || nearChatBottom();
}

function scrollToLatest() {
  log.scrollTop = log.scrollHeight;
  unread = 0;
  renderChatBadge();
}

function renderChat() {
  const messages = room.messages;
  const latest = messages.at(-1)?.id ?? '';
  if (lastMessage === latest) return;
  const initial = lastMessage === null;
  const following = !chat.hidden && nearChatBottom();
  const keep = new Set(messages.map((message) => message.id));
  const existing = new Set();
  for (const row of log.querySelectorAll('.message-item')) {
    if (!keep.has(row.dataset.id)) row.remove();
    else existing.add(row.dataset.id);
  }
  const clock = new Intl.DateTimeFormat(document.documentElement.lang, { hour: 'numeric', minute: '2-digit' });
  for (const message of messages) {
    if (existing.has(message.id)) continue;
    const row = document.createElement('article');
    row.className = 'message-item';
    row.dataset.id = message.id;
    const avatar = document.createElement('span');
    avatar.className = 'chat-avatar avatar' + (message.profile === 'Siyue' ? ' siyue' : '');
    avatar.setAttribute('aria-hidden', 'true');
    avatar.innerHTML = sticker(profileSticker(message.profile));
    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    row.classList.toggle('from-siyue', message.profile === 'Siyue');
    row.classList.toggle('mine', message.profile === profile);
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const name = document.createElement('strong');
    name.textContent = message.profile;
    const time = document.createElement('time');
    time.dateTime = new Date(message.at).toISOString();
    time.textContent = clock.format(message.at);
    const text = document.createElement('p');
    text.textContent = message.text;
    meta.append(name, time);
    bubble.append(meta, text);
    row.append(avatar, bubble);
    log.append(row);
    if (!initial && !following && message.profile !== profile) unread++;
  }
  $('#chat-empty').hidden = messages.length !== 0;
  lastMessage = latest;
  if (following || (initial && !chat.hidden)) scrollToLatest();
  else renderChatBadge();
}

async function request(name, action, details = {}) {
  const start = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch('/api/watch', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...details, profile: name, action }), signal: controller.signal
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'offline');
    return { data, clockOffset: ((data.receivedAt ?? data.now) - start + data.now - Date.now()) / 2 };
  } catch (error) {
    throw new Error(Object.hasOwn(en, error.message) ? error.message : 'offline');
  } finally { clearTimeout(timeout); }
}

function receive({ data, clockOffset }, force = false) {
  const prior = room;
  if (prior && (data.revision < prior.revision || (data.revision === prior.revision && data.now < prior.now))) {
    applyPlayback(force);
    return;
  }
  const recovering = !connected;
  room = data;
  if (Number.isFinite(clockOffset)) offset = clockOffset;
  connected = true;
  if (data.movie.url !== prior?.movie.url) {
    clearMediaRecovery();
    blockAutoplay = false;
    setNote('');
    if (data.movie.demo) video.poster = '/assets/cozy-movie-night.webp';
    else video.removeAttribute('poster');
    video.src = data.movie.url;
  }
  if (!prior || data.movie.id !== prior.movie.id || data.movie.chineseSubtitles !== prior.movie.chineseSubtitles) {
    setChineseSubtitles(profile === 'Siyue' ? data.movie.chineseSubtitles : null);
  }
  if (data.movie.id !== prior?.movie.id) {
    reactionSample = null;
    shownReactions = new Set();
    appliedSeek = null;
    seekFloor = -Infinity;
    $('#bursts').replaceChildren();
    $('#movie-title').textContent = data.movie.title || t(data.movie.demo ? 'demo' : 'movie');
  }
  renderRoom();
  applyPlayback(force || recovering);
  if (prior?.movie.id === data.movie.id && data.reactions.at(-1)?.id !== prior.reactions.at(-1)?.id) {
    showNewReactions(prior.reactions);
  }
}

async function join(name) {
  if (busy) return;
  busy = true;
  language = name === 'Siyue' ? zh : en;
  translate();
  profileError('connecting');
  const buttons = [...document.querySelectorAll('.choice')];
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const reply = await request(name, 'join', { token: session('watch-token:' + name) });
    profile = name;
    generation++;
    session('watch-profile-current', name);
    session('watch-token:' + name, reply.data.token);
    const avatar = $('#switch-profile .avatar');
    avatar.innerHTML = sticker(profileSticker(profile));
    avatar.classList.toggle('siyue', profile === 'Siyue');
    $('.profile-name').textContent = profile;
    $('#profiles').hidden = true;
    $('#watch').hidden = false;
    lastMessage = null;
    syncPresentation();
    receive(reply, true);
    lastPollAt = Date.now();
    openLiveStream();
    renderPlayback();
  } catch (error) {
    session('watch-profile-current', null);
    profileError(error.message);
  } finally {
    busy = false;
    buttons.forEach((button) => { button.disabled = false; });
  }
}

function leave(release = true) {
  const previous = profile;
  const token = room?.token;
  generation++;
  stopLiveStream();
  clearMediaRecovery();
  setChineseSubtitles(null);
  session('watch-profile-current', null);
  profile = null;
  room = null;
  connected = false;
  pending = 0;
  polling = false;
  queued = Promise.resolve();
  startingPlayback = false;
  seeking = false;
  stagedPosition = null;
  reactionSample = null;
  $('#bursts').replaceChildren();
  log.querySelectorAll('.message-item').forEach((row) => row.remove());
  $('#chat-empty').hidden = false;
  messageInput.value = '';
  sending = false;
  unread = 0;
  updateComposer();
  $('#chat-error').hidden = true;
  chatOpen = false;
  theater = false;
  landscapeDismissed = false;
  if (document.fullscreenElement === screen) document.exitFullscreen().catch(() => {});
  syncPresentation();
  video.pause();
  video.removeAttribute('src');
  video.load();
  profileError('');
  $('#watch').hidden = true;
  $('#profiles').hidden = false;
  $('.choice').focus({ preventScroll: true });
  if (token && release) request(previous, 'leave', { token }).catch(() => {});
}

function command(action, details = {}) {
  if (!room) return Promise.resolve();
  const activeGeneration = generation;
  const activeProfile = profile;
  const token = room.token;
  pending++;
  const work = queued.then(async () => {
    if (generation !== activeGeneration) return;
    let reply;
    try {
      reply = await request(activeProfile, action, { token, ...details });
    } finally {
      if (generation === activeGeneration) pending--;
    }
    if (generation === activeGeneration) receive(reply);
  });
  queued = work.catch(() => {});
  return work;
}

async function poll(force = false) {
  if (!room || polling) return;
  const activeGeneration = generation;
  polling = true;
  lastPollAt = Date.now();
  try {
    const reply = await request(profile, 'poll', { token: room.token });
    if (generation === activeGeneration) receive(reply, force);
  } catch (error) {
    if (generation !== activeGeneration) return;
    if (error.message === 'seat_taken') {
      leave(false);
      profileError('seat_taken');
      return;
    }
    if (!streamHealthy) {
      connected = false;
      renderRoom();
    }
  } finally {
    if (generation === activeGeneration) polling = false;
  }
}

function stopLiveStream() {
  liveStream?.abort();
  liveStream = null;
  streamHealthy = false;
  streamRetryAt = 0;
}

async function openLiveStream() {
  if (!room || liveStream || Date.now() < streamRetryAt || document.hidden || !navigator.onLine) return;
  const controller = new AbortController();
  const activeGeneration = generation;
  liveStream = controller;
  let timeout;
  const refreshDeadline = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => controller.abort(), 14000);
  };
  refreshDeadline();
  try {
    const response = await fetch('/api/watch/stream', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profile, token: room.token }), signal: controller.signal
    });
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pendingText = '';
    while (!controller.signal.aborted && generation === activeGeneration) {
      const { value, done } = await reader.read();
      if (done) break;
      refreshDeadline();
      pendingText += decoder.decode(value, { stream: true });
      let end;
      while ((end = pendingText.indexOf('\n\n')) !== -1) {
        const frame = pendingText.slice(0, end);
        pendingText = pendingText.slice(end + 2);
        if (!frame.startsWith('data: ')) continue;
        streamHealthy = true;
        receive({ data: JSON.parse(frame.slice(6)) });
      }
    }
  } catch {
    // Regular room polling takes over until the stream reconnects.
  } finally {
    clearTimeout(timeout);
    if (liveStream === controller) {
      liveStream = null;
      streamHealthy = false;
      streamRetryAt = Date.now() + 2000;
      poll(true);
    }
  }
}

const duration = () => Number.isFinite(video.duration) ? video.duration : 0;
function timestamp(value, hours) {
  const total = Math.max(0, Math.floor(value || 0));
  const pad = (number) => String(number).padStart(2, '0');
  const rest = pad(Math.floor(total / 60) % 60) + ':' + pad(total % 60);
  return hours || total >= 3600 ? pad(Math.floor(total / 3600)) + ':' + rest : rest;
}

function updateIcon(selector, icon, key) {
  const button = $(selector);
  if (button.dataset.label === key && button.dataset.current === icon) return;
  button.dataset.current = icon;
  button.innerHTML = controlIcon(icon);
  label(button, key);
}

function renderPlayback() {
  const max = duration();
  const value = stagedPosition ?? video.currentTime;
  seek.max = max;
  seek.disabled = !max;
  if (!seeking) seek.value = value;
  seek.style.setProperty('--progress', (max ? Math.min(100, value / max * 100) : 0) + '%');
  const hours = max >= 3600;
  const now = timestamp(value, hours);
  $('#time-now').textContent = now;
  $('#time-end').textContent = max ? timestamp(max, hours) : '--:--';
  seek.setAttribute('aria-valuetext', now);
  const icon = video.paused ? 'play' : 'pause';
  updateIcon('#play', icon, icon);
  bigPlay.hidden = !video.paused;
  updateIcon('#volume', video.muted ? 'muted' : 'volume', video.muted ? 'unmute' : 'mute');
}

function positionFor(playback) {
  const elapsed = Math.max(0, (Date.now() + offset - playback.at) / 1000);
  return Math.min(duration(), playback.position + (playback.playing ? elapsed : 0));
}

function applyPlayback(force = false) {
  if (!room || !duration() || seeking || startingPlayback || pending) return;
  const playback = room.playback;
  const jumped = appliedSeek !== null && playback.seek !== appliedSeek;
  const position = positionFor(playback);
  const drift = position - video.currentTime;
  const threshold = !playback.playing || force || jumped || video.paused ? .14 : 1.0;
  if (Math.abs(drift) > threshold && (!video.seeking || jumped) &&
      (force || jumped || !playback.playing || video.readyState >= 3)) {
    if (jumped) markSeek(position, playback.position);
    video.currentTime = position;
    video.playbackRate = 1;
  } else if (playback.playing && !video.paused && video.readyState >= 3 && !video.seeking) {
    video.playbackRate = Math.abs(drift) > .16 ? 1 + Math.max(-.06, Math.min(.06, drift * .12)) : 1;
  }
  appliedSeek = playback.seek;
  if (!playback.playing || position >= duration()) {
    video.pause();
    video.playbackRate = 1;
    clearTimeout(bufferingTimer);
    bufferingTimer = undefined;
    if (noteKey === 'tap' || noteKey === 'buffering') setNote('');
  } else if (video.paused && !blockAutoplay) {
    video.play().catch((error) => {
      if (error.name === 'NotAllowedError' && room?.playback.playing) {
        blockAutoplay = true;
        setNote('tap');
      }
    });
  }
}

function sharePlayback(position, playing, jump = false) {
  if (!room) return;
  command('playback', { position, playing, jump, movieId: room.movie.id }).catch((error) => {
    toast(error.message);
    poll(true);
  });
}

function clearMediaRecovery() {
  clearTimeout(bufferingTimer);
  clearTimeout(mediaRetryTimer);
  bufferingTimer = undefined;
  mediaRetryTimer = undefined;
  mediaRetries = 0;
}

function recoverVideo() {
  if (!room || mediaRetryTimer) return;
  if (!navigator.onLine) {
    setNote('recoveringVideo');
    return;
  }
  if (mediaRetries >= 2) {
    setNote('mediaError');
    return;
  }
  setNote('recoveringVideo');
  const activeGeneration = generation;
  mediaRetryTimer = setTimeout(() => {
    mediaRetryTimer = undefined;
    if (generation !== activeGeneration || !room || !navigator.onLine) return;
    mediaRetries++;
    video.load();
    if (subtitleTrack) subtitleTrack.track.mode = 'hidden';
    poll(true);
  }, 600 * (mediaRetries + 1));
}

function canRetryMediaError() {
  const code = video.error?.code;
  return code === MediaError.MEDIA_ERR_NETWORK || (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED && !duration());
}

function waitForVideo() {
  if (!room?.playback.playing || bufferingTimer || video.paused) return;
  bufferingTimer = setTimeout(() => {
    bufferingTimer = undefined;
    if (!room?.playback.playing || video.readyState >= 3 || video.paused) return;
    setNote('buffering');
    bufferingTimer = setTimeout(() => {
      bufferingTimer = undefined;
      if (room?.playback.playing && video.readyState < 3) recoverVideo();
    }, 7500);
  }, 650);
}

async function toggle() {
  if (!room || startingPlayback) return;
  if (!video.paused) {
    video.pause();
    sharePlayback(video.currentTime, false);
    return;
  }
  const activeGeneration = generation;
  startingPlayback = true;
  if (video.error) {
    clearMediaRecovery();
    video.load();
  }
  const max = duration();
  const rejoin = room.playback.playing && (!max || positionFor(room.playback) < max);
  const restart = video.ended || (!rejoin && max > 0 && video.currentTime >= max - .01);
  if (rejoin && duration()) video.currentTime = positionFor(room.playback);
  else if (restart) {
    markSeek(0);
    video.currentTime = 0;
  }
  blockAutoplay = false;
  setNote('');
  try {
    await video.play();
    if (activeGeneration === generation && !rejoin && !video.paused) {
      sharePlayback(video.currentTime, true, restart);
    }
  } catch (error) {
    if (activeGeneration === generation && error.name !== 'AbortError') {
      setNote(error.name === 'NotAllowedError' ? 'tap' : 'mediaError');
    }
  } finally {
    if (activeGeneration === generation) {
      startingPlayback = false;
      if (rejoin) applyPlayback();
    }
  }
}

function jump(value) {
  if (!duration()) return;
  const target = Math.min(duration(), Math.max(value, 0));
  const playing = !video.paused || (blockAutoplay && room?.playback.playing);
  markSeek(target);
  video.currentTime = target;
  video.playbackRate = 1;
  sharePlayback(target, Boolean(playing && target < duration()), true);
  renderPlayback();
}

function markSeek(target, anchor = target) {
  if (anchor < video.currentTime - .12 && room) {
    for (const reaction of room.reactions) {
      if (reaction.position >= anchor - .08) shownReactions.delete(reaction.id);
    }
  }
  seekFloor = anchor - .12;
  reactionSample = { position: anchor, now: performance.now() - Math.max(0, target - anchor) * 1000 };
  $('#bursts').replaceChildren();
}

const reactionLifetime = 2.4;
function showReaction(reaction, late = 0) {
  if (shownReactions.has(reaction.id) || late >= reactionLifetime || document.hidden) return;
  shownReactions.add(reaction.id);
  const bubble = document.createElement('span');
  bubble.className = 'burst';
  const icon = reactionStickers.get(reaction.text);
  if (icon) bubble.innerHTML = sticker(icon);
  else bubble.textContent = reaction.text;
  const lane = parseInt(reaction.id.slice(0, 4), 16);
  bubble.style.left = (11 + lane % 79) + '%';
  bubble.style.setProperty('--sway', (lane % 111 - 55) + 'px');
  bubble.style.animationDelay = -late + 's';
  $('#bursts').append(bubble);
  setTimeout(() => bubble.remove(), reactionLifetime * 1000);
}

function sampleReactions() {
  if (!room || !duration() || seeking || video.seeking || document.hidden) return;
  const position = video.currentTime;
  const now = performance.now();
  const normalProgress = reactionSample && position >= reactionSample.position &&
    position - reactionSample.position <= (now - reactionSample.now) / 1000 + .28;
  const start = normalProgress ? reactionSample.position - .015 : position - .12;
  for (const reaction of room.reactions) {
    if (reaction.position >= start && reaction.position <= position + .025) {
      showReaction(reaction, video.paused ? 0 : Math.max(0, position - reaction.position));
    }
  }
  reactionSample = { position, now };
}

function trackReactions() {
  reactionFrame = 0;
  if (!room || video.paused || document.hidden) return;
  if (!reactionSample || performance.now() - reactionSample.now >= 60) sampleReactions();
  reactionFrame = requestAnimationFrame(trackReactions);
}

function startReactionTracking() {
  if (!reactionFrame) trackReactions();
}

function showNewReactions(previous) {
  if (!duration() || seeking || video.seeking) return;
  const existing = new Set(previous.map((reaction) => reaction.id));
  for (const reaction of room.reactions) {
    if (existing.has(reaction.id) || reaction.position < seekFloor) continue;
    const late = video.currentTime - reaction.position;
    if (late >= -.025 && late <= (video.paused ? .15 : 1.75)) {
      showReaction(reaction, video.paused ? 0 : Math.max(late, 0));
    }
  }
}

function isImmersive() {
  return screen.classList.contains('immersive');
}

function hideControls() {
  clearTimeout(controlsTimer);
  screen.classList.remove('controls-visible');
  overlay.inert = isImmersive();
  const reveal = $('#reveal-controls');
  label(reveal, chatOpen ? 'closeChat' : 'showControls');
  reveal.setAttribute('aria-expanded', 'false');
}

function revealControls() {
  if (!isImmersive() || chatOpen) return;
  clearTimeout(controlsTimer);
  screen.classList.add('controls-visible');
  overlay.inert = false;
  const reveal = $('#reveal-controls');
  label(reveal, 'hideControls');
  reveal.setAttribute('aria-expanded', 'true');
  controlsTimer = setTimeout(() => {
    const focused = document.activeElement;
    if (pointerOnControls || (focused === bigPlay || overlay.contains(focused)) && focused.matches(':focus-visible')) return;
    hideControls();
  }, 2000);
}

function syncPresentation() {
  const active = Boolean(profile && (
    document.fullscreenElement === screen || theater || (compactLandscape && !landscapeDismissed)
  ));
  const changed = isImmersive() !== active;
  const following = changed && !chat.hidden && nearChatBottom();
  screen.classList.toggle('immersive', active);
  document.body.classList.toggle('immersive-open', active);
  if (changed) {
    chatOpen = false;
    pointerOnControls = false;
    hideControls();
    (active ? screen : $('#chat-home')).append(chat);
    (active ? screen : document.body).append($('#toast'));
  }
  chat.hidden = active && !chatOpen;
  const chatButton = $('#open-chat');
  chatButton.setAttribute('aria-expanded', String(chatOpen));
  updateIcon('#fullscreen', active ? 'minimize' : 'fullscreen', active ? 'exitFullscreen' : 'fullscreen');
  if (active && chatOpen) updateChatViewport();
  if (!chat.hidden && changed && (unread || following)) scrollToLatest();
  else renderChatBadge();
}

function updateChatViewport() {
  if (!isImmersive() || !chatOpen) return;
  const following = nearChatBottom();
  const viewport = window.visualViewport;
  const frame = screen.getBoundingClientRect();
  screen.style.setProperty('--chat-viewport-top', Math.max(0, (viewport?.offsetTop ?? 0) - frame.top) + 'px');
  screen.style.setProperty('--chat-viewport-bottom', Math.max(0,
    frame.bottom - (viewport?.offsetTop ?? 0) - (viewport?.height ?? window.innerHeight)) + 'px');
  if (following) scrollToLatest();
}

function setChatOpen(open, keyboard = false) {
  if (!isImmersive()) return;
  chatOpen = open;
  syncPresentation();
  if (open) {
    hideControls();
    updateComposer();
    scrollToLatest();
    if (keyboard) $('#close-chat').focus({ preventScroll: true });
  } else {
    if (chat.contains(document.activeElement)) document.activeElement.blur();
    revealControls();
    if (keyboard) $('#open-chat').focus({ preventScroll: true });
  }
}

function exitImmersive() {
  theater = false;
  landscapeDismissed = compactLandscape;
  if (document.fullscreenElement === screen) {
    document.exitFullscreen().then(syncPresentation, syncPresentation);
  } else syncPresentation();
}

$('#fullscreen').onclick = async () => {
  if (isImmersive()) {
    exitImmersive();
    return;
  }
  if (compactLandscape) {
    landscapeDismissed = false;
    syncPresentation();
    return;
  }
  if (screen.requestFullscreen) {
    try { await screen.requestFullscreen(); syncPresentation(); return; } catch { /* Fall back to the viewport on Safari. */ }
  }
  theater = true;
  syncPresentation();
};
$('#reveal-controls').onclick = () => {
  if (chatOpen) {
    setChatOpen(false);
    hideControls();
  } else if (screen.classList.contains('controls-visible')) hideControls();
  else revealControls();
};
$('#open-chat').onclick = (event) => setChatOpen(true, event.detail === 0);
$('#close-chat').onclick = (event) => setChatOpen(false, event.detail === 0);
overlay.addEventListener('pointerdown', () => {
  pointerOnControls = true;
  revealControls();
});
function releaseControls() {
  if (!pointerOnControls) return;
  pointerOnControls = false;
  revealControls();
}
window.addEventListener('pointerup', releaseControls);
window.addEventListener('pointercancel', releaseControls);
overlay.addEventListener('focusin', revealControls);
overlay.addEventListener('focusout', () => {
  if (screen.classList.contains('controls-visible')) revealControls();
});
overlay.addEventListener('keydown', revealControls);
overlay.addEventListener('click', revealControls);
document.addEventListener('fullscreenchange', syncPresentation);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !isImmersive()) return;
  if (chatOpen) {
    event.preventDefault();
    setChatOpen(false, true);
  } else if (!document.fullscreenElement) exitImmersive();
});
function onViewportResize() {
  const widthChanged = window.innerWidth !== viewportWidth;
  viewportWidth = window.innerWidth;
  const landscapeNow = compactLandscapeViewport();
  if (landscapeNow !== compactLandscape && (widthChanged || document.activeElement !== messageInput)) {
    compactLandscape = landscapeNow;
    if (!compactLandscape) landscapeDismissed = false;
    syncPresentation();
  } else updateChatViewport();
}
window.addEventListener('resize', onViewportResize);
window.visualViewport?.addEventListener('resize', onViewportResize);
window.visualViewport?.addEventListener('scroll', updateChatViewport);

$('.choices').addEventListener('click', (event) => {
  const button = event.target.closest('[data-profile]');
  if (button) join(button.dataset.profile);
});
$('#switch-profile').onclick = leave;
$('#play').onclick = toggle;
bigPlay.onclick = () => {
  revealControls();
  toggle();
};
bigPlay.addEventListener('focus', revealControls);
bigPlay.addEventListener('blur', () => {
  if (screen.classList.contains('controls-visible')) revealControls();
});
$('#rewind').onclick = () => jump(video.currentTime - 10);
$('#forward').onclick = () => jump(video.currentTime + 10);
$('#volume').onclick = () => { video.muted = !video.muted; };
seek.addEventListener('input', () => {
  seeking = true;
  stagedPosition = Number(seek.value);
  renderPlayback();
});
seek.addEventListener('change', () => {
  const value = Number(seek.value);
  seeking = false;
  stagedPosition = null;
  jump(value);
});
seek.addEventListener('pointercancel', () => {
  seeking = false;
  stagedPosition = null;
  renderPlayback();
});
for (const event of ['timeupdate', 'durationchange', 'play', 'pause', 'volumechange', 'seeked', 'ended', 'error']) {
  video.addEventListener(event, renderPlayback);
}
for (const event of ['timeupdate', 'seeked', 'pause', 'ended']) {
  video.addEventListener(event, sampleReactions);
  video.addEventListener(event, renderSubtitles);
}
video.addEventListener('playing', () => {
  clearMediaRecovery();
  if (noteKey === 'buffering' || noteKey === 'recoveringVideo') setNote('');
  startReactionTracking();
});
video.addEventListener('loadedmetadata', () => {
  if (noteKey === 'mediaError' || (!room?.playback.playing && noteKey === 'recoveringVideo')) setNote('');
  renderPlayback();
  sizeSubtitles();
  renderSubtitles();
  applyPlayback(true);
  sampleReactions();
});
video.addEventListener('canplay', () => {
  clearTimeout(bufferingTimer);
  bufferingTimer = undefined;
  if (noteKey === 'buffering') setNote('');
  applyPlayback();
});
video.addEventListener('waiting', waitForVideo);
video.addEventListener('stalled', waitForVideo);
video.addEventListener('error', () => {
  if (!room) return;
  if (canRetryMediaError()) recoverVideo();
  else setNote('mediaError');
});
video.addEventListener('ended', () => {
  if (room?.playback.playing) sharePlayback(video.duration, false);
});

$('#emoji-buttons').addEventListener('click', (event) => {
  const button = event.target.closest('[data-reaction]');
  if (!button || !room || !duration()) return;
  command('reaction', { text: button.dataset.reaction, position: video.currentTime, movieId: room.movie.id })
    .catch((error) => toast(error.message));
});
const chatForm = $('#chat-form');
const sendButton = chatForm.querySelector('.send');

function updateComposer() {
  messageInput.style.height = 'auto';
  messageInput.style.height = Math.min(96, Math.max(44, messageInput.scrollHeight + 2)) + 'px';
  sendButton.disabled = sending || !messageInput.value.trim();
}

log.addEventListener('scroll', () => {
  if (!chat.hidden && nearChatBottom()) unread = 0;
  renderChatBadge();
}, { passive: true });
$('#chat-latest').onclick = scrollToLatest;
messageInput.addEventListener('input', () => {
  $('#chat-error').hidden = true;
  updateComposer();
});
messageInput.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!sendButton.disabled) sendButton.click();
});
sendButton.addEventListener('pointerdown', (event) => {
  if (document.activeElement === messageInput) event.preventDefault();
});

chatForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const draft = messageInput.value;
  const text = draft.trim();
  if (!text || !room || sending) return;
  const activeGeneration = generation;
  const chatError = $('#chat-error');
  sending = true;
  chatError.hidden = true;
  updateComposer();
  try {
    await command('chat', { text });
    if (generation !== activeGeneration) return;
    if (messageInput.value === draft) messageInput.value = '';
    if (!chat.hidden) scrollToLatest();
  } catch (error) {
    if (generation !== activeGeneration) return;
    chatError.textContent = t(error.message);
    chatError.hidden = false;
  } finally {
    if (generation === activeGeneration) {
      sending = false;
      updateComposer();
    }
  }
});

document.querySelectorAll('[data-icon]').forEach((element) => { element.innerHTML = controlIcon(element.dataset.icon); });
translate();
const selected = session('watch-profile-current');
if (names.includes(selected)) join(selected);
setInterval(() => {
  if (document.hidden || !navigator.onLine || !room) return;
  openLiveStream();
  if (!streamHealthy || Date.now() - lastPollAt >= 3500) poll();
}, 650);
window.addEventListener('offline', () => {
  stopLiveStream();
  if (!room) return;
  connected = false;
  renderRoom();
});
window.addEventListener('online', () => {
  if (!room) return;
  openLiveStream();
  poll(true);
  if (canRetryMediaError()) recoverVideo();
});
document.addEventListener('visibilitychange', () => {
  reactionSample = null;
  if (document.hidden) stopLiveStream();
  else {
    openLiveStream();
    startReactionTracking();
    poll(true);
  }
});
