// HAKKO AI avatar format — square 1:1 anime portrait, minimal chrome.
// Mirrors the HakkoAI avatar style: rounded-square frame, dark background,
// subtle breathing, no heavy border/aura, expression reactivity.
(function (global) {
  'use strict';

  const FRAME_COUNT = 8;
  const FRAME_PATH = i => `/static/hakko_ai/hakko_${i}.png`;
  const FRAME_SPEED_MS = 120;
  const BREATHE_SPEED = 0.0015;
  const BREATHE_AMP = 0.015;

  let container = null;
  let img = null;
  let wrap = null;
  let halo = null;
  let currentFrame = 0;
  let targetFrame = 0;
  let talking = false;
  let emotion = 'neutral';
  let raf = null;
  let lastTime = 0;
  let breathe = 0;
  let pulse = 0;
  let frameTimer = 0;
  let frameImages = [];
  let loaded = false;
  let imagePool = [];

  const EMOTION_FILTERS = {
    neutral:  '',
    happy:    'saturate(1.15) brightness(1.05) hue-rotate(10deg)',
    love:     'saturate(1.2) brightness(1.08) hue-rotate(30deg)',
    angry:    'saturate(1.25) hue-rotate(-20deg) contrast(1.08)',
    sad:      'saturate(0.7) brightness(0.85) hue-rotate(-40deg)',
    surprised:'saturate(1.1) brightness(1.12) hue-rotate(5deg)',
    tired:    'saturate(0.8) brightness(0.8)',
    confused: 'saturate(1.05) hue-rotate(15deg)'
  };

  function preload() {
    if (loaded) return Promise.resolve();
    const promises = [];
    for (let i = 0; i < FRAME_COUNT; i++) {
      const p = new Promise((resolve) => {
        const imgObj = new Image();
        imgObj.onload = resolve;
        imgObj.onerror = resolve;
        imgObj.src = FRAME_PATH(i);
        frameImages[i] = imgObj;
      });
      promises.push(p);
    }
    return Promise.all(promises).then(() => { loaded = true; });
  }

  function createEl(tag, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    return el;
  }

  function init(parent) {
    if (container) return;
    container = parent;
    wrap = createEl('div', 'hakko-face-wrap');
    halo = createEl('div', 'hakko-face-halo');
    img = createEl('img', 'hakko-face-img');
    img.alt = 'LYTA Hakko avatar';
    img.draggable = false;
    wrap.appendChild(halo);
    wrap.appendChild(img);
    container.appendChild(wrap);
    preload().then(() => { img.src = FRAME_PATH(0); });
    lastTime = performance.now();
    start();
  }

  function setFrame(idx) {
    targetFrame = Math.max(0, Math.min(FRAME_COUNT - 1, idx));
  }

  function nextFrame() {
    targetFrame = (targetFrame + 1) % FRAME_COUNT;
  }

  function setTalking(flag) {
    talking = flag;
  }

  function setEmotion(e) {
    emotion = e || 'neutral';
  }

  function start() {
    if (raf) return;
    function loop(now) {
      const dt = now - lastTime;
      lastTime = now;
      update(dt);
      draw();
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
  }

  function update(dt) {
    breathe += dt * BREATHE_SPEED;
    if (talking) {
      pulse += dt * 0.008;
      frameTimer += dt;
      if (frameTimer > FRAME_SPEED_MS) {
        frameTimer = 0;
        currentFrame = (currentFrame + 1) % FRAME_COUNT;
        targetFrame = currentFrame;
      }
    } else {
      pulse += dt * 0.002;
      frameTimer = 0;
    }

    if (!talking && currentFrame !== targetFrame) {
      // Smoothly cross-fade toward target frame when not talking
      frameTimer += dt;
      if (frameTimer > 120) {
        frameTimer = 0;
        currentFrame = targetFrame;
      }
    }
  }

  function draw() {
    if (!img || !loaded) return;
    const f = talking ? currentFrame : targetFrame;
    const src = frameImages[f]?.src || FRAME_PATH(f);
    if (img.src !== src && src) {
      img.src = src;
    }
    const baseScale = 1 + Math.sin(breathe) * BREATHE_AMP;
    const talkScale = talking ? 1 + Math.sin(pulse) * 0.025 : 0;
    const scale = baseScale + talkScale;
    const rot = talking ? Math.sin(pulse * 2) * 0.5 : 0;
    img.style.transform = `scale(${scale}) rotate(${rot}deg)`;
    img.style.filter = EMOTION_FILTERS[emotion] || EMOTION_FILTERS.neutral;
    if (halo) {
      halo.style.opacity = talking ? (0.6 + Math.sin(pulse * 4) * 0.25) : 0;
    }
  }

  function destroy() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    if (wrap && wrap.parentNode) wrap.parentNode.removeChild(wrap);
    container = null;
    wrap = null;
    img = null;
    halo = null;
  }

  global.HakkoAvatar = {
    init,
    start,
    setFrame,
    nextFrame,
    setTalking,
    setEmotion,
    destroy,
  };
})(window);
