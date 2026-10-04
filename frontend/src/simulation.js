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

  // The 3D cafeteria simulation is its own Vite app (web/ on the sim branch). It is loaded on request so a
  // service that is not running never shows a browser error page inside the frame.
  const embed = $('simEmbed');
  const simUrl = new URLSearchParams(location.search).get('sim') || embed.dataset.simUrl;
  $('simHint').textContent = `The simulation runs as its own app at ${simUrl}. Start it, then load it here.`;
  listen($('simLoad'), 'click', () => {
    const frame = document.createElement('iframe');
    frame.src = simUrl;
    frame.title = 'Cafeteria simulation';
    frame.allow = 'fullscreen';
    embed.appendChild(frame);
    $('simPlaceholder').hidden = true;
    const corner = document.createElement('div');
    corner.className = 'corner mono';
    corner.innerHTML = '<span class="dot" aria-hidden="true"></span><span>Simulation</span>';
    embed.appendChild(corner);
  });

  // Recipes come from the recipe tool when it exists at /recipes; until then these are the last generated set.
  const fallback = [
    { name: 'Thursday fried rice', serves: 40, uses: 'Uses the rice that went unserved in the hotel pan, cooled and held overnight.', ingredients: ['Day-old rice, 4.8 kg', 'Eggs, 24', 'Scallion, soy, sesame oil'], steps: ['Sheet-pan at 220 °C for 12 minutes', 'Finish on the flat top'], why: 'Unserved rice averaged 2.1 kg per service this week. Rice came back on 14 of 20 trays.' },
    { name: 'Chopped salad, dressed to order', serves: 40, uses: 'Romaine, cabbage, carrot and chickpea held undressed in a 1/3 pan at 3 °C.', ingredients: ['Chopped mix, 4.8 kg', 'Lemon-tahini dressing, on the side'], steps: ['Toss 120 g per bowl at the point of service'], why: 'Pre-dressed salad wilts within 20 minutes and came back on 9 of 20 trays.' },
    { name: 'Small fries, refills on request', serves: 40, uses: 'No recipe change: the 3 oz scoop at the fry station, the 4 oz on request.', ingredients: ['Fries, 85 g per portion'], steps: ['Swap the scoop; keep the fryer schedule'], why: 'Full 113 g portions came back with twice the grams of 85 g portions.' },
  ];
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
      $('recipeMsg').textContent = `${data.recipes.length} recipes from the recipe tool.`;
    } catch {
      $('recipeMsg').textContent = 'The recipe tool is not running; showing the last generated set.';
    } finally {
      clearTimeout(timer);
      button.disabled = false;
    }
  });
});
