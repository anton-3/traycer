// Direct browser reads from the camera database. No camera API or privileged
// credential is needed to load a service's persisted captures.
(() => {
  'use strict';
  const URL = 'https://maincloud.spacetimedb.com';
  const DATABASE = 'traycer-camera';
  const TOKEN_KEY = `traycer:cloud-reader:${URL}:${DATABASE}`;
  function rows(result) {
    const statement = Array.isArray(result) && result[0];
    if (!statement || !Array.isArray(statement.rows) || !Array.isArray(statement.schema?.elements)) {
      throw new Error('Invalid cloud response');
    }
    const names = statement.schema.elements.map(element => typeof element.name === 'string'
      ? element.name : element.name?.some);
    if (names.some(name => typeof name !== 'string')) throw new Error('Invalid cloud columns');
    return statement.rows.map(row => {
      if (!Array.isArray(row) || row.length !== names.length) throw new Error('Invalid cloud row');
      return Object.fromEntries(names.map((name, i) => [name, row[i]]));
    });
  }
  function create(scope, { onSnapshot, onError }) {
    const fetch = scope ? scope.fetch : globalThis.fetch;
    const timeout = scope ? scope.timeout : globalThis.setTimeout;
    const clear = scope ? scope.clearTimeout : globalThis.clearTimeout;
    let token = null, disposed = false, timer = null, inFlight = null;
    const controllers = new Set();
    try { token = globalThis.localStorage?.getItem(TOKEN_KEY) || null; } catch { /* private browsing */ }
    async function request(path, options) {
      const controller = new AbortController();
      controllers.add(controller);
      const deadline = timeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(URL + path, { cache: 'no-store', ...options, signal: controller.signal });
        let data = null;
        // Consume error bodies too so the navigation scope releases its request.
        // Maincloud can return plain text for errors; that text stays out of UI.
        try { data = await response.json(); }
        catch (error) { if (response.ok || error.name === 'AbortError') throw error; }
        return { ok: response.ok, status: response.status, data };
      } finally { clear(deadline); controllers.delete(controller); }
    }
    async function identity() {
      const response = await request('/v1/identity', { method: 'POST' });
      if (!response.ok) throw new Error('Cloud identity unavailable');
      const data = response.data;
      if (typeof data.token !== 'string' || !data.token) throw new Error('Invalid cloud identity');
      token = data.token;
      try { globalThis.localStorage?.setItem(TOKEN_KEY, token); } catch { /* in-memory token still works */ }
    }
    async function sql(query) {
      if (!token) await identity();
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await request(`/v1/database/${DATABASE}/sql`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'text/plain' }, body: query,
        });
        if ((response.status === 401 || response.status === 403) && attempt === 0) {
          await identity();
          continue;
        }
        if (!response.ok) throw new Error('Cloud query unavailable');
        return rows(response.data);
      }
    }
    async function read() {
      try {
        const services = await sql('SELECT * FROM service WHERE is_open = true');
        // If a database contains more than one open service, use the latest.
        services.forEach(service => {
          if (!((typeof service.id === 'number' && Number.isSafeInteger(service.id)) || typeof service.id === 'string')
            || !/^\d+$/.test(String(service.id))) throw new Error('Invalid cloud service');
        });
        services.sort((a, b) => String(b.id).length - String(a.id).length || String(b.id).localeCompare(String(a.id)));
        const service = services[0] || null;
        let observations = [];
        if (service) {
          const captures = await sql(`SELECT json FROM tray_observation WHERE service_id = ${service.id}`);
          observations = captures.map(row => {
            const observation = JSON.parse(row.json);
            if (!observation || typeof observation.id !== 'string' || !observation.id
              || typeof observation.ts !== 'string' || !Number.isFinite(Date.parse(observation.ts))
              || !Array.isArray(observation.foods) || observation.foods.some(food => !food || typeof food !== 'object' || Array.isArray(food))
              || !['pending', 'accepted', 'rejected'].includes(observation.status)) throw new Error('Invalid cloud capture');
            return observation;
          }).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, 1000);
        }
        if (!disposed) onSnapshot({ service, observations });
      } catch (error) {
        if (!disposed) onError(error);
      } finally {
        inFlight = null;
        if (!disposed) timer = timeout(refresh, 3000);
      }
    }
    function refresh() {
      if (disposed) return Promise.resolve();
      if (inFlight) return inFlight;
      clear(timer);
      timer = null;
      inFlight = read();
      return inFlight;
    }
    function dispose() {
      disposed = true;
      clear(timer);
      controllers.forEach(controller => controller.abort());
    }
    if (scope) scope.onDispose(dispose);
    refresh();
    return { refresh, dispose };
  }
  globalThis.TraycerCloudObservations = { create };
})();
