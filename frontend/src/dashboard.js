(mount => {
  if (globalThis.TraycerNavigation) globalThis.TraycerNavigation.register('/dashboard', mount);
  else mount(null);
})(scope => {
  'use strict';
  const $ = id => scope ? scope.root.querySelector('#' + id) : document.getElementById(id);
  const setTimeout = scope ? scope.timeout : globalThis.setTimeout;
  const clearTimeout = scope ? scope.clearTimeout : globalThis.clearTimeout;
  const fetch = scope ? scope.fetch : globalThis.fetch;
  const ResizeObserver = scope ? scope.ResizeObserver : globalThis.ResizeObserver;
  const listen = scope ? scope.listen : (target, type, callback) => target.addEventListener(type, callback);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

  // Factors per kg as served. Sources are listed under "How these numbers are estimated".
  const CO2E = { rice: 1.3, fries: 1.5, pasta: 1.0, chicken: 7.5, pizza: 3.5, salad: 0.7, bread: 1.0, sandwich: 3.5, cookie: 3.5, default: 3.5 };
  const LANDFILL_PER_KG = 0.55;
  const PRICE = { rice: 0.9, fries: 4, pasta: 1.3, chicken: 12.6, pizza: 6.5, salad: 9, bread: 4, default: 6 };
  const WATER = { rice: 890, fries: 1080, pasta: 830, chicken: 5800, pizza: 1680, salad: 237, bread: 1608, default: 1000 };
  const PORTION = { fries: 120, rice: 180, pasta: 200, chicken: 150, pizza: 140, salad: 90, bread: 50, sandwich: 180, cookie: 30, default: 120 };
  const LEVEL_FRAC = { none: 0.05, some: 0.25, most: 0.6, full: 0.9 };
  const COLORS = { rice: 'var(--f-rice)', fries: 'var(--f-fries)', pasta: 'var(--f-pasta)', chicken: 'var(--f-chicken)', pizza: 'var(--f-pizza)', salad: 'var(--f-salad)', bread: 'var(--f-bread)' };
  const color = name => COLORS[name] || 'var(--f-other)';
  const factor = (table, name) => table[name] ?? table.default;
  const BIN_MS = 5 * 60 * 1000;
  const SERVICE_MS = 90 * 60 * 1000;

  // ---- aggregation (pure; exercised by tests/dashboard.cjs) ----
  // The SpacetimeDB module (vision/spacetimedb/src/index.ts) mirrors these rules; change both together.
  function foodGrams(food) {
    if (Number.isFinite(food.est_mass_g)) return Math.max(0, food.est_mass_g);
    const frac = Number.isFinite(food.leftover_frac) ? food.leftover_frac : LEVEL_FRAC[food.leftover_level];
    return Number.isFinite(frac) ? frac * factor(PORTION, String(food.display || food.cls || 'other').toLowerCase()) : 0;
  }
  // Latest twelve five-minute intervals with captures. Idle intervals do not
  // invent zero-valued ratios; each point is an observed capture interval.
  function kpiTrends(observations) {
    const counted = observations.filter(o => o.status !== 'rejected' && Number.isFinite(Date.parse(o.ts)));
    if (!counted.length) return { mass: [], co2: [], cost: [], trays: [] };
    const intervals = new Map();
    for (const o of counted) {
      const t = Math.floor(Date.parse(o.ts) / BIN_MS) * BIN_MS;
      if (!intervals.has(t)) intervals.set(t, { t, grams: 0, co2: 0, cost: 0, trays: 0 });
      const bin = intervals.get(t);
      bin.trays++;
      for (const food of o.foods || []) {
        const name = String(food.display || food.cls || 'other').toLowerCase();
        const grams = foodGrams(food);
        bin.grams += grams;
        bin.co2 += grams / 1000 * (factor(CO2E, name) + LANDFILL_PER_KG);
        bin.cost += grams / 1000 * factor(PRICE, name);
      }
    }
    const bins = [...intervals.values()].sort((a, b) => a.t - b.t).slice(-12);
    return {
      mass: bins.map(b => b.trays ? b.grams / b.trays : null),
      co2: bins.map(b => b.grams ? b.co2 / (b.grams / 1000) : null),
      cost: bins.map(b => b.grams ? b.cost / (b.grams / 1000) : null),
      trays: bins.map(b => b.trays),
    };
  }
  function summarize(observations, options = {}) {
    const counted = observations.filter(o => o.status !== 'rejected');
    const pending = counted.filter(o => o.status === 'pending').length;
    const byFood = {};
    let grams = 0, co2e = 0, cost = 0, water = 0;
    for (const o of counted) {
      const seen = new Set();
      for (const f of o.foods || []) {
        const name = String(f.display || f.cls || 'other').toLowerCase();
        const g = foodGrams(f);
        const entry = byFood[name] || (byFood[name] = { name, grams: 0, trays: 0, leftover: 0 });
        entry.grams += g;
        if (!seen.has(name)) {
          seen.add(name);
          entry.trays += 1;
          const frac = Number.isFinite(f.leftover_frac) ? f.leftover_frac : LEVEL_FRAC[f.leftover_level] ?? 0;
          if (frac >= 0.5) entry.leftover += 1;
        }
        grams += g;
        co2e += g / 1000 * factor(CO2E, name);
        cost += g / 1000 * factor(PRICE, name);
        water += g / 1000 * factor(WATER, name);
      }
    }
    const times = counted.map(o => Date.parse(o.ts)).filter(Number.isFinite);
    const start = options.serviceStart ?? (times.length ? Math.floor(Math.min(...times) / (15 * 60 * 1000)) * 15 * 60 * 1000 : null);
    const bins = [];
    if (start != null) {
      const count = Math.max(1, Math.min(36, Math.ceil(((options.now ?? Date.now()) - start) / BIN_MS)));
      for (let i = 0; i < count; i++) bins.push({ t: start + i * BIN_MS, grams: 0, byFood: {} });
      for (const o of counted) {
        const i = Math.floor((Date.parse(o.ts) - start) / BIN_MS);
        if (i < 0 || i >= bins.length) continue;
        for (const f of o.foods || []) {
          const name = String(f.display || f.cls || 'other').toLowerCase();
          const g = foodGrams(f);
          bins[i].grams += g;
          bins[i].byFood[name] = (bins[i].byFood[name] || 0) + g;
        }
      }
    }
    return {
      trays: counted.length, pending, grams, co2e, landfill: grams / 1000 * LANDFILL_PER_KG, cost, water,
      perTray: counted.length ? grams / counted.length : 0,
      foods: Object.values(byFood).sort((a, b) => b.grams - a.grams || a.name.localeCompare(b.name)),
      bins, start, trends: kpiTrends(counted),
    };
  }

  // ---- fixtures (shown only when the vision service cannot be reached) ----
  function fixtures() {
    // A service that started 73 minutes ago, so the last fixture tray lands in the current five-minute bin.
    const base = new Date(Date.now() - 73 * 60000);
    const at = (min, foods, status = 'accepted', id) => ({
      id: id || 'fx' + min, ts: new Date(base.getTime() + min * 60000).toISOString(), status, trigger: 'auto', foods: foods.map(([display, g, frac]) => ({ cls: display, display, conf: 0.8, leftover_frac: frac, est_mass_g: g })),
    });
    const trays = [];
    const menu = [[['rice', 95, 0.6], ['fries', 51, 0.45]], [['pasta', 49, 0.35], ['salad', 60, 0.7]], [['chicken', 55, 0.3], ['bread', 20, 0.4]], [['rice', 110, 0.7], ['salad', 40, 0.5]], [['fries', 70, 0.6]], [['pizza', 38, 0.25], ['salad', 85, 0.9]], [['pasta', 112, 0.6]], [['rice', 80, 0.5], ['chicken', 30, 0.2]], [['fries', 62, 0.55], ['rice', 60, 0.35]], [['salad', 64, 0.75], ['pasta', 96, 0.55]]];
    for (let i = 0; i < 20; i++) trays.push(at(4 + i * 3.4 + (i % 3), menu[i % menu.length], i === 18 ? 'pending' : 'accepted', 'fx' + (i + 1)));
    return trays;
  }

  // ---- rendering ----
  const state = { observations: new Map(), fixture: false, service: null, cloudStatus: 'connecting' };
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const DURATION = 600;
  let frame = 0, displayed = null, destination = null, transition = null, disposed = false, visualFixture = null;
  const rowAnimations = new Map();
  const mix = (a, b, progress) => a + (b - a) * progress;

  // Interpolate by identity: a new bin or food grows from zero, and a removed
  // food shrinks to zero. Never interpolate timestamps or rounded display text.
  function interpolateSummary(from, to, progress) {
    const result = { ...to };
    for (const key of ['trays', 'grams', 'co2e', 'landfill', 'cost', 'water', 'perTray', 'binCount', 'binCeiling']) {
      result[key] = mix(from[key], to[key], progress);
    }
    const oldBins = new Map(from.bins.map(b => [b.t, b]));
    result.bins = to.bins.map(b => ({ ...b, grams: mix(oldBins.get(b.t)?.grams || 0, b.grams, progress),
      byFood: Object.fromEntries([...new Set([...Object.keys(oldBins.get(b.t)?.byFood || {}), ...Object.keys(b.byFood)])]
        .map(name => [name, mix(oldBins.get(b.t)?.byFood[name] || 0, b.byFood[name] || 0, progress)])) }));
    const oldFoods = new Map(from.foods.map(f => [f.name, f]));
    const newFoods = new Map(to.foods.map(f => [f.name, f]));
    result.foods = [...new Set([...oldFoods.keys(), ...newFoods.keys()])].map(name => ({
      ...(newFoods.get(name) || oldFoods.get(name)),
      grams: mix(oldFoods.get(name)?.grams || 0, newFoods.get(name)?.grams || 0, progress),
    }));
    return result;
  }

  function drawMetrics(s) {
    displayed = s;
    renderKpis(s, destination); renderBins(s); renderDonut(s); renderImpact(s);
    const foods = new Map(s.foods.map(f => [f.name, f]));
    $('foodRows').querySelectorAll('.row').forEach(row => {
      const grams = foods.get(row.dataset.key)?.grams || 0;
      row.querySelector('small').textContent = `${fmtKg(grams)} · ${s.grams ? Math.round(grams / s.grams * 100) : 0}%`;
    });
  }
  function settleMotion() {
    if (frame) globalThis.cancelAnimationFrame(frame);
    frame = 0;
    transition = null;
    rowAnimations.forEach(animation => animation.cancel());
    rowAnimations.clear();
    if (!disposed && destination) drawMetrics(destination);
  }
  function animateSummary(s) {
    const sourceChanged = visualFixture !== state.fixture;
    visualFixture = state.fixture;
    s.binCount = s.bins.length;
    s.binCeiling = Math.max(120, ...s.bins.map((b, i) => b.grams * (state.fixture ? Math.max(1, 0.9 + ((i * 7) % 5) / 10) : 1))) * 1.15;
    // Keep donut categories in a stable order even when their waste ranks change.
    const order = new Map((sourceChanged ? [] : destination?.foods || []).map((f, i) => [f.name, i]));
    s.foods = [...s.foods].sort((a, b) => (order.get(a.name) ?? order.size) - (order.get(b.name) ?? order.size));
    if (!sourceChanged && destination && JSON.stringify(destination) === JSON.stringify(s)) return;
    const from = sourceChanged ? null : displayed;
    destination = s;
    if (!from || !from.trays || !s.trays || from.start !== s.start || motion.matches || document.hidden || !globalThis.requestAnimationFrame) {
      settleMotion();
      return;
    }
    // A burst retargets from what is on screen, rather than the previous endpoint.
    transition = { from, started: performance.now() };
    drawMetrics(from);
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    if (disposed) return;
    if (motion.matches || document.hidden) { settleMotion(); return; }
    const progress = Math.min(1, (now - transition.started) / DURATION);
    const eased = 1 - (1 - progress) ** 3;
    drawMetrics(progress === 1 ? destination : interpolateSummary(transition.from, destination, eased));
    if (progress < 1) frame = requestAnimationFrame(tick);
    else transition = null;
  }
  function animateRow(element, keyframes) {
    if (disposed || motion.matches || document.hidden || !element.animate) return;
    const animation = element.animate(keyframes, { duration: 450, easing: 'cubic-bezier(.22,1,.36,1)' });
    rowAnimations.set(element, animation);
    animation.finished.then(() => {
      if (rowAnimations.get(element) === animation) rowAnimations.delete(element);
    }).catch(() => {});
  }
  // Preserve row identity and snapshots. Only changed content is patched; FLIP
  // uses the current visual position so interrupted moves can retarget smoothly.
  function reconcileRows(container, selector, entries, layout = () => {}, before = null) {
    const existing = new Map([...container.querySelectorAll(selector)].map(node => [node.dataset.key, node]));
    const previousKeys = [...existing.keys()];
    const changed = previousKeys.join('\0') !== entries.map(e => e.key).join('\0')
      || entries.some(e => existing.get(e.key)?.dataset.content !== e.html
        || (e.time != null && existing.get(e.key)?.dataset.time !== String(e.time))
        || (e.title != null && existing.get(e.key)?.title !== e.title));
    if (!changed) { layout(); return; }
    const positions = new Map();
    existing.forEach((node, key) => {
      positions.set(key, node.getBoundingClientRect?.());
      rowAnimations.get(node)?.cancel();
      rowAnimations.delete(node);
    });
    const keep = new Set(entries.map(e => e.key));
    existing.forEach((node, key) => { if (!keep.has(key)) node.remove(); });
    for (const entry of entries) {
      let node = existing.get(entry.key);
      if (!node) { node = document.createElement('div'); node.className = selector.slice(1); node.dataset.key = entry.key; }
      if (node.dataset.content !== entry.html) {
        // Preserve loaded images when a tray's review status or label changes.
        const image = node.querySelector?.('img');
        node.innerHTML = entry.html;
        const replacement = node.querySelector?.('img');
        if (image && replacement && ((image.dataset.snapshotId
          && image.dataset.snapshotId === replacement.dataset.snapshotId)
          || image.getAttribute('src') === replacement.getAttribute('src'))) {
          image.alt = replacement.alt; replacement.replaceWith(image);
        }
        node.dataset.content = entry.html;
      }
      if (entry.time != null) node.dataset.time = entry.time;
      if (entry.title != null) node.title = entry.title;
      container.insertBefore(node, before);
    }
    layout();
    for (const entry of entries) {
      const node = [...container.querySelectorAll(selector)].find(n => n.dataset.key === entry.key);
      const old = positions.get(entry.key), next = node?.getBoundingClientRect?.();
      if (old && next) {
        const x = old.left - next.left, y = old.top - next.top;
        if (Math.abs(x) + Math.abs(y) > .5) animateRow(node, [{ transform: `translate(${x}px,${y}px)` }, { transform: 'none' }]);
      } else if (node && entry.fresh) animateRow(node, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }]);
    }
  }
  if (motion.addEventListener) listen(motion, 'change', () => { if (motion.matches) settleMotion(); });
  if (document.addEventListener) listen(document, 'visibilitychange', () => { if (document.hidden) settleMotion(); });
  const disposeMotion = () => { disposed = true; clearTimeout(insightsTimer); insightsVersion++; settleMotion(); };
  if (scope) scope.onDispose(disposeMotion);
  else if (window.addEventListener) listen(window, 'pagehide', disposeMotion);
  const fmtKg = g => g >= 1000 ? (g / 1000).toFixed(2) + ' kg' : Math.round(g) + ' g';
  const hhmm = ms => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const clock = ms => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  function sparkline(id, points, label) {
    const svg = $(id), w = 92, h = 44;
    const values = points.filter(Number.isFinite);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('aria-label', label + ': latest twelve five-minute intervals with captures; intervals without captures omitted');
    if (!values.length) { svg.innerHTML = '<title>No captures for this trend yet</title>'; return; }
    const min = Math.min(...values), max = Math.max(...values), span = max - min;
    const xy = points.map((v, i) => Number.isFinite(v)
      ? [3 + i / Math.max(1, points.length - 1) * (w - 6), span ? h - 6 - (v - min) / span * (h - 14) : h / 2]
      : null);
    let d = '', area = '', segment = [];
    const flush = () => {
      if (!segment.length) return;
      const line = segment.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
      d += line + ' ';
      area += `${line} V${h - 2} H${segment[0][0].toFixed(1)} Z `;
      segment = [];
    };
    xy.forEach(p => { if (p) segment.push(p); else flush(); });
    flush();
    const last = xy.filter(Boolean).at(-1);
    svg.innerHTML = `<path class="area" d="${area}"/><path d="${d}"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3"/>`;
  }
  function renderKpis(s, target = s) {
    $('kTrays').textContent = Math.round(s.trays);
    $('kTraysNote').textContent = target.pending ? `${target.pending} pending review` : 'This service';
    $('kMass').innerHTML = s.grams >= 1000 ? `${(s.grams / 1000).toFixed(2)}<small>kg</small>` : `${Math.round(s.grams)}<small>g</small>`;
    $('kMassNote').textContent = s.trays ? `${Math.round(s.perTray)} g per tray` : 'Camera estimate';
    $('kCo2').innerHTML = `${(s.co2e + s.landfill).toFixed(1)}<small>kg</small>`;
    $('kCost').textContent = '$' + s.cost.toFixed(2);
    sparkline('sMass', s.trends.mass, 'Food left in grams per tray');
    sparkline('sCo2', s.trends.co2, 'Kilograms of CO2e per kilogram of food left');
    sparkline('sCost', s.trends.cost, 'Estimated dollars per kilogram of food left');
    sparkline('sTrays', s.trends.trays, 'Trays analyzed per five minutes');
    const deltas = state.fixture ? { kTraysDelta: ['▲ 2', ''], kMassDelta: ['▼ 12.4%', 'good'], kCo2Delta: ['▼ 9.8%', 'good'], kCostDelta: ['▼ 7.1%', 'good'] } : {};
    for (const id of ['kTraysDelta', 'kMassDelta', 'kCo2Delta', 'kCostDelta']) {
      const [text, cls] = deltas[id] || ['', ''];
      $(id).textContent = text ? `${text} vs last service` : '';
      $(id).className = 'delta num ' + cls;
    }
  }

  function renderBins(s) {
    const svg = $('bins');
    $('binsEmpty').hidden = s.bins.length > 0 && s.trays > 0;
    svg.innerHTML = '';
    if (!s.bins.length) return;
    const W = Math.max(320, svg.clientWidth || 800), H = Math.max(260, svg.clientHeight || 260), padL = 34, padT = 34, padB = 28, plot = H - padT - padB;
    const prev = state.fixture ? s.bins.map((b, i) => b.grams * (0.9 + ((i * 7) % 5) / 10)) : null;
    const maxV = s.binCeiling || Math.max(120, ...s.bins.map(b => b.grams), ...(prev || [])) * 1.15;
    const slot = (W - padL) / (s.binCount || s.bins.length), bw = Math.max(6, Math.min(22, slot * (prev ? 0.36 : 0.56)));
    const nowIndex = s.bins.length - 1;
    let out = '';
    const steps = 3;
    for (let i = 1; i <= steps; i++) {
      const v = Math.round(maxV / steps * i / 10) * 10, y = padT + plot - v / maxV * plot;
      out += `<line class="grid" x1="${padL}" x2="${W}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text x="0" y="${(y + 4).toFixed(1)}">${v}</text>`;
    }
    const bar = (x, v, cls) => { const h = Math.max(1.5, v / maxV * plot), y = padT + plot - h, r = Math.min(4, bw / 2); return `<path class="${cls}" d="M${x.toFixed(1)},${(y + r).toFixed(1)}a${r},${r} 0 0 1 ${r},-${r}h${(bw - 2 * r).toFixed(1)}a${r},${r} 0 0 1 ${r},${r}V${padT + plot}H${x.toFixed(1)}Z"/>`; };
    s.bins.forEach((b, i) => {
      const x0 = padL + i * slot + (slot - (prev ? bw * 2 + 4 : bw)) / 2;
      if (prev) out += bar(x0, prev[i], 'prev');
      const x1 = prev ? x0 + bw + 4 : x0;
      out += bar(x1, b.grams, i === nowIndex ? 'now' : 'cur');
      if (i === nowIndex && b.grams > 0) { const cx = x1 + bw / 2, nearEdge = cx > W - 40; out += `<text class="now-label" x="${(nearEdge ? x1 + bw : cx).toFixed(1)}" y="${(padT + plot - b.grams / maxV * plot - 10).toFixed(1)}" text-anchor="${nearEdge ? 'end' : 'middle'}">${Math.round(b.grams)} g</text>`; }
    });
    out += `<line class="base" x1="${padL}" x2="${W}" y1="${padT + plot}" y2="${padT + plot}"/>`;
    const every = s.bins.length > 12 ? 3 : s.bins.length > 6 ? 2 : 1;
    s.bins.forEach((b, i) => { if (i % every === 0) out += `<text x="${(padL + i * slot + 2).toFixed(1)}" y="${H - 8}">${clock(b.t)}</text>`; });
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    svg.innerHTML = out;
    $('legendPrev').hidden = !prev;
    $('perTray').innerHTML = s.trays ? `${Math.round(s.perTray)}<small>g per tray</small>${state.fixture ? '<span class="delta">▼ 12%</span>' : ''}` : '—';
  }

  function renderDonut(s) {
    const foods = s.foods.filter(f => f.grams > 0);
    const total = foods.reduce((sum, f) => sum + f.grams, 0);
    const svg = $('donut');
    let out = '', start = -90;
    const r = 78, cx = 95, cy = 95;
    foods.forEach(f => {
      const deg = f.grams / total * 360;
      // Keep small slices visible without letting stroke caps overlap their neighbors.
      const gap = Math.min(2, deg / 4);
      const a0 = (start + gap / 2) * Math.PI / 180, a1 = (start + deg - gap / 2) * Math.PI / 180;
      out += `<path d="M${(cx + r * Math.cos(a0)).toFixed(2)},${(cy + r * Math.sin(a0)).toFixed(2)}A${r},${r} 0 ${deg - gap > 180 ? 1 : 0},1 ${(cx + r * Math.cos(a1)).toFixed(2)},${(cy + r * Math.sin(a1)).toFixed(2)}" fill="none" stroke="${color(f.name)}" stroke-width="16" stroke-linecap="butt"/>`;
      start += deg;
    });
    svg.innerHTML = foods.length === 1
      ? `<circle cx="95" cy="95" r="78" fill="none" stroke="${color(foods[0].name)}" stroke-width="16"/>`
      : total ? out : `<circle cx="95" cy="95" r="78" fill="none" stroke="var(--line)" stroke-width="16"/>`;
    $('donutTotal').textContent = total ? fmtKg(total) : '—';
  }
  function renderFoods(s) {
    const foods = s.foods.filter(f => f.grams > 0);
    const total = foods.reduce((sum, f) => sum + f.grams, 0);
    $('foodMeta').textContent = foods.length ? `${foods.length} ${foods.length === 1 ? 'food' : 'foods'}` : '';
    const rows = foods.slice(0, 7).map(f => `<div class="row" data-key="${escape(f.name)}"><i class="swatch round" style="--c:${color(f.name)}"></i><span class="name">${escape(f.name)}</span><small>${fmtKg(f.grams)} · ${Math.round(f.grams / total * 100)}%</small></div>`).join('') || '<div class="empty-note">No food identified yet.</div>';
    if ($('foodRows').dataset.content !== rows) { $('foodRows').innerHTML = rows; $('foodRows').dataset.content = rows; }
    const rated = foods.filter(f => f.trays).slice(0, 4);
    $('rates').hidden = !rated.length;
    const rateRows = $('rateRows');
    const keep = new Set(rated.map(f => f.name));
    rateRows.querySelectorAll('.rate').forEach(row => { if (!keep.has(row.dataset.key)) row.remove(); });
    for (const [index, f] of rated.entries()) {
      let row = [...rateRows.querySelectorAll('.rate')].find(row => row.dataset.key === f.name);
      if (!row) {
        row = document.createElement('div'); row.className = 'rate'; row.dataset.key = f.name;
        row.innerHTML = `<div class="rate-row"><span>${escape(f.name)}</span><small></small></div><div class="bar" aria-hidden="true"><span style="--c:${color(f.name)};width:0%"></span></div>`;
        rateRows.appendChild(row);
        // Establish the starting width once, only when a category first appears.
        void row.offsetWidth;
      }
      row.querySelector('small').textContent = `${f.leftover} of ${s.trays}`;
      row.querySelector('.bar span').style.width = `${s.trays ? Math.round(f.leftover / s.trays * 100) : 0}%`;
      const next = rateRows.children?.[index];
      if (next !== row) rateRows.insertBefore(row, next || null);
    }
  }

  function layoutTimelineEntries(entries, width, start, end) {
    const lanes = [];
    const positions = entries.map(entry => {
      const desired = (entry.time - start) / (end - start) * width - 18;
      const x = Math.max(8, Math.min(width - entry.width - 8, desired));
      const right = x + entry.width;
      let lane = lanes.findIndex(intervals => intervals.every(interval => right + 8 <= interval.x || x >= interval.right + 8));
      if (lane < 0) { lane = lanes.length; lanes.push([]); }
      lanes[lane].push({ x, right });
      return { x, y: 44 + lane * 48 };
    });
    return { positions, height: Math.max(240, 44 + lanes.length * 48 + 24) };
  }

  function layoutTimeline() {
    const timeline = $('timeline'), width = timeline.clientWidth || 320;
    const start = Number(timeline.dataset.start), end = Number(timeline.dataset.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    const chips = [...timeline.querySelectorAll('.tray-chip')];
    const layout = layoutTimelineEntries(chips.map(chip => ({ time: Number(chip.dataset.time), width: chip.offsetWidth })), width, start, end);
    chips.forEach((chip, i) => { chip.style.left = `${layout.positions[i].x}px`; chip.style.top = `${layout.positions[i].y}px`; });
    timeline.style.height = `${layout.height}px`;
    const ticks = Math.max(2, Math.min(6, Math.floor(width / 100)));
    $('axis').style.gridTemplateColumns = `repeat(${ticks}, 1fr)`;
    $('axis').innerHTML = Array.from({ length: ticks }, (_, i) => `<span class="ui-label">${clock(start + i * (end - start) / ticks)}</span>`).join('');
    const now = Math.max(start, Math.min(Date.now(), end));
    const x = Math.max(8, Math.min(width - 8, (now - start) / (end - start) * width));
    $('nowLine').style.setProperty('--x', `${x}px`);
    $('nowLine').classList.toggle('flip', x > width - 80);
    $('nowLabel').textContent = clock(now);
  }

  function renderTimeline(s, observations) {
    const start = s.start ?? Date.now();
    const recent = observations.filter(o => o.status !== 'rejected' && Number.isFinite(Date.parse(o.ts))).slice(-16);
    const latest = Math.max(start, ...recent.map(o => Date.parse(o.ts)));
    const interval = 15 * 60000;
    const end = start + Math.max(SERVICE_MS, Math.ceil((latest - start) / interval) * interval);
    const timeline = $('timeline');
    timeline.dataset.start = start;
    timeline.dataset.end = end;
    $('timelineMeta').textContent = `${clock(start)} – ${clock(end)}`;
    const chips = recent.map(o => {
      const t = Date.parse(o.ts);
      const names = [...new Set((o.foods || []).map(f => String(f.display || f.cls).toLowerCase()))];
      return { key: o.id, time: t, title: `${names.join(', ') || 'no food identified'} · ${hhmm(t)}`, fresh: o._new,
        html: `<span class="dots">${names.slice(0, 3).map(n => `<i style="--c:${color(n)}"></i>`).join('') || `<i style="--c:var(--f-other)"></i>`}</span><b>${escape(o.label)}</b>` };
    });
    reconcileRows(timeline, '.tray-chip', chips, layoutTimeline, $('nowLine'));
  }

  function renderTrays(observations) {
    const list = observations.filter(o => o.status !== 'rejected').slice(-4).reverse();
    $('traysEmpty').hidden = list.length > 0;
    $('latestMeta').textContent = observations.length ? `${observations.length} this service` : '';
    const rows = list.map(o => {
      const foods = (o.foods || []).map(f => `${escape(f.display || f.cls)} ${Number.isFinite(foodGrams(f)) ? '~' + Math.round(foodGrams(f)) + ' g' : ''}`).join(' · ');
      const img = state.fixture ? `<div class="ph" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="7" width="18" height="11" rx="4"/><circle cx="10" cy="12.5" r="2.5"/></svg></div>` : `<img loading="lazy" data-snapshot-id="${escape(o.id)}"${o.source === 'synthetic' ? ` src="/observations/${encodeURIComponent(o.id)}/snapshot.jpg"` : ''} alt="Tray ${escape(o.label)}">`;
      const status = o.status === 'accepted' ? 'Accepted' : o.status === 'pending' ? 'Pending review' : 'Rejected';
      return { key: o.id, fresh: o._new,
        html: `${img}<div><div class="id">${escape(o.label)}</div><div class="foods ui-label">${foods || 'No food identified'}</div></div><div class="right"><span class="pill ${escape(o.status)}">${status}</span><time class="ui-label">${escape(hhmm(Date.parse(o.ts)))}</time></div>` };
    });
    reconcileRows($('trayList'), '.tray', rows);
    mountSnapshotImages();
  }

  const visiblePhotos = new WeakSet();
  const loadingPhotos = new WeakSet();
  async function loadSnapshot(image) {
    if (disposed || !cloudReader || loadingPhotos.has(image) || image.getAttribute('src')) return;
    loadingPhotos.add(image);
    const url = await cloudReader.getSnapshot(image.dataset.snapshotId);
    loadingPhotos.delete(image);
    if (!disposed && image.isConnected && url) image.src = url;
  }
  const photoObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) { visiblePhotos.add(entry.target); loadSnapshot(entry.target); }
      else visiblePhotos.delete(entry.target);
    });
  }, { rootMargin: '100px' }) : null;
  const watchedPhotos = new Set();
  function mountSnapshotImages() {
    if (!cloudReader) return;
    watchedPhotos.forEach(image => {
      if (!image.isConnected) { photoObserver?.unobserve(image); watchedPhotos.delete(image); }
    });
    $('trayList').querySelectorAll?.('img[data-snapshot-id]').forEach(image => {
      if (!watchedPhotos.has(image)) {
        watchedPhotos.add(image);
        if (photoObserver) photoObserver.observe(image);
        else visiblePhotos.add(image);
      }
      // Retry absent photos on later metadata polls, subject to the reader cooldown.
      if (visiblePhotos.has(image)) loadSnapshot(image);
    });
  }

  function renderImpact(s) {
    const total = s.co2e + s.landfill;
    $('fTotal').textContent = total.toFixed(1);
    $('fEmbodied').innerHTML = `${s.co2e.toFixed(1)}<small>kg CO₂e</small>`;
    $('fLandfill').innerHTML = `+${s.landfill.toFixed(1)}<small>kg CO₂e</small>`;
    $('fProductionBar').style.width = `${total ? s.co2e / total * 100 : 0}%`;
    $('fLandfillBar').style.width = `${total ? s.landfill / total * 100 : 0}%`;
    $('fMiles').textContent = `≈ ${(total / 0.39).toFixed(0)} miles of driving`;
    $('fWater').innerHTML = `${Math.round(s.water).toLocaleString()}<small>L</small>`;
    $('fShowers').textContent = `≈ ${Math.round(s.water / 76)} showers`;
    $('fMass').innerHTML = s.grams >= 1000 ? `${(s.grams / 1000).toFixed(2)}<small>kg</small>` : `${Math.round(s.grams)}<small>g</small>`;
    $('fMeals').textContent = `≈ ${(s.grams / 420).toFixed(1)} meals by weight`;
    $('fCost').textContent = '$' + s.cost.toFixed(2);
  }

  let menuReader = null, loadedRun = null;
  function selectedRunChanged(id) {
    // A different run must never inherit the previous run's menu on a failed read.
    if (loadedRun?.id !== id) { loadedRun = null; $('changes').innerHTML = ''; }
    $('nextRun').value = id;
    $('nextSource').textContent = 'SpacetimeDB menu';
    $('nextStatus').textContent = id ? `Loading menu for ${id}…` : 'Select a simulation run to see its menu.';
    $('nextSimulation').href = '/simulation' + (id ? '?run=' + encodeURIComponent(id) : '');
  }
  function renderRunMenu({ selectedId, runs, run }) {
    const picker = $('nextRun');
    picker.innerHTML = '<option value="">Select run</option>' + runs.map(r => `<option value="${escape(r.id)}">${escape(r.id)} · ${escape(r.status)}</option>`).join('');
    if (selectedId && !runs.some(r => r.id === selectedId)) {
      picker.insertAdjacentHTML('beforeend', `<option value="${escape(selectedId)}">${escape(selectedId)} · unavailable</option>`);
    }
    picker.value = selectedId;
    loadedRun = run;
    $('nextSource').textContent = run ? 'SpacetimeDB menu' : selectedId ? 'Run unavailable' : 'Select run';
    $('nextStatus').textContent = run ? `${run.id} · ${run.status}`
      : selectedId ? 'The selected simulation run is unavailable.' : 'Select a simulation run to see its menu.';
    $('changes').innerHTML = run ? run.menu.map(d => `<div class="change"><i class="swatch round" style="--c:${color(d.preferenceKey)}"></i><div><div class="t">${escape(d.name)}</div><div class="e ui-label">${escape(d.description)} · Up to ${d.maxGrams} g per serving</div></div></div>`).join('') : '';
  }
  listen($('nextRun'), 'change', () => globalThis.TraycerSimulationMenu?.selectRun($('nextRun').value));
  let lastSummary = summarize([]);
  let insightsKey = null, insightsGeneratedKey = null, insightsVersion = 0, insightsTimer = null;
  let insightsInFlight = false, insightsShown = false, insightsDue = 0;
  function setInsightsLoading(loading) {
    $('insightsLoading').hidden = !loading;
    $('insightsSummary').hidden = loading;
    $('insightsOutput').setAttribute('aria-busy', String(loading));
    if (loading) $('insightsOutput').setAttribute('aria-label', 'Generating insights');
    else $('insightsOutput').removeAttribute('aria-label');
  }
  function queueInsights() {
    if (disposed || insightsInFlight || insightsTimer !== null || state.fixture || !lastSummary.trays
      || insightsKey === insightsGeneratedKey) return;
    // The first change starts a bounded timer. Further arrivals join that batch
    // without moving its deadline, so continuous traffic cannot starve generation.
    insightsTimer = setTimeout(refreshInsights, Math.max(800, insightsDue - Date.now()));
  }
  async function refreshInsights() {
    insightsTimer = null;
    if (disposed || state.fixture || !lastSummary.trays) return;
    const version = insightsVersion, requestedKey = insightsKey;
    insightsInFlight = true;
    setInsightsLoading(true);
    try {
      const observations = [...state.observations.values()].map(({ label, _new, ...o }) => o);
      const result = await request('/insights', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ observations }) }, 25000);
      if (disposed || version !== insightsVersion) return;
      insightsDue = Date.now() + Math.max(1000, (result.retry_after || result.refresh_after || 15) * 1000);
      if (result.status === 'ready' && typeof result.summary === 'string') {
        $('insightsSummary').textContent = result.summary;
        insightsShown = true;
        insightsGeneratedKey = requestedKey;
        setInsightsLoading(false);
      } else if (result.status === 'waiting') {
        // Keep the last completed summary during the cooldown; only the next
        // actual generation replaces it with shimmer bars.
        setInsightsLoading(!insightsShown);
      } else {
        $('insightsSummary').textContent = result.status === 'empty'
          ? 'Waiting for tray captures.' : 'Insights are temporarily unavailable.';
        setInsightsLoading(false);
      }
    } catch {
      if (disposed || version !== insightsVersion) return;
      insightsDue = Date.now() + 15000;
      if (!insightsShown) $('insightsSummary').textContent = 'Insights are temporarily unavailable.';
      setInsightsLoading(false);
    } finally {
      insightsInFlight = false;
      // If data arrived during generation, show the completed snapshot and
      // schedule one follow-up from the latest totals after the cooldown.
      queueInsights();
    }
  }
  function renderInsights(s) {
    const foods = [...s.foods].sort((a, b) => b.grams - a.grams || a.name.localeCompare(b.name));
    const top = foods[0];
    $('insightsGlance').innerHTML = s.trays ? [
      `<li><strong class="num">${fmtKg(s.grams)}</strong> of food left</li>`,
      top && s.grams > 0
        ? `<li><strong>${escape(top.name)}</strong> leads with <strong class="num">${Math.round(top.grams / s.grams * 100)}%</strong> of leftovers</li>`
        : '<li>No food left on these trays</li>',
      `<li><strong class="num">${Math.round(s.perTray)} g</strong> per tray</li>`,
    ].join('') : '<li>Waiting for tray captures.</li>';
    const key = JSON.stringify([state.service?.id, state.fixture, s.trays, s.pending, s.grams, foods.map(f => [f.name, f.grams])]);
    if (key === insightsKey) return;
    insightsKey = key;
    if (state.fixture || !s.trays) {
      insightsVersion++;
      clearTimeout(insightsTimer);
      insightsTimer = null;
      insightsGeneratedKey = null;
      insightsShown = false;
      insightsDue = 0;
      setInsightsLoading(false);
      $('insightsSummary').textContent = state.fixture ? 'Connect the camera service for insights.' : 'Waiting for tray captures.';
      return;
    }
    if (!insightsShown) setInsightsLoading(true);
    queueInsights();
  }
  function render() {
    const observations = [...state.observations.values()].sort((a, b) => a.ts.localeCompare(b.ts));
    observations.forEach((o, i) => { o.label = `T-${String(i + 1).padStart(3, '0')}`; });
    const s = summarize(observations);
    lastSummary = s;
    renderInsights(s);
    renderFoods(s); renderTimeline(s, observations); renderTrays(observations);
    animateSummary(s);
    observations.forEach(o => { o._new = false; });
    $('serviceMeta').textContent = state.fixture ? 'Sample service'
      : state.cloudStatus === 'connecting' ? 'Connecting to cloud…'
      : ['unavailable', 'cached'].includes(state.cloudStatus) ? (state.service ? `${state.service.name || 'Current'} service` : '—')
      : state.service ? `${state.service.name || 'Current'} service · Cloud connected` : 'No open service';
    $('sourceTag').hidden = !state.fixture;
  }

  async function request(path, options = {}, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(path, { cache: 'no-store', ...options, signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.detail || 'Request failed.');
      return data;
    } finally { clearTimeout(timer); }
  }
  let snapshotVersion = 0;
  function cloudSnapshot({ service, observations, cached = false }) {
    if (disposed) return;
    snapshotVersion++;
    const serviceChanged = String(state.service?.id ?? '') !== String(service?.id ?? '');
    if (serviceChanged) {
      cloudReader?.clearPhotos();
      state.observations.clear();
      insightsVersion++;
      clearTimeout(insightsTimer);
      insightsTimer = null;
      insightsGeneratedKey = null;
      insightsShown = false;
      insightsDue = 0;
      state.service = service;
      // Clear a previous service immediately, including in-flight insight text.
      render();
    }
    const previous = state.observations;
    state.observations = new Map(observations.map(o => {
      const old = previous.get(o.id);
      const { label, _new, ...clean } = old || {};
      return [o.id, old && JSON.stringify(clean) === JSON.stringify(o) ? old : {
        ...o, _new: !serviceChanged && !old,
      }];
    }));
    state.service = service;
    state.fixture = false;
    state.cloudStatus = cached ? 'cached' : 'connected';
    render();
  }
  let cloudReader = null;
  const disposePhotos = () => { photoObserver?.disconnect(); watchedPhotos.clear(); cloudReader?.dispose(); };
  if (scope) scope.onDispose(disposePhotos);
  else if (window.addEventListener) listen(window, 'pagehide', disposePhotos);
  if (location.protocol === 'file:') {
    state.fixture = true;
    fixtures().forEach(o => state.observations.set(o.id, o));
  } else if (globalThis.TraycerCloudObservations) {
    cloudReader = globalThis.TraycerCloudObservations.create(scope, {
      onSnapshot: cloudSnapshot,
      onError: error => {
        console.warn('Cloud camera:', error);
        if (disposed) return;
        const version = ++snapshotVersion;
        void request('/core-loop/camera').then(data => {
          if (!disposed && version === snapshotVersion) cloudSnapshot({ ...data, cached: true });
        }).catch(error => console.warn('Cached camera:', error));
        state.cloudStatus = 'unavailable';
        render();
      },
    });
    listen(document, 'visibilitychange', () => {
      if (!document.hidden) cloudReader.refresh();
    });
  } else {
    state.cloudStatus = 'unavailable';
  }
  (scope ? scope.root : document).querySelectorAll('.pills button').forEach(b => listen(b, 'click', () => { (scope ? scope.root : document).querySelectorAll('.pills button').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => renderBins(displayed || lastSummary)).observe($('bins'));
    let timelineWidth = 0;
    new ResizeObserver(entries => {
      const width = entries[0].contentRect.width;
      if (width !== timelineWidth) { timelineWidth = width; layoutTimeline(); }
    }).observe($('timeline'));
  }
  if (location.protocol === 'file:' || !globalThis.TraycerSimulationMenu || !globalThis.TraycerCloudObservations?.createSql) {
    $('nextRun').disabled = true;
    $('nextSource').textContent = 'Unavailable';
    $('nextStatus').textContent = 'Open the website to load the selected simulation menu from SpacetimeDB.';
  } else {
    menuReader = globalThis.TraycerSimulationMenu.create(scope, {
      onSelection: selectedRunChanged,
      onSnapshot: data => { if (!disposed) renderRunMenu(data); },
      onError: (_error, id) => {
        if (disposed) return;
        const retained = loadedRun?.id === id;
        if (!retained) { loadedRun = null; $('changes').innerHTML = ''; }
        $('nextSource').textContent = retained ? 'Last loaded menu' : 'Unavailable';
        $('nextStatus').textContent = retained ? `Could not refresh ${id}. Showing its last loaded menu.`
          : 'Could not load the selected simulation menu from SpacetimeDB.';
      },
    });
    listen(document, 'visibilitychange', () => { if (!document.hidden) void menuReader.refresh(); });
    if (!scope && window.addEventListener) listen(window, 'pagehide', () => menuReader.dispose());
  }
  render();
  if (typeof globalThis !== 'undefined') globalThis.TraycerDashboard = { summarize, foodGrams, fixtures, layoutTimelineEntries, kpiTrends };
});
