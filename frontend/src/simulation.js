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
  function status(state, label, message) {
    $('simStatus').dataset.state = state;
    $('simStatusText').textContent = label;
    $('simHint').textContent = message;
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
    $('simOpen').href = simulationUrl.href;
    $('simOpenSession').href = simulationUrl.href;
    status('idle', 'Ready to explore', `The interactive cafeteria connects to ${simulationUrl.host}. Load it when the simulation service is running.`);
  } catch (error) {
    simulationUrl = null;
    button.disabled = true;
    $('simOpen').hidden = true;
    status('error', 'Check simulation address', error.message);
  }

  listen(button, 'click', async () => {
    if (connecting || !simulationUrl || frame) return;
    connecting = true;
    button.disabled = true;
    const currentAttempt = ++attempt;
    buttonLabel('Connecting…');
    status('loading', 'Connecting to cafeteria', `Checking the simulation service at ${simulationUrl.host}…`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    try {
      // Require a readable successful response from the actual simulator shell.
      // Opaque responses and iframe load events cannot distinguish an error page
      // from a working app. Hosts without CORS remain available via "Open full screen".
      const response = await fetch(simulationUrl.href, { mode: 'cors', credentials: 'omit', cache: 'no-store', signal: controller.signal });
      if (!response.ok || response.type === 'opaque') throw new Error('Simulation service did not respond successfully.');
      const html = await response.text();
      if (!/<title>\s*Traycer\s*[-–—]\s*Food Waste Simulation\s*<\/title>/i.test(html)) {
        throw new Error('This address did not return the Traycer simulation.');
      }
      if (currentAttempt !== attempt) return;
      status('loading', 'Opening the cafeteria', 'The simulation view is loading. The preview will stay here while it opens.');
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
      status('ready', 'Simulation view opened', 'The cafeteria view is open. Its own controls show the status of the current run.');
    } catch {
      if (frame) { frame.remove(); frame = null; }
      status('error', 'Simulation unavailable', `We couldn’t verify the cafeteria at ${simulationUrl.host}. Start the service and try again, or open it in its own tab. You can still explore the example below.`);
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
    status('idle', 'Ready to explore', `The interactive cafeteria connects to ${simulationUrl.host}. Load it when the simulation service is running.`);
    button.focus();
  });

  // These examples are never described as measured findings or previous tool outputs.
  const fallback = [
    { name: 'A second act for rice', serves: 40, uses: 'A fried-rice special using safely stored rice that never left the kitchen.', ingredients: ['Rice, 4.8 kg', 'Eggs, 24', 'Scallion, soy, sesame oil'], steps: ['Follow your kitchen’s cooling, storage, and reheating procedures', 'Offer a smaller first serving, with seconds available'], why: 'Example idea: if rice repeatedly returns on trays, test a different preparation and a smaller scoop.' },
    { name: 'Salad, dressed to order', serves: 40, uses: 'Keep the greens and dressing separate until a diner chooses their bowl.', ingredients: ['Chopped romaine, cabbage, carrot, and chickpeas', 'Lemon-tahini dressing, on the side'], steps: ['Toss a small bowl at the point of service', 'Offer dressing separately'], why: 'Example idea: compare dressed-to-order salads with a prepared salad to understand what diners prefer.' },
    { name: 'Small fries, happy seconds', serves: 40, uses: 'Keep a familiar favorite. Try a smaller first portion with refills available.', ingredients: ['Fries, 85 g per initial portion'], steps: ['Use a smaller scoop at the serving station', 'Offer an additional helping on request'], why: 'Example idea: test portion size while preserving choice, then compare the food left on returned trays.' },
  ];
  let hasGeneratedRecipes = false;
  function card(r, isNew) {
    return `<article class="recipe${isNew ? ' new' : ''}"><h3>${escape(r.name)}</h3><div class="meta mono">Serves ${escape(r.serves)}</div><p class="uses">${escape(r.uses)}</p><ul>${(r.ingredients || []).map(i => `<li>${escape(i)}</li>`).join('')}</ul><ul>${(r.steps || []).map(s => `<li>${escape(s)}</li>`).join('')}</ul><div class="why mono">${escape(r.why || '')}</div></article>`;
  }
  function render(list, isNew) { $('recipes').innerHTML = list.map(r => card(r, isNew)).join(''); }
  render(fallback, false);

  listen($('generate'), 'click', async () => {
    const button = $('generate');
    button.disabled = true;
    $('recipeMsg').textContent = 'Generating from this service\'s waste pattern…';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('/recipes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ service: 'lunch' }), signal: controller.signal });
      const data = await response.json();
      if (!response.ok || !Array.isArray(data.recipes)) throw new Error(data.error || 'No recipes returned.');
      render(data.recipes, true);
      hasGeneratedRecipes = true;
      $('recipeSource').textContent = 'From the recipe service';
      $('recipeMsg').textContent = `${data.recipes.length} recipes from the recipe tool.`;
    } catch {
      $('recipeMsg').textContent = hasGeneratedRecipes
        ? 'The recipe service is unavailable. Your previous recipe results are still shown.'
        : 'The recipe service is unavailable. Showing the example ideas above.';
    } finally {
      clearTimeout(timer);
      button.disabled = false;
    }
  });
});
