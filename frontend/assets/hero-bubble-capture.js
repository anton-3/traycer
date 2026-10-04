/**
 * Paint the hero's known visual layers into a portable refraction texture.
 * This is intentionally a small compositor, not a general DOM screenshotter.
 * No animation loop or observers live here: the bubble's hover/pause lifecycle
 * decides when to call update() and copyFrame(). The actual DOM stays untouched.
 */
export function createHeroBubbleCapture(hero, sceneCanvas) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  const sceneCopy = document.createElement('canvas');
  const sceneContext = sceneCopy.getContext('2d');
  const dots = document.createElement('canvas');
  const dotContext = dots.getContext('2d');
  const tile = document.createElement('canvas');
  const tileContext = tile.getContext('2d');
  const dotElement = hero.querySelector('.dot-field');
  const shapeElements = [...hero.querySelectorAll('.hero-shapes > span')];
  const heading = hero.querySelector('.hero-wordmark');
  const wordmark = heading?.querySelector('span') || heading;
  const fallback = hero.querySelector('#heroFallback');
  let hasSceneFrame = false;
  let dotKey = '';
  let destroyed = false;

  const number = (value, otherwise = 0) => Number.isFinite(Number.parseFloat(value)) ? Number.parseFloat(value) : otherwise;
  const local = (rect, origin) => ({ x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height });
  const visible = style => style.display !== 'none' && style.visibility !== 'hidden' && number(style.opacity, 1) > 0;
  const opaque = value => value && value !== 'transparent' && !/rgba?\([^)]*[,/]\s*0(?:\.0+)?\s*\)$/.test(value);

  function sizeCanvas(target, width, height, maxArea = 4_194_304) {
    // CSS 1x is sufficient for a small lens and avoids another full-DPR texture.
    const ratio = Math.min(1, 4096 / Math.max(width, height, 1), Math.sqrt(maxArea / Math.max(width * height, 1)));
    const w = Math.max(1, Math.round(width * ratio));
    const h = Math.max(1, Math.round(height * ratio));
    if (target.width !== w || target.height !== h) { target.width = w; target.height = h; }
    return { x: w / Math.max(width, 1), y: h / Math.max(height, 1) };
  }

  function drawDots(rect, style) {
    if (!dotContext || !tileContext || !visible(style) || !rect.width || !rect.height) return;
    const key = [rect.width, rect.height, style.backgroundImage, style.backgroundSize, style.backgroundPosition, style.maskImage, style.webkitMaskImage].join('|');
    if (key !== dotKey) {
      dotKey = key;
      const scale = sizeCanvas(dots, rect.width, rect.height);
      dotContext.setTransform(scale.x, 0, 0, scale.y, 0, 0);
      dotContext.clearRect(0, 0, rect.width, rect.height);
      const sizes = style.backgroundSize.split(/\s+/);
      const cellWidth = Math.max(2, number(sizes[0], 19));
      const cellHeight = Math.max(2, number(sizes[1], cellWidth));
      tile.width = Math.ceil(cellWidth * 2);
      tile.height = Math.ceil(cellHeight * 2);
      tileContext.setTransform(2, 0, 0, 2, 0, 0);
      const color = style.backgroundImage.match(/rgba?\([^)]+\)|#[\da-f]{3,8}/i)?.[0] || 'rgba(142,135,155,.208)';
      const radius = number(style.backgroundImage.match(/(?:rgba?\([^)]+\)|#[\da-f]{3,8})\s+([\d.]+)px/i)?.[1], 1.1);
      tileContext.fillStyle = color;
      tileContext.beginPath();
      tileContext.arc(cellWidth / 2, cellHeight / 2, radius, 0, Math.PI * 2);
      tileContext.fill();
      const pattern = dotContext.createPattern(tile, 'repeat');
      if (pattern) {
        const positions = style.backgroundPosition.split(/\s+/);
        const offsetX = number(positions[0]);
        const offsetY = number(positions[1]);
        pattern.setTransform(new DOMMatrix().translate(offsetX, offsetY).scale(.5));
        dotContext.fillStyle = pattern;
        dotContext.fillRect(0, 0, rect.width, rect.height);
      }
      const mask = style.maskImage || style.webkitMaskImage;
      if (mask && mask !== 'none') {
        const stops = [...mask.matchAll(/([\d.]+)%/g)].map(match => Number(match[1]) / 100);
        const gradient = dotContext.createLinearGradient(0, 0, 0, rect.height);
        gradient.addColorStop(0, 'rgba(0,0,0,0)');
        gradient.addColorStop(stops[0] ?? .22, '#000');
        gradient.addColorStop(stops[1] ?? .86, '#000');
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        dotContext.globalCompositeOperation = 'destination-in';
        dotContext.fillStyle = gradient;
        dotContext.fillRect(0, 0, rect.width, rect.height);
        dotContext.globalCompositeOperation = 'source-over';
      }
    }
    context.save();
    context.globalAlpha = number(style.opacity, 1);
    context.drawImage(dots, rect.x, rect.y, rect.width, rect.height);
    context.restore();
  }

  function drawShape(rect, style) {
    if (!visible(style) || !rect.width || !rect.height) return;
    context.save();
    context.globalAlpha = number(style.opacity, 1);
    context.fillStyle = style.backgroundColor;
    const radius = Math.min(number(style.borderTopLeftRadius, 1000), rect.width / 2, rect.height / 2);
    context.beginPath();
    context.roundRect(rect.x, rect.y, rect.width, rect.height, radius);
    context.fill();
    context.restore();
  }

  function drawFallback(origin) {
    if (!fallback?.complete || !fallback.naturalWidth) return;
    const style = getComputedStyle(fallback);
    if (!visible(style) || fallback.hidden) return;
    const rect = local(fallback.getBoundingClientRect(), origin);
    if (!rect.width || !rect.height) return;
    const fit = style.objectFit;
    const ratio = fit === 'cover'
      ? Math.max(rect.width / fallback.naturalWidth, rect.height / fallback.naturalHeight)
      : Math.min(rect.width / fallback.naturalWidth, rect.height / fallback.naturalHeight);
    const width = fit === 'fill' ? rect.width : fallback.naturalWidth * ratio;
    const height = fit === 'fill' ? rect.height : fallback.naturalHeight * ratio;
    const positions = style.objectPosition.split(/\s+/);
    const align = value => value?.endsWith('%') ? number(value, 50) / 100 : .5;
    context.save();
    context.globalAlpha = number(style.opacity, 1);
    context.filter = style.filter;
    context.drawImage(fallback, rect.x + (rect.width - width) * align(positions[0]), rect.y + (rect.height - height) * align(positions[1]), width, height);
    context.restore();
  }

  function drawWordmark(origin) {
    if (!wordmark || !heading) return;
    const style = getComputedStyle(wordmark);
    if (!visible(style)) return;
    const rect = local(wordmark.getBoundingClientRect(), origin);
    const block = local(heading.getBoundingClientRect(), origin);
    const blockStyle = getComputedStyle(heading);
    let text = wordmark.textContent || '';
    if (style.textTransform === 'uppercase') text = text.toUpperCase();
    if (style.textTransform === 'lowercase') text = text.toLowerCase();
    context.save();
    context.fillStyle = style.color;
    context.globalAlpha = number(style.opacity, 1);
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.fontKerning = style.fontKerning || 'auto';
    if ('fontStretch' in context) context.fontStretch = style.fontStretch;
    if ('fontVariantCaps' in context) context.fontVariantCaps = style.fontVariantCaps;
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    context.direction = style.direction;
    const spacing = number(style.letterSpacing);
    const hasNativeSpacing = 'letterSpacing' in context;
    if (hasNativeSpacing) context.letterSpacing = `${spacing}px`;
    if ('wordSpacing' in context) context.wordSpacing = style.wordSpacing;
    const metrics = context.measureText(text);
    const fontSize = number(style.fontSize, 16);
    const ascent = metrics.fontBoundingBoxAscent ?? fontSize * .8;
    const descent = metrics.fontBoundingBoxDescent ?? fontSize * .2;
    const lineHeight = number(style.lineHeight, ascent + descent);
    // CSS centers the font's metrics inside the line box, including negative
    // leading. Using the parent line box avoids the inline span's taller rect.
    const contentTop = block.y + number(blockStyle.borderTopWidth) + number(blockStyle.paddingTop);
    const baseline = contentTop + (lineHeight - ascent - descent) / 2 + ascent;
    if (hasNativeSpacing || spacing === 0) {
      context.fillText(text, rect.x, baseline);
    } else {
      // Older Canvas2D implementations lack letterSpacing. Prefix advances
      // retain the font's kerning rather than summing isolated glyph widths.
      let prefix = '';
      for (const glyph of text) {
        const x = context.measureText(prefix).width + [...prefix].length * spacing;
        context.fillText(glyph, rect.x + x, baseline);
        prefix += glyph;
      }
    }
    context.restore();
  }

  function copyFrame() {
    if (destroyed || !sceneContext || !sceneCanvas.width || !sceneCanvas.height) return false;
    const rect = sceneCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    sizeCanvas(sceneCopy, rect.width, rect.height);
    sceneContext.setTransform(1, 0, 0, 1, 0, 0);
    sceneContext.clearRect(0, 0, sceneCopy.width, sceneCopy.height);
    // This must run synchronously in traycer:hero-frame. A WebGL canvas using
    // preserveDrawingBuffer:false can already be blank by the next RAF callback.
    sceneContext.drawImage(sceneCanvas, 0, 0, sceneCopy.width, sceneCopy.height);
    hasSceneFrame = true;
    return true;
  }

  function update() {
    if (destroyed || !context) return null;
    const origin = hero.getBoundingClientRect();
    if (!origin.width || !origin.height) return null;
    const scale = sizeCanvas(canvas, origin.width, origin.height);
    context.setTransform(scale.x, 0, 0, scale.y, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    context.filter = 'none';
    const heroColor = getComputedStyle(hero).backgroundColor;
    context.fillStyle = opaque(heroColor) ? heroColor : getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, origin.width, origin.height);
    if (dotElement) drawDots(local(dotElement.getBoundingClientRect(), origin), getComputedStyle(dotElement));
    shapeElements.forEach(element => drawShape(local(element.getBoundingClientRect(), origin), getComputedStyle(element)));
    const artStyle = getComputedStyle(sceneCanvas);
    if (hasSceneFrame && visible(artStyle) && sceneCanvas.dataset.ready !== 'false') {
      const rect = local(sceneCanvas.getBoundingClientRect(), origin);
      context.save();
      context.globalAlpha = number(artStyle.opacity, 1);
      context.drawImage(sceneCopy, rect.x, rect.y, rect.width, rect.height);
      context.restore();
    } else {
      drawFallback(origin);
    }
    drawWordmark(origin);
    return canvas;
  }

  function destroy() {
    destroyed = true;
    hasSceneFrame = false;
    for (const buffer of [canvas, sceneCopy, dots, tile]) { buffer.width = 1; buffer.height = 1; }
  }

  return { canvas, update, copyFrame, destroy };
}
