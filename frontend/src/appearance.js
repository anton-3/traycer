(() => {
  'use strict';

  function initialize() {
    if (!window.matchMedia) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
    const surfaces = '.kpi, .section, .resource-card, .obs, .recipe';
    let frame = 0, previousTime = 0;
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };
    let surface = null, revealObserver = null;
    const fadingSurfaces = new Set();

    function releaseSurface() {
      if (!surface) return;
      fadingSurfaces.add(surface);
      surface = null;
    }

    function clearSurface(item) {
      item.element.style.removeProperty('--surface-x');
      item.element.style.removeProperty('--surface-y');
      item.element.style.removeProperty('--surface-presence');
    }

    function tick(now) {
      frame = 0;
      const dt = Math.min(48, previousTime ? now - previousTime : 16);
      previousTime = now;
      const follow = 1 - Math.exp(-dt / 90);
      let unsettled = false;
      if (surface && !surface.element.isConnected) releaseSurface();
      if (surface) {
        pointer.x += (pointer.targetX - pointer.x) * follow;
        pointer.y += (pointer.targetY - pointer.y) * follow;
        surface.presence += (1 - surface.presence) * follow;
        surface.element.style.setProperty('--surface-x', `${pointer.x - surface.left}px`);
        surface.element.style.setProperty('--surface-y', `${pointer.y - surface.top}px`);
        surface.element.style.setProperty('--surface-presence', surface.presence.toFixed(3));
        unsettled = Math.abs(pointer.x - pointer.targetX) > .05
          || Math.abs(pointer.y - pointer.targetY) > .05
          || 1 - surface.presence > .002;
      }
      for (const item of fadingSurfaces) {
        item.presence *= Math.exp(-dt / 160);
        item.element.style.setProperty('--surface-presence', item.presence.toFixed(3));
        if (item.presence < .002 || !item.element.isConnected) {
          clearSurface(item);
          fadingSurfaces.delete(item);
        }
      }
      if (unsettled || fadingSurfaces.size) schedule();
      else previousTime = 0;
    }

    function schedule() {
      if (!frame && !reduced.matches && !document.hidden && (surface || fadingSurfaces.size)) {
        frame = requestAnimationFrame(tick);
      }
    }

    function move(event) {
      if (reduced.matches || !finePointer.matches || event.pointerType === 'touch') return;
      const element = event.target instanceof Element ? event.target.closest(surfaces) : null;
      if (!element) { leave(); return; }
      if (!surface) {
        pointer.x = event.clientX; pointer.y = event.clientY;
      }
      pointer.targetX = event.clientX; pointer.targetY = event.clientY;
      if (element !== surface?.element) {
        releaseSurface();
        let presence = 0;
        for (const item of fadingSurfaces) {
          if (item.element === element) {
            presence = item.presence;
            fadingSurfaces.delete(item);
            break;
          }
        }
        // One measurement on entering a surface, never on every animation frame.
        const rect = element.getBoundingClientRect();
        element.classList.add('motion-surface');
        surface = { element, left: rect.left, top: rect.top, presence };
      }
      schedule();
    }

    function leave() {
      releaseSurface();
      schedule();
    }

    function resetSurfaces() {
      cancelAnimationFrame(frame); frame = 0; previousTime = 0;
      releaseSurface();
      fadingSurfaces.forEach(clearSurface); fadingSurfaces.clear();
    }

    function refreshReveals() {
      revealObserver?.disconnect();
      revealObserver = null;
      document.querySelectorAll('.motion-reveal').forEach(element => element.classList.remove('motion-reveal', 'is-visible'));
      if (reduced.matches || !('IntersectionObserver' in window)) return;
      revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          revealObserver.unobserve(entry.target);
        });
      }, { threshold: 0, rootMargin: '0px 0px -12px 0px' });
      const height = window.innerHeight;
      document.querySelectorAll('.section, .history').forEach(element => {
        if (element.getBoundingClientRect().top < height) return;
        element.classList.add('motion-reveal');
        revealObserver.observe(element);
      });
    }

    function preferencesChanged() {
      resetSurfaces();
      refreshReveals();
    }

    window.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    window.addEventListener('scroll', leave, { passive: true });
    window.addEventListener('resize', leave, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) resetSurfaces();
    });
    document.addEventListener('focusin', event => event.target.closest?.('.motion-reveal')?.classList.add('is-visible'));
    document.addEventListener('traycer:pagechange', () => {
      resetSurfaces();
      refreshReveals();
    });
    reduced.addEventListener('change', preferencesChanged);
    finePointer.addEventListener('change', preferencesChanged);
    refreshReveals();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
})();
