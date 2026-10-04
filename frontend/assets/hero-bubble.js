/** Canvas UI's glass droplet, integrated without moving the sticky hero DOM. */
import { createBubble } from './vendor/canvas-ui-bubble.js';
import { createHeroBubbleCapture } from './hero-bubble-capture.js';

const hero = document.querySelector('.landing .hero');
const sceneCanvas = document.getElementById('heroCanvas');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const hover = matchMedia('(hover: hover) and (pointer: fine)');

if (hero && sceneCanvas) {
  const output = document.createElement('canvas');
  output.id = 'heroBubbleCanvas';
  output.className = 'hero-bubble-output';
  output.setAttribute('aria-hidden', 'true');
  output.setAttribute('inert', '');
  output.dataset.status = 'idle';
  hero.append(output);

  let instance = null;
  let source = null;
  let capture = null;
  let captureHealthy = true;
  let visible = false;
  let failed = false;
  let enabled = !document.body.classList.contains('motion-off');
  const eligible = () => enabled && !reduced.matches && hover.matches && visible && !document.hidden;

  function initialize() {
    source = document.createElement('canvas');
    source.id = 'heroBubbleSource';
    source.className = 'hero-bubble-source';
    source.setAttribute('aria-hidden', 'true');
    source.setAttribute('inert', '');
    try {
      capture = createHeroBubbleCapture(hero, sceneCanvas);
      instance = createBubble({
        source, output, content: hero, eventTarget: hero,
        contentProvider: () => captureHealthy ? capture.update() : null,
      }, {
        nativeCapture: false, size: 28, trail: 20, blend: 18, follow: .48,
        refraction: 80, dispersion: .8, shine: .25, rim: .5,
        colorA: [.44, .39, .62], colorB: [.41, .41, .44],
        tintStrength: 0, intensity: .7, iridescence: .5, fallbackOpacity: .85,
      });
    } catch { instance = null; }
    if (!instance) {
      failed = true;
      source.remove();
      capture?.destroy?.();
      capture = null;
      output.dataset.status = 'unavailable';
      output.hidden = true;
    }
  }
  function sync() {
    if (failed) return;
    const active = eligible();
    if (active && !instance) initialize();
    instance?.setEnabled(active);
    if (!failed) output.dataset.status = active ? 'ready' : 'suspended';
  }

  // preserveDrawingBuffer is false: copy synchronously inside the scene's
  // post-render event, before the browser presents/clears its drawing buffer.
  sceneCanvas.addEventListener('traycer:hero-frame', () => {
    if (!capture || !instance?.active) return;
    try { captureHealthy = capture.copyFrame(); }
    catch { captureHealthy = false; }
  });
  document.addEventListener('traycer:motion', event => {
    enabled = Boolean(event.detail?.enabled);
    sync();
  });
  document.addEventListener('visibilitychange', sync);
  reduced.addEventListener('change', sync);
  hover.addEventListener('change', sync);
  new IntersectionObserver(entries => {
    visible = entries[0].isIntersecting;
    sync();
  }).observe(hero);
  output.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    instance?.destroy();
    instance = null;
    failed = true;
    source?.remove();
    capture?.destroy?.();
    capture = null;
    output.hidden = true;
    output.dataset.status = 'unavailable';
  });
  window.addEventListener('pagehide', () => instance?.setEnabled(false));
  window.addEventListener('pageshow', sync);
}
