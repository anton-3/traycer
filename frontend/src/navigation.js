/* Persistent shell navigation and page-owned resource lifetimes. */
(() => {
  'use strict';
  const controllers = new Map();

  function createScope(root) {
    let active = true;
    const timeouts = new Set(), intervals = new Set(), sockets = new Set(), observers = new Set(), requests = new Set(), cleanups = [];
    const abortError = () => Object.assign(new Error('Page was closed.'), { name: 'AbortError' });
    const scope = {
      root,
      get active() { return active; },
      timeout(callback, delay, ...args) {
        if (!active) return null;
        const id = globalThis.setTimeout(() => { timeouts.delete(id); if (active) callback(...args); }, delay);
        timeouts.add(id);
        return id;
      },
      clearTimeout(id) { timeouts.delete(id); globalThis.clearTimeout(id); },
      interval(callback, delay, ...args) {
        if (!active) return null;
        const id = globalThis.setInterval(() => { if (active) callback(...args); }, delay);
        intervals.add(id);
        return id;
      },
      clearInterval(id) { intervals.delete(id); globalThis.clearInterval(id); },
      listen(target, type, callback, options) {
        const guarded = (...args) => active && callback(...args);
        target.addEventListener(type, guarded, options);
        cleanups.push(() => target.removeEventListener(type, guarded, options));
      },
      onDispose(cleanup) { cleanups.push(cleanup); },
      async fetch(url, options = {}) {
        if (!active) throw abortError();
        const controller = new AbortController();
        const signal = options.signal;
        const abort = () => controller.abort();
        if (signal?.aborted) abort();
        else signal?.addEventListener('abort', abort, { once: true });
        const release = () => { requests.delete(controller); signal?.removeEventListener('abort', abort); };
        requests.add(controller);
        try {
          const response = await globalThis.fetch(url, { ...options, signal: controller.signal });
          if (!active) throw abortError();
          // Keep the controller until the JSON body has been consumed, too.
          return new Proxy(response, {
            get(target, key) {
              if (key === 'json') return async () => {
                try { const data = await target.json(); if (!active) throw abortError(); return data; }
                finally { release(); }
              };
              const value = Reflect.get(target, key, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        } catch (error) { release(); throw error; }
      },
      WebSocket: function (...args) {
        if (!active) throw abortError();
        const socket = new globalThis.WebSocket(...args);
        sockets.add(socket);
        socket.addEventListener?.('close', () => sockets.delete(socket), { once: true });
        return socket;
      },
      ResizeObserver: globalThis.ResizeObserver ? function (callback) {
        const observer = new globalThis.ResizeObserver((...args) => { if (active) callback(...args); });
        observers.add(observer);
        return observer;
      } : undefined,
      dispose() {
        if (!active) return;
        active = false;
        timeouts.forEach(id => globalThis.clearTimeout(id));
        intervals.forEach(id => globalThis.clearInterval(id));
        sockets.forEach(socket => {
          socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
          socket.close();
        });
        observers.forEach(observer => observer.disconnect());
        requests.forEach(controller => controller.abort());
        cleanups.forEach(cleanup => cleanup());
        // Terminate streaming images and an explicitly loaded simulation frame.
        root.querySelectorAll('img, iframe').forEach(element => {
          if (element.tagName === 'IFRAME') element.src = 'about:blank';
          else element.removeAttribute('src');
        });
        if (document.fullscreenElement && root.contains(document.fullscreenElement)) document.exitFullscreen?.().catch(() => {});
        timeouts.clear(); intervals.clear(); sockets.clear(); observers.clear(); requests.clear(); cleanups.length = 0;
      },
    };
    return scope;
  }

  function start({ routes, initialPath }) {
    const initial = routes[location.pathname];
    if (!initial || !controllers.has(location.pathname)) {
      // Standalone HTML/file previews still mount their own page without routing.
      if (controllers.has(initialPath)) controllers.get(initialPath)(createScope(document.querySelector('main')));
      return;
    }
    let main = document.querySelector('main');
    let currentPath = location.pathname + location.search;
    let scope = createScope(main);
    let generation = 0, transition = null, fallbackAnimation = null, serial = 0;
    const scrollPositions = new Map();
    const entryKey = () => `traycer-${Date.now()}-${++serial}`;
    let currentKey = history.state?.traycerKey || entryKey();
    history.replaceState({ ...history.state, traycerKey: currentKey }, '', location.href);
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    controllers.get(location.pathname)(scope);
    // A run-picker change updates the query without replacing the current page.
    currentPath = location.pathname + location.search;
    window.addEventListener('traycer:simulation-selection', () => { currentPath = location.pathname + location.search; });

    function rememberScroll() { scrollPositions.set(currentKey, [window.scrollX, window.scrollY]); }
    function updateShell(route, path) {
      document.title = route.title;
      document.querySelectorAll('.nav-shell a').forEach(link => {
        if (new URL(link.href, location.href).pathname === path) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      });
      const skip = document.querySelector('.skip-link');
      if (skip && route.skipLabel) skip.textContent = route.skipLabel;
    }
    function placeFocusAndScroll(url, position, focus) {
      let target = null;
      if (url.hash) {
        try { target = document.getElementById(decodeURIComponent(url.hash.slice(1))); } catch { /* Invalid fragments behave like a missing anchor. */ }
      }
      if (focus) {
        const destination = target || main;
        const hadTabindex = destination.hasAttribute('tabindex');
        if (!hadTabindex) destination.setAttribute('tabindex', '-1');
        destination.focus({ preventScroll: true });
        if (!hadTabindex) destination.addEventListener('blur', () => destination.removeAttribute('tabindex'), { once: true });
      }
      if (position) window.scrollTo({ left: position[0], top: position[1], behavior: 'instant' });
      else if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' });
      else window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
      rememberScroll();
    }

    async function navigate(input, { history: historyMode = 'push', scroll, focus = true, force = false } = {}) {
      const url = new URL(input, location.href);
      const route = url.origin === location.origin && routes[url.pathname];
      if (!route || !controllers.has(url.pathname)) { location.assign(url.href); return; }
      const version = ++generation;
      transition?.skipTransition();
      fallbackAnimation?.cancel();
      rememberScroll();
      const path = url.pathname + url.search;
      const commitHistory = () => {
        if (historyMode === 'push') {
          currentKey = entryKey();
          history.pushState({ traycerKey: currentKey }, '', url.href);
        } else {
          currentKey = history.state?.traycerKey || entryKey();
          if (!history.state?.traycerKey) history.replaceState({ ...history.state, traycerKey: currentKey }, '', url.href);
        }
      };
      if (path === currentPath && !force) {
        transition = null;
        fallbackAnimation = null;
        document.documentElement.removeAttribute('data-route-transition');
        commitHistory();
        placeFocusAndScroll(url, scroll, focus);
        return;
      }
      try {
        const template = document.createElement('template');
        template.innerHTML = route.html;
        const next = template.content.querySelector('main')?.cloneNode(true);
        if (!next) throw new Error('Page template is missing its main content.');
        // Keep entrance effects disabled for this main's entire lifetime. Removing
        // the temporary transition flag otherwise restarts them after the crossfade.
        next.setAttribute('data-route-mounted', '');
        const commit = () => {
          if (version !== generation) return;
          scope.dispose();
          commitHistory();
          main.replaceWith(next);
          main = next;
          currentPath = path;
          updateShell(route, url.pathname);
          scope = createScope(main);
          controllers.get(url.pathname)(scope);
          placeFocusAndScroll(url, scroll, focus);
          document.dispatchEvent(new CustomEvent('traycer:pagechange', { detail: { path: url.pathname, main } }));
        };
        document.documentElement.setAttribute('data-route-transition', '');
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (document.startViewTransition && !reduced) {
          const running = document.startViewTransition(commit);
          transition = running;
          running.ready?.catch(() => {});
          const finished = running.finished.catch(() => {});
          // A superseding navigation can skip the animation without preventing its update.
          await running.updateCallbackDone;
          await finished;
        } else {
          commit();
          if (!reduced && main.animate && version === generation) {
            const running = main.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
              { duration: 220, easing: 'cubic-bezier(.16,1,.3,1)' });
            fallbackAnimation = running;
            await running.finished.catch(() => {});
          }
        }
      } catch (error) {
        if (version === generation) location.assign(url.href);
      } finally {
        if (version === generation) {
          transition = null;
          fallbackAnimation = null;
          document.documentElement.removeAttribute('data-route-transition');
        }
      }
    }

    document.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a[href]');
      if (!link || link.hasAttribute('download') || (link.target && link.target !== '_self')) return;
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin || !routes[url.pathname]) return;
      event.preventDefault();
      void navigate(url.href, { history: url.href === location.href ? 'none' : 'push' });
    });
    window.addEventListener('scroll', rememberScroll, { passive: true });
    window.addEventListener('popstate', () => {
      const saved = scrollPositions.get(history.state?.traycerKey);
      void navigate(location.href, { history: 'none', scroll: saved, focus: false });
    });
    window.addEventListener('pagehide', () => {
      // Skipping a native transition still schedules its update callback.
      // Invalidate that callback before releasing the page's resources.
      generation++;
      transition?.skipTransition();
      fallbackAnimation?.cancel();
      transition = fallbackAnimation = null;
      document.documentElement.removeAttribute('data-route-transition');
      scope.dispose();
    });
    // A restored back/forward-cache document has a live shell but needs fresh page resources.
    window.addEventListener('pageshow', event => {
      if (!event.persisted || scope.active) return;
      void navigate(location.href, { history: 'none', scroll: [window.scrollX, window.scrollY], focus: false, force: true });
    });
    rememberScroll();
    updateShell(initial, location.pathname);
    return { navigate, get scope() { return scope; } };
  }

  globalThis.TraycerNavigation = { register: (path, mount) => controllers.set(path, mount), createScope, start };
})();
