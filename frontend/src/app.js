(mount => {
  if (globalThis.TraycerNavigation) globalThis.TraycerNavigation.register('/live', mount);
  else mount(null);
})(scope => {
  'use strict';
  const $ = id => scope ? scope.root.querySelector('#' + id) : document.getElementById(id);
  const setTimeout = scope ? scope.timeout : globalThis.setTimeout;
  const clearTimeout = scope ? scope.clearTimeout : globalThis.clearTimeout;
  const setInterval = scope ? scope.interval : globalThis.setInterval;
  const fetch = scope ? scope.fetch : globalThis.fetch;
  const WebSocket = scope ? scope.WebSocket : globalThis.WebSocket;
  const listen = scope ? scope.listen : (target, type, callback) => target.addEventListener(type, callback);
  const state = { health: null, frame: null, offline: false, capturing: false, streamError: false };
  const observations = new Map();
  const cards = new Map();
  const MAX_OBS = 100;
  let streamTimer;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
  const time = ts => {
    const date = new Date(ts);
    return Number.isNaN(date.valueOf()) ? '—' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  const number = value => Number.isFinite(value) ? value : 0;
  const fresh = () => !!state.health?.connected && !state.offline && !!state.frame &&
    Number.isFinite(Date.parse(state.frame.ts)) && Date.now() - Date.parse(state.frame.ts) < 5000;

  async function request(path, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(path, { cache: 'no-store', ...options, signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.detail || 'Request failed. Please try again.');
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  function reloadStream() {
    clearTimeout(streamTimer);
    $('stream').src = '/stream.mjpg?t=' + Date.now();
  }
  listen($('stream'), 'error', () => {
    state.streamError = true;
    renderState();
    clearTimeout(streamTimer);
    streamTimer = setTimeout(reloadStream, 2500);
  });
  listen($('stream'), 'load', () => { state.streamError = false; renderState(); });

  function renderState() {
    const active = fresh();
    const h = state.health;
    $('feedOverlay').hidden = active && !state.streamError;
    $('captureBtn').disabled = !active || state.capturing;
    $('cameraStatus').textContent = state.offline ? 'Service unavailable' : state.streamError && active ? 'Reconnecting video…' : h?.connected ? 'Waiting for video…' : h ? 'Camera disconnected' : 'Connecting…';
    $('liveIndicator').hidden = !active || state.streamError;
    $('liveBadge').textContent = h?.mode === 'recorded' ? 'Recorded' : 'Live';
    $('frameMeta').hidden = !active || state.streamError;
    $('frameMeta').textContent = active ? `${h.camera_id || 'Camera'} · ${number(h.fps).toFixed(1)} fps` : '';
    if (!active) {
      $('dets').replaceChildren();
      $('itemCount').textContent = '';
      $('empty').hidden = false;
      $('emptyDescription').textContent = 'No detections';
    }
  }

  function renderFrame() {
    renderState();
    if (!fresh()) return;
    const frame = state.frame;
    const detections = [...(frame.detections || [])].sort((a, b) => b.conf - a.conf);
    $('itemCount').textContent = detections.length;
    $('empty').hidden = detections.length > 0;
    $('emptyDescription').textContent = state.health.detector === 'null' ? 'Detection unavailable' : 'No detections';
    // Confidence comes from the model; a low score must not be presented as certainty.
    $('dets').innerHTML = detections.map(d => {
      const confidence = Math.round(Math.max(0, Math.min(1, number(d.conf))) * 100);
      const name = d.cls === 'black tray' ? 'Tray' : d.cls;
      return `<div class="detection"><div class="detection-row"><span>${escape(name)}</span><small>${confidence}%</small></div><div class="confidence" aria-hidden="true"><span style="width:${confidence}%"></span></div></div>`;
    }).join('');
  }

  async function pollHealth() {
    try {
      const h = await request('/health');
      const wasOffline = state.offline;
      state.health = h;
      state.offline = false;
      if (wasOffline) reloadStream();
      renderFrame();
    } catch {
      state.offline = true;
      renderState();
    } finally {
      setTimeout(pollHealth, 2000);
    }
  }

  function connectSocket(path, onMessage, onOpen = () => {}) {
    let backoff = 500;
    const connect = () => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}${path}`);
      ws.onopen = () => { backoff = 500; onOpen(); };
      ws.onmessage = event => {
        try { onMessage(JSON.parse(event.data)); }
        catch (error) { console.warn('Could not display vision update:', error.message); }
      };
      ws.onclose = () => { setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 5000); };
    };
    connect();
  }

  function upsertObservation(observation) {
    if (observation?.reset) { observations.clear(); renderObservations(); loadObservations(); return; }  // service reset
    if (!observation?.id) return;
    observations.set(observation.id, observation);
    renderObservations();
  }
  function observationHtml(o) {
    const baseStatus = { accepted: 'Accepted', pending: 'Pending review', rejected: 'Rejected' }[o.status] || o.status;
    const status = baseStatus + (o.reviewed_by === 'vlm' ? ' by AI' : '');
    const review = o.vlm?.review;
    const reason = o.review_reason || (o.status === 'pending' ? review?.reason : null);
    const reviewNote = reason ? `<p class="meta ui-label">${o.reviewed_by === 'vlm' ? 'AI review' : o.status === 'pending' ? 'Needs review' : 'Review'}: ${escape(reason)}</p>`
      : o.status === 'pending' && o.vlm?.error ? '<p class="meta ui-label">Automatic review unavailable. Please review this capture.</p>' : '';
    const foods = o.foods || [];
    const lines = foods.map(f => `<div class="food-line"><span>${escape(f.display || f.cls)}</span><small>${f.est_mass_g != null ? '~' + Math.round(number(f.est_mass_g)) + ' g' : escape(f.leftover_level || '—')}</small></div>`).join('');
    const empty = o.status === 'accepted' && o.vlm && !o.vlm.error && o.vlm.items?.length === 0 ? 'No food left' : 'No food identified';
    return `<div class="obs-head"><img loading="lazy" src="/observations/${encodeURIComponent(o.id)}/snapshot.jpg" alt="Captured tray"><div class="meta ui-label">${escape(time(o.ts))}</div></div><div class="foods">${lines || empty}</div>${reviewNote}<div class="obs-bottom"><span class="pill ${escape(o.status)}">${escape(status)}</span><div class="acts"><button class="acc" data-act="accept" aria-label="Accept capture from ${escape(time(o.ts))}">Accept</button><button class="rej" data-act="reject" aria-label="Reject capture from ${escape(time(o.ts))}">Reject</button></div></div>`;
  }

  function renderObservations() {
    const sorted = [...observations.values()].sort((a, b) => b.ts.localeCompare(a.ts));
    sorted.slice(MAX_OBS).forEach(o => observations.delete(o.id));
    const list = $('obsList');
    for (const [id, card] of cards) {
      if (!observations.has(id)) { card.remove(); cards.delete(id); }
    }
    sorted.slice(0, MAX_OBS).forEach((o, index) => {
      let card = cards.get(o.id);
      if (!card) { card = document.createElement('article'); card.dataset.id = o.id; cards.set(o.id, card); }
      const key = JSON.stringify(o);
      if (card.dataset.key !== key) {
        card.innerHTML = observationHtml(o);
        card.dataset.key = key;
        card.className = 'obs ' + o.status;
      }
      if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null);
    });
    $('obsEmpty').hidden = observations.size > 0;
    const pending = [...observations.values()].filter(o => o.status === 'pending').length;
    $('obsMeta').textContent = `${observations.size} total · ${pending} pending`;
  }
  async function loadObservations() {
    try {
      // A reconnect refreshes statuses as well as new captures.
      const items = await request('/observations?limit=' + MAX_OBS);
      items.forEach(o => observations.set(o.id, o));
      renderObservations();
      $('historyError').hidden = true;
    } catch {
      $('historyError').textContent = 'Could not load captures.';
      $('historyError').hidden = false;
    }
  }
  listen($('obsList'), 'click', async event => {
    const button = event.target.closest('button[data-act]');
    if (!button || button.disabled) return;
    const card = button.closest('.obs');
    const buttons = card.querySelectorAll('button');
    buttons.forEach(b => { b.disabled = true; });
    try {
      const updated = await request(`/observations/${encodeURIComponent(card.dataset.id)}/${button.dataset.act}`, { method: 'POST' });
      upsertObservation(updated);
      $('historyError').hidden = true;
    } catch (error) {
      $('historyError').textContent = error.message;
      $('historyError').hidden = false;
    } finally { buttons.forEach(b => { b.disabled = false; }); }
  });
  listen($('captureBtn'), 'click', async () => {
    if (!fresh() || state.capturing) return;
    state.capturing = true;
    renderState();
    $('captureMsg').textContent = 'Capturing tray…';
    try {
      const observation = await request('/capture', { method: 'POST' });
      upsertObservation(observation);
      $('captureMsg').textContent = 'Tray captured.';
      if (state.health) state.health.observations = Math.max(number(state.health.observations), observations.size);
    } catch (error) { $('captureMsg').textContent = error.message; }
    finally { state.capturing = false; renderState(); }
  });
  listen($('fullscreen'), 'click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if ($('feed').requestFullscreen) await $('feed').requestFullscreen();
      else $('captureMsg').textContent = 'Fullscreen is unavailable in this browser.';
    } catch { $('captureMsg').textContent = 'Fullscreen is unavailable in this browser.'; }
  });

  connectSocket('/ws/detections', frame => { state.frame = frame; renderFrame(); });
  connectSocket('/ws/observations', upsertObservation, loadObservations);
  renderObservations();
  pollHealth();
  setInterval(renderState, 1000);
});
