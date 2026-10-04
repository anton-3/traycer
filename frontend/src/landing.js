(() => {
  'use strict';
  const body = document.body;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const mobile = matchMedia('(max-width: 700px)');
  const $ = id => document.getElementById(id);
  const clamp = value => Math.max(0, Math.min(1, value));
  let savedMotion;
  try { savedMotion = sessionStorage.getItem('traycer-motion'); } catch { /* Optional preference. */ }
  let motion = !reduced.matches && savedMotion !== 'off';
  const hero = document.querySelector('.hero');
  const shapes = [...document.querySelectorAll('.hero-shapes > span')];
  const factory = $('how-it-works');
  const chapters = [...document.querySelectorAll('.factory-item')];
  const chapterButtons = [...document.querySelectorAll('[data-chapter]')];
  const outro = document.querySelector('.outro');
  let chapter = -1;
  let lastProgress = -1;
  let scrollScheduled = false;
  const reels = [];

  function setChapter(index, progress) {
    if (index !== chapter) {
      chapter = index;
      $('storyVisual').dataset.stage = String(index);
      chapters.forEach((item, i) => {
        item.dataset.active = String(index === i);
        item.setAttribute('aria-hidden', String(index !== i));
        chapterButtons[i].setAttribute('aria-pressed', String(index === i));
      });
    }
    chapterButtons[index].style.setProperty('--progress', String(clamp(progress * 4 - index)));
    if (Math.abs(progress - lastProgress) > .0002) {
      lastProgress = progress;
      document.dispatchEvent(new CustomEvent('traycer:chapter', { detail: { index, progress } }));
    }
  }
  function selectChapter(index) {
    const travel = Math.max(1, factory.offsetHeight - innerHeight);
    const progress = (index + .04) / 4;
    setChapter(index, progress);
    if (!motion) return;
    window.scrollTo({ top: scrollY + factory.getBoundingClientRect().top + travel * progress, behavior: 'instant' });
  }
  chapterButtons.forEach((button, index) => {
    button.addEventListener('click', () => selectChapter(index));
    button.addEventListener('keydown', event => {
      let next;
      if (event.key === 'ArrowRight') next = (index + 1) % 4;
      if (event.key === 'ArrowLeft') next = (index + 3) % 4;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = 3;
      if (next === undefined) return;
      event.preventDefault();
      selectChapter(next);
      chapterButtons[next].focus({ preventScroll: true });
    });
  });

  function renderScroll() {
    scrollScheduled = false;
    const rect = factory.getBoundingClientRect();
    const progress = clamp(-rect.top / Math.max(1, factory.offsetHeight - innerHeight));
    if (motion || chapter < 0) setChapter(Math.min(3, Math.floor(progress * 4)), progress);
    if (motion) {
      const heroRect = hero.getBoundingClientRect();
      const position = clamp((innerHeight - heroRect.top) / (heroRect.height + innerHeight));
      [[-22,-6],[40,0],[0,10]].forEach(([from,to], index) => {
        shapes[index].style.transform = `translateY(${from + (to - from) * position}%)`;
      });
      if (!mobile.matches) {
        const endRect = outro.getBoundingClientRect();
        const endProgress = clamp(-endRect.top / Math.max(1, outro.offsetHeight - innerHeight));
        $('closingCover').style.transform = `translateY(${-105 * endProgress}%)`;
      }
    }
  }
  function onScroll() {
    if (scrollScheduled) return;
    scrollScheduled = true;
    requestAnimationFrame(renderScroll);
  }

  // Each reel has a real cover wipe: the outgoing photograph lifts to reveal the next.
  class ImageReel {
    constructor(element) {
      this.element = element;
      this.slides = [...element.querySelectorAll('.reel-slide')];
      this.buttons = [...element.querySelectorAll('.progress-dots button')];
      this.pause = element.querySelector('.reel-pause');
      this.pauseName = this.pause.getAttribute('aria-label').replace(/^Pause /, '');
      this.index = 0;
      this.elapsed = 0;
      this.last = 0;
      this.frame = null;
      this.visible = false;
      this.paused = false;
      this.wipeTimer = null;
      this.buttons.forEach((button, index) => button.addEventListener('click', () => this.show(index)));
      this.pause.addEventListener('click', () => {
        this.paused = !this.paused;
        this.pause.setAttribute('aria-pressed', String(this.paused));
        this.pause.setAttribute('aria-label', `${this.paused ? 'Resume' : 'Pause'} ${this.pauseName}`);
        this.pause.textContent = this.paused ? '▷' : 'Ⅱ';
        this.sync();
      });
      new IntersectionObserver(entries => {
        this.visible = entries[0].isIntersecting;
        this.sync();
      }, { threshold: .1 }).observe(element);
      this.tick = this.tick.bind(this);
    }
    show(index) {
      this.elapsed = 0;
      this.last = 0;
      this.buttons.forEach((button, i) => {
        button.setAttribute('aria-pressed', String(i === index));
        button.style.setProperty('--progress', i === index ? '0' : '1');
      });
      if (index === this.index) return;
      clearTimeout(this.wipeTimer);
      this.slides.forEach(slide => {
        slide.classList.remove('is-outgoing');
        slide.style.clipPath = '';
      });
      const previous = this.slides[this.index];
      this.index = index;
      this.slides.forEach((slide, i) => {
        slide.dataset.active = String(i === index);
        slide.setAttribute('aria-hidden', String(i !== index));
      });
      if (motion) {
        previous.style.clipPath = 'inset(0 0 0 0)';
        previous.classList.add('is-outgoing');
        // Commit the full cover before its destination clip is applied.
        previous.getBoundingClientRect();
        previous.style.clipPath = '';
        this.wipeTimer = setTimeout(() => previous.classList.remove('is-outgoing'), 850);
      }
    }
    tick(time) {
      this.frame = null;
      if (!this.running()) return;
      if (this.last) this.elapsed += Math.min(100, time - this.last);
      this.last = time;
      if (this.elapsed >= 3000) this.show((this.index + 1) % this.slides.length);
      this.buttons[this.index].style.setProperty('--progress', String(this.elapsed / 3000));
      this.frame = requestAnimationFrame(this.tick);
    }
    running() { return motion && this.visible && !this.paused && !document.hidden; }
    sync() {
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.last = 0;
      if (this.running()) this.frame = requestAnimationFrame(this.tick);
      else this.buttons[this.index].style.setProperty('--progress', '1');
    }
  }
  document.querySelectorAll('.image-reel').forEach(element => reels.push(new ImageReel(element)));

  // The image and its two views carry the tray-recognition demonstration.
  const vision = $('visionPreview');
  const visionButtons = [...document.querySelectorAll('[data-vision-view]')];
  visionButtons.forEach(button => button.addEventListener('click', () => {
    const enabled = button.dataset.visionView === 'on';
    vision.dataset.detections = enabled ? 'on' : 'off';
    visionButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    vision.querySelector('img').alt = enabled
      ? 'Example cafeteria tray with rice, broccoli and beans highlighted by food-recognition boxes'
      : 'Example cafeteria tray with leftover rice, broccoli and beans';
  }));

  // The scene compares example portion sizes; it does not predict waste.
  const scenarioButtons = [...document.querySelectorAll('[data-scenario-mode]')];
  const portionItems = [...document.querySelectorAll('[data-portion]')];
  scenarioButtons.forEach(button => button.addEventListener('click', () => {
    const mode = button.dataset.scenarioMode;
    $('planningVisual').dataset.scenario = mode;
    scenarioButtons.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    portionItems.forEach(item => {
      const amount = Number(mode === 'baseline' ? item.dataset.baseline : item.dataset.proposed);
      item.querySelector('.portion-amount').textContent = amount;
      item.style.setProperty('--portion-width', `${amount / Number(item.dataset.baseline) * 100}%`);
    });
    $('planningCanvas').setAttribute('aria-label', mode === 'baseline'
      ? 'Example cafeteria with baseline portions'
      : 'Example cafeteria with smaller proposed portions');
    document.dispatchEvent(new CustomEvent('traycer:scenario', { detail: { mode } }));
  }));

  document.querySelectorAll('.fan-tag').forEach(tag => {
    const content = document.createElement('span');
    content.className = 'tag-text';
    content.textContent = tag.textContent;
    tag.textContent = '';
    for (let i = 0; i < 3; i++) {
      const layer = document.createElement('span');
      layer.className = 'fan-layer';
      layer.setAttribute('aria-hidden', 'true');
      tag.append(layer);
    }
    tag.append(content);
  });
  const reveal = new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    entry.target.querySelectorAll('.fan-tag').forEach((tag, index) => {
      tag.querySelectorAll('.fan-layer').forEach((layer, layerIndex) => {
        layer.style.transitionDelay = `${index * 200 + layerIndex * 50}ms`;
      });
    });
    entry.target.classList.add('is-revealed');
    reveal.unobserve(entry.target);
  }), { threshold: .3 });
  document.querySelectorAll('.reveal-headline').forEach(element => reveal.observe(element));

  function applyMotion() {
    body.classList.toggle('motion-off', !motion);
    $('motionToggle').setAttribute('aria-pressed', String(motion));
    $('motionLabel').textContent = motion ? 'Pause motion' : 'Enable motion';
    document.querySelector('.motion-symbol').textContent = motion ? 'Ⅱ' : '▷';
    if (!motion) $('closingCover').style.transform = '';
    reels.forEach(reel => reel.sync());
    document.dispatchEvent(new CustomEvent('traycer:motion', { detail: { enabled: motion } }));
    onScroll();
  }
  $('motionToggle').addEventListener('click', () => {
    motion = !motion;
    try { sessionStorage.setItem('traycer-motion', motion ? 'on' : 'off'); } catch { /* Optional preference. */ }
    applyMotion();
  });
  reduced.addEventListener('change', () => { motion = !reduced.matches; applyMotion(); });
  document.addEventListener('visibilitychange', () => reels.forEach(reel => reel.sync()));
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  document.addEventListener('traycer:scene-ready', () => { lastProgress = -1; onScroll(); });
  body.classList.add('is-enhanced');
  applyMotion();
})();
