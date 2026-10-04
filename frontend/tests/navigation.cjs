// Same-document navigation and page resource lifetime, without browser or npm dependencies.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
const tick = () => new Promise(setImmediate);
const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

class Events {
  constructor() { this.events = new Map(); }
  addEventListener(type, fn, options = {}) {
    if (options.signal?.aborted) return;
    const listeners = this.events.get(type) || [];
    listeners.push({ fn, once: !!options.once });
    this.events.set(type, listeners);
    options.signal?.addEventListener('abort', () => this.removeEventListener(type, fn), { once: true });
  }
  removeEventListener(type, fn) {
    this.events.set(type, (this.events.get(type) || []).filter(item => item.fn !== fn));
  }
  dispatchEvent(event) {
    event.target ||= this;
    event.preventDefault ||= function () { this.defaultPrevented = true; };
    for (const item of [...(this.events.get(event.type) || [])]) {
      if (item.once) this.removeEventListener(event.type, item.fn);
      item.fn.call(this, event);
    }
    return !event.defaultPrevented;
  }
}

class Element extends Events {
  constructor(tagName = 'div', ownerDocument) {
    super();
    this.tagName = tagName.toUpperCase();
    this.nodeType = 1;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } };
    this.classList = {
      contains: value => this.className.split(/\s+/).includes(value),
      add: (...values) => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), ...values])].join(' '); },
      remove: (...values) => { this.className = this.className.split(/\s+/).filter(value => !values.includes(value)).join(' '); },
      toggle: (value, force) => {
        const add = force ?? !this.classList.contains(value);
        this.classList[add ? 'add' : 'remove'](value);
        return add;
      },
    };
    this.clientWidth = 800;
    this.hidden = false;
    this._text = '';
  }
  get id() { return this.getAttribute('id') || ''; }
  set id(value) { this.setAttribute('id', value); }
  get className() { return this.getAttribute('class') || ''; }
  set className(value) { this.setAttribute('class', value); }
  get href() { return new URL(this.getAttribute('href') || '', this.ownerDocument?.location?.href || 'http://localhost:8000/').href; }
  set href(value) { this.setAttribute('href', value); }
  get src() { return this.getAttribute('src') || ''; }
  set src(value) { this.setAttribute('src', value); }
  get target() { return this.getAttribute('target') || ''; }
  set target(value) { this.setAttribute('target', value); }
  get parentElement() { return this.parentNode; }
  get firstElementChild() { return this.children[0] || null; }
  get childNodes() { return this.children; }
  get isConnected() { return !!this.closest('html'); }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.children = []; this._text = String(value); }
  get innerHTML() { return this._html || ''; }
  set innerHTML(value) { this._html = String(value); this.children = []; this._text = ''; parseInto(this, this._html); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = String(value);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name.startsWith('data-')) delete this.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())];
  }
  appendChild(child) { child.remove(); this.children.push(child); child.parentNode = this; return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  removeChild(child) { const index = this.children.indexOf(child); if (index >= 0) this.children.splice(index, 1); child.parentNode = null; return child; }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren(...children) { this.children.forEach(child => { child.parentNode = null; }); this.children = []; this._text = ''; this.append(...children); }
  replaceWith(replacement) {
    const parent = this.parentNode;
    const index = parent.children.indexOf(this);
    replacement.remove();
    parent.children[index] = replacement;
    replacement.parentNode = parent;
    this.parentNode = null;
  }
  insertBefore(child, sibling) {
    child.remove();
    const index = sibling ? this.children.indexOf(sibling) : this.children.length;
    this.children.splice(index, 0, child);
    child.parentNode = this;
  }
  insertAdjacentHTML(position, html) {
    if (position === 'beforeend') { parseInto(this, html); return; }
    const fragment = new Element('fragment', this.ownerDocument);
    parseInto(fragment, html);
    const parent = position === 'beforebegin' || position === 'afterend' ? this.parentNode : this;
    const next = position === 'beforebegin' ? this : position === 'afterbegin' ? this.children[0] : parent.children[parent.children.indexOf(this) + 1];
    [...fragment.children].forEach(child => parent.insertBefore(child, next));
  }
  matches(selector) {
    return selector.split(',').some(part => {
      const pieces = part.trim().split(/\s+/);
      const simple = pieces.pop();
      if (!simpleMatches(this, simple)) return false;
      let ancestor = this.parentNode;
      while (pieces.length) {
        const expected = pieces.pop();
        while (ancestor && !simpleMatches(ancestor, expected)) ancestor = ancestor.parentNode;
        if (!ancestor) return false;
        ancestor = ancestor.parentNode;
      }
      return true;
    });
  }
  closest(selector) { for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node; return null; }
  querySelectorAll(selector) {
    const matches = [];
    for (const child of this.children) { if (child.matches(selector)) matches.push(child); matches.push(...child.querySelectorAll(selector)); }
    return matches;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView(options) { this.scrolled = options || true; }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: 400 }; }
  cloneNode(deep) {
    const clone = new Element(this.tagName, this.ownerDocument);
    for (const [name, value] of this.attributes) clone.setAttribute(name, value);
    clone._text = this._text;
    if (deep) this.children.forEach(child => clone.appendChild(child.cloneNode(true)));
    return clone;
  }
}

function simpleMatches(node, selector) {
  if (!selector) return false;
  const tag = selector.match(/^[a-z][\w-]*/i)?.[0];
  if (tag && node.tagName !== tag.toUpperCase()) return false;
  for (const [, id] of selector.matchAll(/#([\w-]+)/g)) if (node.id !== id) return false;
  for (const [, cls] of selector.matchAll(/\.([\w-]+)/g)) if (!node.classList.contains(cls)) return false;
  for (const [, name, value] of selector.matchAll(/\[([\w-]+)(?:=["']?([^\]"']*)["']?)?\]/g)) {
    if (!node.hasAttribute(name) || (value !== undefined && node.getAttribute(name) !== value)) return false;
  }
  return true;
}

function parseInto(root, html) {
  const stack = [root];
  for (const token of String(html).match(/<!--[\s\S]*?-->|<![^>]*>|<[^>]*>|[^<]+/g) || []) {
    if (token.startsWith('<!')) continue;
    if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
    if (token.startsWith('<')) {
      const tag = token.match(/^<([\w-]+)/)?.[1];
      if (!tag) continue;
      const node = new Element(tag, root.ownerDocument);
      const attrs = token.slice(tag.length + 1, token.endsWith('/>') ? -2 : -1);
      for (const [, name, double, single, bare] of attrs.matchAll(/([^\s=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g)) node.setAttribute(name, double ?? single ?? bare ?? '');
      stack.at(-1).appendChild(node);
      if (!voidTags.has(tag.toLowerCase()) && !token.endsWith('/>')) stack.push(node);
    } else stack.at(-1)._text += token;
  }
}

class Document extends Events {
  constructor(html, location) {
    super();
    this.location = location;
    this.readyState = 'complete';
    const root = new Element('document', this);
    parseInto(root, html);
    this.documentElement = root.querySelector('html');
    this.body = root.querySelector('body');
    this.head = root.querySelector('head');
    this.title = root.querySelector('title')?.textContent || '';
  }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  getElementById(id) { return this.querySelector('#' + id); }
  createElement(tag) {
    const node = new Element(tag, this);
    if (tag === 'template') {
      node.content = new Element('fragment', this);
      Object.defineProperty(node, 'innerHTML', { set: html => { node.content.innerHTML = html; } });
    }
    return node;
  }
  importNode(node, deep) {
    const clone = node.cloneNode(deep);
    const adopt = element => { element.ownerDocument = this; element.children.forEach(adopt); };
    adopt(clone);
    return clone;
  }
}

function createHarness(initial = '/live', options = {}) {
  const files = { '/live': 'index.html', '/dashboard': 'dashboard.html', '/simulation': 'simulation.html' };
  let current = new URL(initial, 'http://localhost:8000');
  const hardNavigations = [];
  const location = {};
  for (const key of ['href', 'origin', 'protocol', 'host', 'hostname', 'pathname', 'search', 'hash']) {
    Object.defineProperty(location, key, { get: () => current[key], set: value => { current[key] = value; hardNavigations.push(current.href); } });
  }
  location.assign = value => { current = new URL(value, current); hardNavigations.push(current.href); };
  location.replace = location.assign;
  const document = new Document(read(options.pageFile || files[current.pathname] || 'index.html'), location);
  const window = new Events();
  const historyEntries = [{ url: current.href, state: null }];
  let historyIndex = 0;
  const history = {
    get state() { return historyEntries[historyIndex].state; },
    pushState(state, _, url) { current = new URL(url || current.href, current); historyEntries.splice(++historyIndex, Infinity, { url: current.href, state }); },
    replaceState(state, _, url) { current = new URL(url || current.href, current); historyEntries[historyIndex] = { url: current.href, state }; },
    go(delta) {
      if (historyIndex + delta < 0 || historyIndex + delta >= historyEntries.length) return;
      historyIndex += delta;
      current = new URL(historyEntries[historyIndex].url);
      window.dispatchEvent({ type: 'popstate', state: history.state });
    },
    back() { this.go(-1); }, forward() { this.go(1); },
  };
  let nextTimer = 0;
  const timers = new Map(), frames = new Map(), sockets = [], observers = [], requests = [], scrolls = [];
  const timer = (fn, ms, interval = false) => { const id = ++nextTimer; timers.set(id, { fn, ms, interval }); return id; };
  const clearTimer = id => timers.delete(id);
  const fetch = (url, init = {}) => {
    const absolute = new URL(url, current);
    const request = { url: absolute, init, settled: false };
    requests.push(request);
    return new Promise((resolve, reject) => {
      request.resolve = response => { request.settled = true; resolve(response); };
      request.reject = error => { request.settled = true; reject(error); };
      // A deliberately late response can still be delivered to test stale-result guards.
      if (options.rejectAborted !== false) init.signal?.addEventListener('abort', () => request.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
      if (options.autoFetch !== false) {
        if (files[absolute.pathname]) request.resolve({ ok: true, url: absolute.href, text: async () => read(files[absolute.pathname]), headers: { get: () => 'text/html' } });
        else if (!options.deferAPI) request.resolve({ ok: true, json: async () => absolute.pathname === '/health' ? { connected: false, mode: 'live' } : [] });
      }
    });
  };
  class Socket {
    constructor(url) { this.url = url; this.readyState = 1; this.closed = false; sockets.push(this); }
    close() { this.closed = true; this.readyState = 3; this.onclose?.(); }
  }
  class Observer {
    constructor(fn) { this.fn = fn; this.disconnected = false; observers.push(this); }
    observe(node) { this.node = node; }
    disconnect() { this.disconnected = true; }
  }
  const matchMedia = query => Object.assign(new Events(), { matches: query.includes('reduce') && !query.includes('no-preference'), media: query });
  const context = {
    console, URL, URLSearchParams, AbortController, DOMException, Date, Map, Set, Number, String, Math, JSON, Error, Array, Object, Promise, Intl,
    document, location, history, window, fetch, WebSocket: Socket, ResizeObserver: Observer, matchMedia,
    Element, HTMLElement: Element,
    DOMParser: class { parseFromString(html) { return new Document(html, location); } },
    CustomEvent: class { constructor(type, options = {}) { this.type = type; Object.assign(this, options); } },
    setTimeout: (fn, ms) => timer(fn, ms), clearTimeout: clearTimer,
    setInterval: (fn, ms) => timer(fn, ms, true), clearInterval: clearTimer,
    requestAnimationFrame: fn => { const id = ++nextTimer; frames.set(id, fn); return id; }, cancelAnimationFrame: id => frames.delete(id),
  };
  Object.assign(window, context, { scrollX: 0, scrollY: 0, scrollTo: (...args) => {
    scrolls.push(args);
    context.scrollX = typeof args[0] === 'object' ? args[0].left || 0 : args[0];
    context.scrollY = typeof args[0] === 'object' ? args[0].top || 0 : args[1];
  } });
  context.addEventListener = window.addEventListener.bind(window);
  context.removeEventListener = window.removeEventListener.bind(window);
  context.dispatchEvent = window.dispatchEvent.bind(window);
  context.scrollTo = window.scrollTo;
  context.scrollX = 0;
  context.scrollY = 0;
  context.window = context;
  context.globalThis = context;
  // The dashboard reads SpacetimeDB Cloud through TraycerCloudObservations (src/cloud-observations.js, tested on its own
  // in cloud-observations.cjs). Here it is a scripted double: the controller's constructor-time read is a no-op until a
  // test delivers a snapshot or an error, exactly like a real read that is still in flight.
  const cloud = { instances: [], service: { id: '1767268800000', name: 'Lunch' } };
  cloud.live = () => cloud.instances.filter(instance => !instance.disposed).at(-1);
  cloud.snapshot = (observations, service = cloud.service) => {
    const instance = cloud.live();
    assert.ok(instance, 'a live cloud reader exists');
    // Fresh objects each time, like rows parsed from a new HTTP response.
    instance.onSnapshot(JSON.parse(JSON.stringify({ service, observations })));
  };
  cloud.error = (error = new Error('Cloud query unavailable')) => {
    const instance = cloud.live();
    assert.ok(instance, 'a live cloud reader exists');
    instance.onError(error);
  };
  if (options.cloud !== false) context.TraycerCloudObservations = {
    create(scope, handlers) {
      const instance = { ...handlers, refreshes: 0, disposed: false,
        getSnapshot() { return Promise.resolve(null); }, clearPhotos() {},
        refresh() { this.refreshes++; return Promise.resolve(); }, dispose() { this.disposed = true; } };
      if (scope) scope.onDispose(() => { instance.disposed = true; });
      cloud.instances.push(instance);
      return instance;
    },
  };
  vm.createContext(context);
  const run = file => vm.runInContext(read(file), context, { filename: file });
  const click = (href, overrides = {}, attrs = {}) => {
    const link = new Element('a', document);
    link.href = href;
    for (const [key, value] of Object.entries(attrs)) link.setAttribute(key, value);
    const child = link.appendChild(new Element('span', document));
    const event = { type: 'click', button: 0, defaultPrevented: false, target: child, ...overrides };
    document.dispatchEvent(event);
    return event;
  };
  const settle = async () => { await tick(); await tick(); };
  return { context, window: context, document, location, history, historyEntries, hardNavigations, timers, frames, sockets, observers, requests, scrolls, run, click, settle, files, cloud };
}

function routeTemplates(files) {
  return Object.fromEntries(Object.entries(files).map(([route, file]) => {
    const html = read(file);
    return [route, {
      html: html.match(/<main\b[\s\S]*?<\/main>/)[0],
      title: html.match(/<title>(.*?)<\/title>/)[1],
      skipLabel: html.match(/class="skip-link"[^>]*>(.*?)<\/a>/)[1],
    }];
  }));
}

async function testNavigation() {
  const h = createHarness('/live');
  h.run('navigation.js');
  const mounts = [], disposals = [], changes = [];
  for (const route of Object.keys(h.files)) h.context.TraycerNavigation.register(route, scope => {
    mounts.push(route);
    scope.onDispose(() => disposals.push(route));
  });
  h.document.addEventListener('traycer:pagechange', event => changes.push(event.detail));
  const routes = routeTemplates(h.files);
  const router = h.context.TraycerNavigation.start({ routes });
  const header = h.document.querySelector('header');
  const nav = h.document.querySelector('.nav-shell');
  const initialMain = h.document.querySelector('main');
  assert.deepEqual(mounts, ['/live'], 'initial controller mounts once');

  for (const [href, event, attributes] of [
    ['/dashboard', { ctrlKey: true }], ['/dashboard', { metaKey: true }],
    ['/dashboard', { shiftKey: true }], ['/dashboard', { altKey: true }],
    ['/dashboard', { button: 1 }], ['/dashboard', { defaultPrevented: true }],
    ['/dashboard', {}, { download: '' }], ['/dashboard', {}, { target: '_blank' }],
    ['https://example.com/dashboard'], ['/camera'], ['/camera', {}, { target: '_blank' }],
    ['/unrecognized'], ['mailto:hello@example.com'],
  ]) {
    const result = h.click(href, event, attributes);
    assert.equal(result.defaultPrevented, !!event?.defaultPrevented, 'native link remains native: ' + href + JSON.stringify(event || attributes || {}));
    assert.deepEqual(mounts, ['/live']);
  }

  assert.equal(h.click('/dashboard').defaultPrevented, true, 'ordinary same-origin route click is intercepted');
  await h.settle();
  assert.equal(h.location.pathname, '/dashboard');
  assert.strictEqual(h.document.querySelector('header'), header, 'header is never replaced');
  assert.strictEqual(h.document.querySelector('.nav-shell'), nav, 'navigation links keep their identity');
  assert.notStrictEqual(h.document.querySelector('main'), initialMain);
  assert.equal(h.document.title, routes['/dashboard'].title);
  assert.equal(h.document.querySelector('.skip-link').textContent, routes['/dashboard'].skipLabel);
  assert.deepEqual(nav.querySelectorAll('[aria-current]').map(link => new URL(link.href).pathname), ['/dashboard']);
  assert.strictEqual(h.document.activeElement, h.document.querySelector('main'), 'new main receives keyboard focus');
  assert.equal(h.document.activeElement.getAttribute('tabindex'), '-1');
  h.document.activeElement.dispatchEvent({ type: 'blur' });
  assert.equal(h.document.activeElement.hasAttribute('tabindex'), false, 'temporary focusability is removed after blur');
  assert.deepEqual(disposals, ['/live']);
  assert.equal(changes.at(-1).path, '/dashboard');

  h.window.scrollY = 240;
  h.window.dispatchEvent({ type: 'scroll' });
  h.click('/simulation', {}, { target: '_self' });
  await h.settle();
  assert.equal(h.location.pathname, '/simulation');
  assert.equal(h.historyEntries.length, 3);
  h.history.back();
  await h.settle();
  assert.equal(h.location.pathname, '/dashboard');
  assert.equal(h.document.title, routes['/dashboard'].title);
  assert.equal(h.historyEntries.length, 3, 'back does not create a history entry');
  assert.equal(h.scrolls.at(-1)[0].top, 240, 'back restores saved scroll');
  h.history.forward();
  await h.settle();
  assert.equal(h.location.pathname, '/simulation');

  h.click('/live#captures');
  await h.settle();
  assert.equal(h.location.pathname, '/live');
  assert.equal(h.location.hash, '#captures');
  assert.strictEqual(h.document.activeElement, h.document.getElementById('captures'));
  assert.ok(h.document.getElementById('captures').scrolled, 'cross-route fragment scrolls after mounting');
  const beforeHash = mounts.length;
  await router.navigate('/live#main');
  assert.equal(mounts.length, beforeHash, 'same-page hash does not remount resources');
  assert.strictEqual(h.document.activeElement, h.document.getElementById('main'));
  assert.ok(h.document.getElementById('main').scrolled);
  const beforeSameLink = h.historyEntries.length;
  h.click('/live#main');
  await h.settle();
  assert.equal(h.historyEntries.length, beforeSameLink, 'clicking the current link does not duplicate history');
  h.history.back();
  await h.settle();
  assert.equal(h.location.hash, '#captures');
  assert.equal(mounts.length, beforeHash, 'hash-only back navigation keeps the page controller');
  assert.equal(h.hardNavigations.length, 0, 'supported navigation never reloads the document');

  const beforeCacheMain = h.document.querySelector('main');
  h.window.dispatchEvent({ type: 'pagehide' });
  assert.equal(router.scope.active, false, 'pagehide releases the active controller');
  const beforeRestore = mounts.length;
  h.window.dispatchEvent({ type: 'pageshow', persisted: true });
  await h.settle();
  assert.equal(router.scope.active, true, 'back-forward cache restore remounts page resources');
  assert.equal(mounts.length, beforeRestore + 1);
  assert.notStrictEqual(h.document.querySelector('main'), beforeCacheMain, 'cache restore uses a fresh template');
  assert.equal(h.document.getElementById('stream').src, '/stream.mjpg', 'fresh cached page restores its stream source');
  h.window.dispatchEvent({ type: 'pageshow', persisted: true });
  assert.equal(mounts.length, beforeRestore + 1, 'live pages are not mounted twice');
}

async function testFailuresAndCancellation() {
  const h = createHarness('/live');
  h.run('navigation.js');
  const mounts = [];
  for (const route of Object.keys(h.files)) h.context.TraycerNavigation.register(route, () => mounts.push(route));
  const routes = routeTemplates(h.files);
  const router = h.context.TraycerNavigation.start({ routes });
  routes['/dashboard'].html = '<section>Invalid route template</section>';
  await router.navigate('/dashboard');
  assert.equal(h.hardNavigations.at(-1), 'http://localhost:8000/dashboard', 'invalid templates fall back to native navigation');
  assert.equal(mounts.length, 1, 'failed template does not dispose the current page');
  assert.equal(router.scope.active, true);

  const race = createHarness('/live');
  race.run('navigation.js');
  const raceMounts = [], transitions = [];
  for (const route of Object.keys(race.files)) race.context.TraycerNavigation.register(route, scope => {
    raceMounts.push(route);
    scope.interval(() => {}, 1000);
  });
  const raceRouter = race.context.TraycerNavigation.start({ routes: routeTemplates(race.files) });
  race.window.matchMedia = () => ({ matches: false });
  race.document.startViewTransition = commit => {
    let resolve, reject, resolveReady, rejectReady;
    const transition = {
      skipped: false,
      skipTransition() { this.skipped = true; rejectReady(Object.assign(new Error('Transition skipped'), { name: 'AbortError' })); },
      ready: new Promise((yes, no) => { resolveReady = yes; rejectReady = no; }),
      updateCallbackDone: new Promise((yes, no) => { resolve = yes; reject = no; }),
      finished: Promise.resolve(),
      finish() { try { commit(); resolve(); resolveReady(); } catch (error) { reject(error); rejectReady(error); } },
    };
    transitions.push(transition);
    return transition;
  };
  const first = raceRouter.navigate('/dashboard');
  const second = raceRouter.navigate('/simulation');
  assert.equal(transitions[0].skipped, true, 'superseded transition is skipped');
  transitions[0].finish();
  await first;
  assert.deepEqual(raceMounts, ['/live'], 'superseded callback cannot mount its page');
  transitions[1].finish();
  await second;
  assert.deepEqual(raceMounts, ['/live', '/simulation']);
  assert.equal(race.location.pathname, '/simulation');
  assert.equal(race.historyEntries.length, 2, 'cancelled transition leaves no history entry');
  assert.equal(race.document.documentElement.hasAttribute('data-route-transition'), false);

  const pending = raceRouter.navigate('/dashboard');
  const pendingTransition = transitions.at(-1);
  race.click('/simulation');
  await race.settle();
  assert.equal(pendingTransition.skipped, true);
  assert.equal(race.document.documentElement.hasAttribute('data-route-transition'), false, 'returning to the current route clears transition state immediately');
  pendingTransition.finish();
  await pending;
  assert.deepEqual(raceMounts, ['/live', '/simulation'], 'cancelled pending route cannot replace the current route');
  assert.equal(race.location.pathname, '/simulation');
  assert.equal(race.historyEntries.length, 2);

  const beforeHideMain = race.document.querySelector('main');
  const leaving = raceRouter.navigate('/dashboard');
  const leavingTransition = transitions.at(-1);
  race.window.dispatchEvent({ type: 'pagehide', persisted: true });
  assert.equal(leavingTransition.skipped, true);
  assert.equal(raceRouter.scope.active, false);
  assert.equal(race.timers.size, 0);
  assert.equal(race.document.documentElement.hasAttribute('data-route-transition'), false);
  leavingTransition.finish();
  await leaving;
  assert.deepEqual(raceMounts, ['/live', '/simulation'], 'a skipped native callback cannot mount a page after pagehide');
  assert.strictEqual(race.document.querySelector('main'), beforeHideMain);
  assert.equal(raceRouter.scope.active, false);
  assert.equal(race.timers.size, 0, 'pagehide resources stay stopped when the pending callback runs');
  assert.equal(race.location.pathname, '/simulation');
  assert.equal(race.historyEntries.length, 2, 'late callback cannot add history after pagehide');

  delete race.document.startViewTransition;
  race.context.TraycerNavigation.register('/dashboard', () => { throw new Error('Mount failed'); });
  await raceRouter.navigate('/dashboard');
  assert.equal(race.hardNavigations.at(-1), 'http://localhost:8000/dashboard', 'controller failure falls back to a native page load');
}

async function testFallbackAnimation() {
  const animations = [];
  Element.prototype.animate = function (keyframes, options) {
    let resolve, reject;
    const animation = {
      node: this, keyframes, options, cancelled: false,
      finished: new Promise((yes, no) => { resolve = yes; reject = no; }),
      finish() { resolve(); },
      cancel() { this.cancelled = true; reject(Object.assign(new Error('Animation cancelled'), { name: 'AbortError' })); },
    };
    animations.push(animation);
    return animation;
  };
  try {
    const h = createHarness('/live');
    h.run('navigation.js');
    h.window.matchMedia = () => ({ matches: false });
    const mounts = [];
    for (const route of Object.keys(h.files)) h.context.TraycerNavigation.register(route, () => mounts.push(route));
    const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files) });
    const header = h.document.querySelector('header');
    const first = router.navigate('/dashboard');
    assert.equal(animations.length, 1, 'Web Animations runs when native view transitions are unavailable');
    assert.strictEqual(animations[0].node, h.document.querySelector('main'), 'fallback animates only the new main');
    assert.strictEqual(h.document.querySelector('header'), header);
    assert.equal(animations[0].options.duration, 220);
    assert.equal(animations[0].keyframes.length, 2);
    assert.equal(animations[0].keyframes[0].opacity, 0);
    assert.equal(animations[0].keyframes[0].transform, 'translateY(6px)');
    assert.equal(animations[0].keyframes[1].opacity, 1);
    assert.equal(animations[0].keyframes[1].transform, 'none');
    assert.equal(h.document.documentElement.hasAttribute('data-route-transition'), true);

    const second = router.navigate('/simulation');
    assert.equal(animations[0].cancelled, true, 'next navigation cancels the old fallback animation');
    await first;
    assert.equal(h.location.pathname, '/simulation');
    assert.equal(h.document.documentElement.hasAttribute('data-route-transition'), true, 'old completion cannot clear a newer transition');
    animations[1].finish();
    await second;
    assert.equal(h.document.documentElement.hasAttribute('data-route-transition'), false, 'finished animation clears transition state');

    const current = router.navigate('/dashboard');
    const beforeCurrentClick = mounts.length;
    const beforeCurrentHistory = h.historyEntries.length;
    h.click('/dashboard');
    assert.equal(animations[2].cancelled, true, 'current-route click cancels its in-progress animation');
    assert.equal(h.document.documentElement.hasAttribute('data-route-transition'), false, 'current-route cancellation cleans up immediately');
    await current;
    assert.equal(mounts.length, beforeCurrentClick);
    assert.equal(h.historyEntries.length, beforeCurrentHistory);
    assert.equal(animations.length, 3, 'current-route click does not start another animation');

    const hiding = router.navigate('/simulation');
    h.window.dispatchEvent({ type: 'pagehide' });
    assert.equal(animations[3].cancelled, true, 'leaving the document cancels its active animation');
    assert.equal(router.scope.active, false);
    await hiding;
    assert.equal(h.document.documentElement.hasAttribute('data-route-transition'), false);
    assert.equal(h.hardNavigations.length, 0, 'animation cancellation does not trigger native fallback');

    const reduced = createHarness('/live');
    reduced.run('navigation.js');
    for (const route of Object.keys(reduced.files)) reduced.context.TraycerNavigation.register(route, () => {});
    const reducedRouter = reduced.context.TraycerNavigation.start({ routes: routeTemplates(reduced.files) });
    let nativeCalls = 0;
    reduced.document.startViewTransition = () => { nativeCalls++; throw new Error('Reduced motion must bypass transitions'); };
    await reducedRouter.navigate('/dashboard');
    assert.equal(reduced.location.pathname, '/dashboard');
    assert.equal(nativeCalls, 0);
    assert.equal(animations.length, 4, 'reduced motion bypasses Web Animations too');
    assert.equal(reduced.document.documentElement.hasAttribute('data-route-transition'), false);
    assert.equal(reduced.hardNavigations.length, 0);
  } finally {
    delete Element.prototype.animate;
  }
}

async function testResourceScope() {
  const h = createHarness('/live', { autoFetch: false, rejectAborted: false });
  h.run('navigation.js');
  const main = h.document.querySelector('main');
  const image = h.document.getElementById('stream');
  const frame = main.appendChild(h.document.createElement('iframe'));
  frame.src = 'http://localhost:5173';
  const scope = h.context.TraycerNavigation.createScope(main);
  let callbacks = 0, cleanups = 0;
  const timeout = scope.timeout(() => callbacks++, 100);
  const interval = scope.interval(() => callbacks++, 1000);
  const cancelledTimeout = scope.timeout(() => callbacks++, 200);
  const cancelledInterval = scope.interval(() => callbacks++, 2000);
  scope.clearTimeout(cancelledTimeout);
  scope.clearInterval(cancelledInterval);
  assert.equal(h.timers.has(cancelledTimeout), false);
  assert.equal(h.timers.has(cancelledInterval), false);
  const staleTimerCallbacks = [...h.timers.values()].map(timer => timer.fn);
  const socket = new scope.WebSocket('ws://localhost:8000/ws/observations');
  socket.onclose = () => scope.timeout(() => callbacks++, 500);
  socket.onmessage = () => callbacks++;
  const observer = new scope.ResizeObserver(() => callbacks++);
  observer.observe(main);
  scope.listen(h.window, 'resize', () => callbacks++);
  scope.onDispose(() => cleanups++);
  h.window.dispatchEvent({ type: 'resize' });
  assert.equal(callbacks, 1);

  const pending = scope.fetch('/health').catch(error => error);
  const pendingRequest = h.requests.at(-1);
  let resolveBody;
  const bodyPromise = new Promise(resolve => { resolveBody = resolve; });
  const reading = scope.fetch('/observations').then(response => response.json()).catch(error => error);
  const bodyRequest = h.requests.at(-1);
  bodyRequest.resolve({ ok: true, json: () => bodyPromise });
  await h.settle();
  scope.dispose();
  scope.dispose();
  assert.equal(scope.active, false);
  assert.equal(cleanups, 1, 'cleanup is idempotent');
  assert.equal(h.timers.has(timeout), false);
  assert.equal(h.timers.has(interval), false);
  assert.equal(socket.closed, true);
  assert.equal(socket.onmessage, null);
  assert.equal(socket.onclose, null, 'disposing a socket cannot schedule reconnection');
  assert.equal(observer.disconnected, true);
  assert.equal(pendingRequest.init.signal.aborted, true, 'pending request is aborted');
  assert.equal(bodyRequest.init.signal.aborted, true, 'response body still being read is aborted');
  assert.equal(image.hasAttribute('src'), false, 'MJPEG stream is stopped');
  assert.equal(frame.src, 'about:blank', 'loaded simulation frame is stopped');
  staleTimerCallbacks.forEach(callback => callback());
  observer.fn([]);
  h.window.dispatchEvent({ type: 'resize' });
  assert.equal(callbacks, 1, 'queued callbacks and removed listeners cannot run after disposal');
  assert.equal(scope.timeout(() => {}, 1), null);
  assert.equal(scope.interval(() => {}, 1), null);
  assert.equal(h.timers.size, 0, 'disposed scope cannot create timers');
  pendingRequest.resolve({ ok: true, json: async () => ({ late: true }) });
  resolveBody([{ late: true }]);
  assert.equal((await pending).name, 'AbortError', 'late response is rejected even if transport ignores cancellation');
  assert.equal((await reading).name, 'AbortError', 'late JSON cannot escape the disposed scope');
  await assert.rejects(scope.fetch('/health'), { name: 'AbortError' });
}

async function testControllerLifetimes() {
  const h = createHarness('/live', { deferAPI: true, rejectAborted: false });
  ['navigation.js', 'app.js', 'dashboard.js', 'simulation.js'].forEach(h.run);
  const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files) });
  const cameraMain = h.document.querySelector('main');
  const initialStream = h.document.getElementById('stream');
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 2, 'camera opens detection and observation sockets');
  h.sockets[1].onopen();
  initialStream.dispatchEvent({ type: 'error' });
  const cameraRequests = [...h.requests];
  const cameraTimers = [...h.timers.keys()];
  assert.ok(cameraRequests.length >= 2, 'camera requests health and captures');
  await router.navigate('/dashboard');
  assert.equal(initialStream.hasAttribute('src'), false);
  assert.equal(h.sockets[0].closed, true);
  assert.equal(h.sockets[1].closed, true);
  assert.ok(cameraTimers.every(id => !h.timers.has(id)), 'camera polling, stream retry and request timers are removed');
  assert.ok(cameraRequests.every(request => request.init.signal.aborted));
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 0, 'the dashboard reads the cloud: no camera sockets');
  assert.equal(h.cloud.instances.length, 1, 'dashboard starts exactly one cloud reader');
  assert.equal(h.cloud.instances[0].disposed, false);
  assert.equal(h.observers.length, 2);
  assert.equal(h.observers[0].disconnected, false);
  const dashboardMain = h.document.querySelector('main');
  const dashboardRequests = h.requests.filter(request => !cameraRequests.includes(request));
  const dashboardTimers = [...h.timers.keys()];
  const cloudReader = h.cloud.instances[0];
  assert.ok(!dashboardRequests.some(r => ['/observations', '/health'].includes(r.url.pathname)),
    'the dashboard makes no local observation or health requests');

  for (const request of cameraRequests) request.resolve({ ok: true, json: async () => request.url.pathname === '/health' ? { connected: true } : [] });
  await h.settle();
  assert.strictEqual(h.document.querySelector('main'), dashboardMain, 'late camera requests cannot replace the dashboard');
  assert.equal(cameraMain.isConnected, false);
  assert.equal(h.document.getElementById('cameraStatus'), null, 'late camera renders remain in their detached main');
  assert.deepEqual([...h.timers.keys()], dashboardTimers, 'late camera completion cannot restart polling');

  await router.navigate('/simulation?sim=http%3A%2F%2Flocalhost%3A5173');
  const simulationMain = h.document.querySelector('main');
  assert.equal(h.observers[0].disconnected, true, 'dashboard resize observer is disconnected');
  assert.equal(cloudReader.disposed, true, 'leaving the dashboard disposes its cloud reader');
  const simulationTimers = [...h.timers.keys()];
  cloudReader.onSnapshot({ service: { id: '5', name: 'Late' }, observations: [] });
  cloudReader.onError(new Error('late'));
  await h.settle();
  assert.deepEqual([...h.timers.keys()], simulationTimers, 'a late cloud callback cannot restart dashboard work');
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 0);
  assert.ok(dashboardTimers.every(id => !h.timers.has(id)));
  assert.ok(dashboardRequests.every(request => request.init.signal.aborted));
  for (const request of dashboardRequests) request.resolve({ ok: true, json: async () => request.url.pathname === '/health' ? { connected: true } : [] });
  await h.settle();
  assert.strictEqual(h.document.querySelector('main'), simulationMain);
  assert.deepEqual([...h.timers.keys()], simulationTimers, 'late dashboard response cannot create fixture or health timers');

  h.document.getElementById('simLoad').dispatchEvent({ type: 'click' });
  const simulationRequest = h.requests.at(-1);
  assert.equal(simulationRequest.url.href, 'http://localhost:5173/', 'simulation is checked only when requested');
  simulationRequest.resolve({ ok: true, text: async () => '<title>Traycer Agent Sim</title>' });
  await h.settle();
  const frame = h.document.querySelector('iframe');
  assert.equal(frame.src, 'http://localhost:5173/');
  frame.dispatchEvent({ type: 'load' });
  await h.settle();
  h.document.getElementById('generate').dispatchEvent({ type: 'click' });
  const recipeRequest = h.requests.at(-1);
  assert.equal(recipeRequest.url.pathname, '/core-loop/demo');
  assert.equal(recipeRequest.init.method ?? 'GET', 'GET');
  await router.navigate('/live');
  assert.equal(frame.src, 'about:blank');
  assert.equal(recipeRequest.init.signal.aborted, true, 'leaving simulation aborts saved recommendation loading');
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 2, 'camera remount has exactly one pair of sockets');
  assert.equal(h.document.getElementById('stream').src, '/stream.mjpg', 'camera remount restores its image source');
  const activeCamera = h.document.querySelector('main');
  recipeRequest.resolve({ ok: true, json: async () => ({ recipes: [] }) });
  await h.settle();
  assert.strictEqual(h.document.querySelector('main'), activeCamera);
  assert.equal(h.document.getElementById('recipeMsg'), null);
  assert.ok([...h.timers.values()].every(timer => [8000, 1000].includes(timer.ms)), 'only current camera timers remain');
  assert.equal(h.hardNavigations.length, 0, 'all actual controllers mount successfully through the router');
  h.window.dispatchEvent({ type: 'pagehide' });
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 0);
  h.window.dispatchEvent({ type: 'pageshow', persisted: true });
  await h.settle();
  assert.notStrictEqual(h.document.querySelector('main'), activeCamera);
  assert.equal(h.document.getElementById('stream').src, '/stream.mjpg');
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 2, 'cache restore reconnects camera resources once');
  router.scope.dispose();
  assert.equal(h.timers.size, 0);
  assert.equal(h.sockets.filter(socket => !socket.closed).length, 0);
}

function testStandaloneFallback() {
  for (const url of ['/dashboard.html', 'file:///tmp/dashboard.html']) {
    const h = createHarness(url, { pageFile: 'dashboard.html' });
    h.run('navigation.js');
    const scopes = [];
    h.context.TraycerNavigation.register('/dashboard', scope => scopes.push(scope));
    const router = h.context.TraycerNavigation.start({ routes: routeTemplates(h.files), initialPath: '/dashboard' });
    assert.equal(router, undefined, 'standalone previews do not install the router');
    assert.equal(scopes.length, 1, 'standalone preview mounts its own controller');
    assert.strictEqual(scopes[0].root, h.document.querySelector('main'));
    assert.ok(scopes[0].root.querySelector('#kTrays'));
    assert.equal(h.click('/simulation').defaultPrevented, false, 'standalone links retain native navigation');
    assert.equal(h.history.state, null, 'standalone preview leaves history untouched');
  }
}

async function main() {
  const unhandled = [];
  const recordUnhandled = error => unhandled.push(error);
  process.on('unhandledRejection', recordUnhandled);
  try {
    await testNavigation();
    await testFailuresAndCancellation();
    await testFallbackAnimation();
    await testResourceScope();
    await testControllerLifetimes();
    testStandaloneFallback();
    await tick();
    assert.deepEqual(unhandled, [], 'skipped transition.ready and cancelled animation.finished promises are always handled');
    console.log('PASS: persistent shell navigation, native links, history and fragments, native/fallback motion cancellation, reduced motion, resource disposal and actual page controller lifetimes');
  } finally {
    process.removeListener('unhandledRejection', recordUnhandled);
  }
}

module.exports = { createHarness, routeTemplates, Events, Element };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
