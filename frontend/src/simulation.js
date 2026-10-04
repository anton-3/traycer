(mount => {
  if (globalThis.TraycerNavigation) globalThis.TraycerNavigation.register('/simulation', mount);
  else mount(null);
})(scope => {
  'use strict';
  const $ = id => scope ? scope.root.querySelector('#' + id) : document.getElementById(id);
  const setTimeout = scope ? scope.timeout : globalThis.setTimeout;
  const clearTimeout = scope ? scope.clearTimeout : globalThis.clearTimeout;
  const fetch = scope ? scope.fetch : globalThis.fetch;
  const listen = scope ? scope.listen : (target, type, callback) => target.addEventListener(type, callback);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

  // Probe the separate cafeteria before mounting a frame. Keep the illustrated
  // preview visible if that service is unavailable or cannot finish loading.
  const embed = $('simEmbed');
  const button = $('simLoad');
  let simulationUrl;
  let frame;
  let connecting = false;
  let attempt = 0;
  const selection = globalThis.TraycerSimulationMenu;
  const selectedRun = selection?.fromLocation() || '';
  function status(state, label = '') {
    $('simStatus').dataset.state = state;
    $('simStatus').hidden = state !== 'error';
    $('simStatusText').textContent = label;
  }
  function buttonLabel(label) {
    $('simLoadLabel').textContent = label;
    $('simLoadLabel').parentElement.dataset.label = label;
    button.setAttribute('aria-label', label);
  }
  try {
    const custom = new URLSearchParams(location.search).get('sim');
    simulationUrl = new URL(custom || embed.dataset.simUrl, location.href);
    if (!['http:', 'https:'].includes(simulationUrl.protocol) || simulationUrl.username || simulationUrl.password) {
      throw new Error('Use a valid HTTP or HTTPS simulation address without embedded credentials.');
    }
    if (!custom && location.hostname && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      simulationUrl.hostname = location.hostname;
    }
    if (location.protocol === 'https:' && simulationUrl.protocol !== 'https:') {
      throw new Error('The simulator needs an HTTPS address to run inside this secure page.');
    }
    const requestedRun = new URLSearchParams(location.search).get('run') ?? simulationUrl.searchParams.get('run') ?? selectedRun;
    if (requestedRun && selection?.validId(requestedRun)) {
      simulationUrl.searchParams.set('run', requestedRun);
      selection.selectRun(requestedRun);
    }
    if (selection) simulationUrl.searchParams.set('traycerParent', location.origin);
    $('simOpen').href = simulationUrl.href;
    $('simOpenSession').href = simulationUrl.href;
    status('idle');
  } catch {
    simulationUrl = null;
    button.disabled = true;
    $('simOpen').hidden = true;
    status('error', 'Invalid simulation address');
  }

  if (selection) listen(window, 'message', event => {
    // Accept only the actual embedded simulator, never arbitrary tabs/messages.
    const data = event.data;
    if (!frame || !simulationUrl || event.source !== frame.contentWindow || event.origin !== simulationUrl.origin
      || data?.type !== 'traycer:simulation-run' || data.uri !== selection?.URI || data.database !== selection?.DATABASE
      || !selection?.validId(data.runId)) return;
    selection.selectRun(data.runId);
    simulationUrl.searchParams.set('run', data.runId);
    $('simOpen').href = simulationUrl.href;
    $('simOpenSession').href = simulationUrl.href;
  });

  listen(button, 'click', async () => {
    if (connecting || !simulationUrl || frame) return;
    connecting = true;
    button.disabled = true;
    const currentAttempt = ++attempt;
    buttonLabel('Loading…');
    status('loading');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      // Require a readable successful response from the actual simulator shell.
      // Opaque responses and iframe load events cannot distinguish an error page
      // from a working app. Hosts without CORS remain available via "Open full screen".
      const response = await fetch(simulationUrl.href, { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: controller.signal });
      if (!response.ok || response.type === 'opaque') throw new Error('Simulation service did not respond successfully.');
      const html = await response.text();
      if (!/<title>\s*Traycer Agent Sim\s*<\/title>/i.test(html)) {
        throw new Error('This address did not return the Traycer simulation.');
      }
      if (currentAttempt !== attempt) return;
      frame = document.createElement('iframe');
      frame.title = 'Interactive cafeteria simulation';
      frame.allow = 'fullscreen';
      frame.referrerPolicy = 'no-referrer';
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
      frame.hidden = true;
      await new Promise((resolve, reject) => {
        const frameTimeout = setTimeout(() => reject(new Error('The simulation took too long to load.')), 15000);
        frame.addEventListener('load', () => { clearTimeout(frameTimeout); resolve(); }, { once: true });
        frame.addEventListener('error', () => { clearTimeout(frameTimeout); reject(new Error('The simulation could not be displayed.')); }, { once: true });
        frame.src = simulationUrl.href;
        embed.appendChild(frame);
      });
      if (currentAttempt !== attempt) return;
      frame.hidden = false;
      $('simPlaceholder').hidden = true;
      $('simSessionBar').hidden = false;
      embed.classList.add('is-loaded');
      status('ready');
    } catch (error) {
      console.warn('Simulation load:', error);
      if (frame) { frame.remove(); frame = null; }
      status('idle');
      buttonLabel('Try again');
    } finally {
      clearTimeout(timeout);
      connecting = false;
      button.disabled = false;
    }
  });
  listen($('simReset'), 'click', () => {
    attempt++;
    if (frame) { frame.remove(); frame = null; }
    $('simPlaceholder').hidden = false;
    $('simSessionBar').hidden = true;
    embed.classList.remove('is-loaded');
    buttonLabel('Load simulation');
    status('idle');
    button.focus();
  });

  let bundle = null;
  try { bundle = JSON.parse(localStorage.getItem('traycer:demo-bundle')); } catch {}
  function card(r) {
    const ingredients = r.ingredients.map(i => `${i.name}, ${i.quantity} ${i.unit}${i.addition ? ' (addition)' : ''}`);
    return `<article class="recipe"><h3>${escape(r.name)}</h3><div class="meta ui-label">Serves ${escape(r.servings)} · up to ${escape(r.maxGrams)} g</div><ul>${ingredients.map(i => `<li>${escape(i)}</li>`).join('')}</ul><ul>${r.steps.map(s => `<li>${escape(s)}</li>`).join('')}</ul></article>`;
  }
  function renderBundle(data) {
    const c = data.test.comparison;
    const mass = run => Object.values(run.metrics.completedReturns.byFood).reduce((n,f) => n + f.waste, 0) / 1000;
    $('comparisonRows').innerHTML = [0,2].map((i,k) => `<tr${k ? ' class="proposed"' : ''}><td>${k ? 'Candidate menu' : 'Baseline menu'}</td><td>${(k ? c.candidate : c.baseline).toFixed(1)}</td><td>${mass(data.test.runs[i]).toFixed(2)} kg</td><td>—</td></tr>`).join('');
    const savings = c.savingsPercent === null ? 'No percentage comparison' : `${Math.abs(c.savingsPercent).toFixed(1)}% ${c.savingsPercent < 0 ? 'more' : 'less'} waste`;
    $('completedSavings').textContent = `Completed test: ${savings} · ${c.baseline.toFixed(1)} → ${c.candidate.toFixed(1)} g/tray · ${c.verdict}`;
    const e=data.cameraReference,p=data.preview;
    const facts = [['Camera reference', `${e.counts.eligible} accepted eligible trays · ${e.gramsPerTray.toFixed(1)} g/tray`], ['Gordon’s change', data.recommendation.explanation], ['Preview returns', p ? `${p.active} inside · ${p.metrics.completedReturns?.trays ?? 0} returned` : '—'], ['Comparison', `40 visits per menu · same cohort · seed ${data.test.seed}`]];
    $('demoInputs').innerHTML = facts.map(([name,value]) => `<div class="fact"><span>${escape(name)}</span><span class="v">${escape(value)}</span></div>`).join('');
    $('recipes').innerHTML = data.recommendation.menu.map(card).join('');
    $('recipeMsg').textContent = '';
    if(simulationUrl){
      const id = selection?.getSelectedRun() || data.previewRunId;
      if(id && (!selection || selection.validId(id))) {
        simulationUrl.searchParams.set('run',id);
        selection?.selectRun(id);
      }
      $('simOpen').href=simulationUrl.href;$('simOpenSession').href=simulationUrl.href;
    }
  }
  async function loadBundle(){
    try {
      const response=await fetch('/core-loop/demo',{cache:'no-store'});
      if(!response.ok)throw Error('Saved recommendation unavailable');
      const data=await response.json(); bundle=data;
      try {localStorage.setItem('traycer:demo-bundle',JSON.stringify(data));}catch{}
      renderBundle(data);
    }catch(error){console.warn('Saved handoff:',error);if(bundle)renderBundle(bundle);}
  }
  if(bundle)renderBundle(bundle);
  void loadBundle();
  listen($('generate'),'click',()=>void loadBundle());
  function poll(){void loadBundle().finally(()=>setTimeout(poll,5000));}
  setTimeout(poll,5000);
});
