// Public Maincloud menu projection and the website's explicit simulation selection.
(() => {
  'use strict';
  const URI = 'wss://maincloud.spacetimedb.com', DATABASE = 'traycer-agent-sim';
  const KEY = `traycer:selected-run:${URI}:${DATABASE}`;
  const validId = id => typeof id === 'string' && /^[-a-zA-Z0-9_]{1,80}$/.test(id);
  let selected = null;
  function getSelectedRun() {
    if (selected !== null) return selected;
    try { const id = globalThis.localStorage?.getItem(KEY); if (id === '' || validId(id)) return id; } catch {}
    // The saved handoff may supply a run ID, but never supplies the menu here.
    try { const id = JSON.parse(globalThis.localStorage?.getItem('traycer:demo-bundle') || 'null')?.previewRunId;
      if (validId(id)) return id;
    } catch {}
    return '';
  }
  function selectRun(id) {
    if (id !== '' && !validId(id)) return false;
    selected = id;
    try { globalThis.localStorage?.setItem(KEY, id); } catch {}
    try {
      const url = new URL(location.href);
      if (id) url.searchParams.set('run', id); else url.searchParams.delete('run');
      globalThis.history?.replaceState(globalThis.history.state, '', url.href);
    } catch { /* remembered selection still works without history access */ }
    window.dispatchEvent(new CustomEvent('traycer:simulation-selection', { detail: { runId: id } }));
    return true;
  }
  function fromLocation() {
    const id = new URLSearchParams(location.search).get('run');
    if (id !== null) { if (!selectRun(id)) return id; }
    return getSelectedRun();
  }
  function menu(row) {
    const config = JSON.parse(row.config_json);
    if (!Array.isArray(config?.menu) || !config.menu.length || config.menu.some(d => !d
      || !validId(d.id) || typeof d.name !== 'string' || !d.name || typeof d.description !== 'string'
      || !Number.isInteger(d.maxGrams) || d.maxGrams <= 0)) throw new Error('Invalid simulation menu');
    return { id: row.run_id, status: row.status, menu: config.menu };
  }
  function create(scope, { onSnapshot, onError, onSelection }) {
    const timeout = scope ? scope.timeout : globalThis.setTimeout;
    const clear = scope ? scope.clearTimeout : globalThis.clearTimeout;
    const listen = scope ? scope.listen : (target, type, fn) => target.addEventListener(type, fn);
    const client = globalThis.TraycerCloudObservations.createSql(scope, DATABASE);
    let runId = fromLocation(), rows = null, disposed = false, timer = null, inFlight = null;
    function publish() {
      if (disposed || !rows) return;
      if (runId && !validId(runId)) throw new Error('Invalid selected simulation run');
      const row = rows.find(r => r.run_id === runId);
      onSnapshot({ selectedId: runId, runs: rows.map(r => ({ id: r.run_id, status: r.status })), run: row ? menu(row) : null });
    }
    async function read() {
      try {
        const result = await client.sql('SELECT run_id, status, config_json FROM sim_run');
        if (disposed) return;
        if (result.some(r => !validId(r.run_id) || typeof r.status !== 'string' || typeof r.config_json !== 'string')) {
          throw new Error('Invalid simulation runs');
        }
        rows = result;
        publish();
      } catch (error) { if (!disposed) onError(error, runId); }
      finally { inFlight = null; if (!disposed) timer = timeout(refresh, 5000); }
    }
    function refresh() {
      if (disposed) return Promise.resolve();
      if (inFlight) return inFlight;
      clear(timer); timer = null;
      inFlight = read(); return inFlight;
    }
    const selectionChanged = () => {
      const next = getSelectedRun();
      if (next !== runId) { runId = next; onSelection(runId); }
      try { publish(); } catch (error) { onError(error, runId); }
      void refresh();
    };
    const storageChanged = event => {
      if (event.key === KEY || event.key === null) { selected = null; selectRun(getSelectedRun()); }
    };
    listen(window, 'traycer:simulation-selection', selectionChanged);
    listen(window, 'storage', storageChanged);
    function dispose() {
      disposed = true; clear(timer); client.dispose();
      if (!scope) {
        window.removeEventListener('traycer:simulation-selection', selectionChanged);
        window.removeEventListener('storage', storageChanged);
      }
    }
    if (scope) scope.onDispose(dispose);
    onSelection(runId);
    void refresh();
    return { refresh, dispose };
  }
  globalThis.TraycerSimulationMenu = { create, getSelectedRun, selectRun, fromLocation, validId, URI, DATABASE };
})();
