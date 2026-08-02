// LYTA v4.0 animated avatar — procedural 3D-style Canvas2D face.
// Shaded sphere, depth-mapped eye tracking, speaking jaw, breathing,
// audio-reactive glow, and emotion-driven color. No external assets.
(function (global) {
  'use strict';

  let canvas = null;
  let ctx = null;
  let raf = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let isTalking = false;
  let emotion = 'neutral';
  let mouse = { x: 0.5, y: 0.5 };
  let blink = 0;
  let blinkTimer = 0;
  let nextBlink = 3000;
  let time = 0;
  let audioLevel = 0;
  let targetMouthOpen = 0;
  let mouthOpen = 0;
  let headRot = { x: 0, y: 0, z: 0 };
  let jawRot = 0;
  let bounds = null;
  let isSpeaking = false;
  let speakPulse = 0;

  const EMOTIONS = {
    neutral:  { skinTop: '#A88BFF', skinMid: '#6B3FD8', skinBot: '#1B0B3A', glow: '#00FFCC', iris: '#BD93FF', pupil: '#000' },
    happy:    { skinTop: '#C4A8FF', skinMid: '#8A56D6', skinBot: '#2B0F5A', glow: '#00FFCC', iris: '#FFFFFF', pupil: '#000' },
    love:     { skinTop: '#F4C4E0', skinMid: '#D86BA8', skinBot: '#4A0F2A', glow: '#F29DB4', iris: '#FF2D55', pupil: '#000' },
    angry:    { skinTop: '#FFD48A', skinMid: '#E86A3C', skinBot: '#3A0A0A', glow: '#FFB000', iris: '#FF0000', pupil: '#000' },
    sad:      { skinTop: '#9BABD6', skinMid: '#5B6B9B', skinBot: '#161B33', glow: '#6B7BA8', iris: '#8A9BC4', pupil: '#000' },
    surprised:{ skinTop: '#E8FFFF', skinMid: '#9BFFFF', skinBot: '#1A3A3A', glow: '#00FFCC', iris: '#BD93FF', pupil: '#000' },
    tired:    { skinTop: '#6AAEAE', skinMid: '#2F6B6B', skinBot: '#051A1A', glow: '#007F7F', iris: '#00BF99', pupil: '#000' },
    confused: { skinTop: '#C4B0FF', skinMid: '#8A56D6', skinBot: '#2B0F5A', glow: '#BD93FF', iris: '#00FFCC', pupil: '#000' }
  };

  function resize() {
    if (!canvas || !bounds) return;
    const rect = bounds.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, Math.floor(rect.width * dpr));
    height = Math.max(1, Math.floor(rect.height * dpr));
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = rect.height + 'px';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
    width = rect.width;
    height = rect.height;
  }

  function init(container) {
    if (!container) return;
    const existing = document.getElementById('avatarCanvas');
    if (!existing) return;
    canvas = existing;
    ctx = canvas.getContext('2d');
    bounds = container;
    resize();

    const parent = container.closest('.avatar');
    if (parent) {
      parent.addEventListener('mousemove', (e) => {
        const rect = parent.getBoundingClientRect();
        mouse.x = (e.clientX - rect.left) / rect.width;
        mouse.y = (e.clientY - rect.top) / rect.height;
      }, { passive: true });
      parent.addEventListener('mouseleave', () => {
        mouse.x = 0.5;
        mouse.y = 0.5;
      });
    }

    window.addEventListener('resize', resize, { passive: true });
    mouse.x = 0.5;
    mouse.y = 0.5;
    start();
  }

  function start() {
    if (raf) return;
    let last = performance.now();
    function loop(now) {
      const dt = now - last;
      last = now;
      update(dt);
      draw();
      raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
  }

  function update(dt) {
    time += dt * 0.001;
    blinkTimer += dt;
    if (blinkTimer > nextBlink) {
      blink = 1;
      blinkTimer = 0;
      nextBlink = 1500 + Math.random() * 4000;
    }
    if (blink > 0) {
      blink -= dt * 0.008;
      if (blink < 0) blink = 0;
    }

    // 3D head rotation toward mouse
    const targetX = (mouse.y - 0.5) * 0.35;
    const targetY = (mouse.x - 0.5) * 0.35;
    headRot.x += (targetX - headRot.x) * 0.08;
    headRot.y += (targetY - headRot.y) * 0.08;
    headRot.z = Math.sin(time * 0.7) * 0.02;

    // Jaw motion when speaking
    audioLevel *= 0.85;
    targetMouthOpen = isTalking ? 0.2 + audioLevel * 0.65 : 0;
    targetMouthOpen = Math.min(0.9, targetMouthOpen);
    mouthOpen += (targetMouthOpen - mouthOpen) * 0.3;
    jawRot += ((mouthOpen * 0.25) - jawRot) * 0.2;

    // Speaking pulse
    isSpeaking = isTalking && audioLevel > 0.05;
    speakPulse += dt * 0.006;
  }

  function draw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const cx = width / 2;
    const cy = height / 2;
    const r = Math.min(width, height) * 0.42;
    const palette = EMOTIONS[emotion] || EMOTIONS.neutral;
    const glow = palette.glow;
    const iris = palette.iris;

    ctx.save();
    ctx.translate(cx, cy);

    // Outer reactive glow ring
    const pulse = 1 + Math.sin(time * 2) * 0.03 + (isSpeaking ? audioLevel * 0.12 : 0);
    const ringGrad = ctx.createRadialGradient(0, 0, r * 0.85, 0, 0, r * 1.35);
    ringGrad.addColorStop(0, glow + '00');
    ringGrad.addColorStop(0.5, glow + '55');
    ringGrad.addColorStop(1, glow + '00');
    ctx.fillStyle = ringGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.3 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // 3D head tilt
    ctx.save();
    ctx.rotate(headRot.z);
    ctx.scale(1 + headRot.y * 0.05, 1 + headRot.x * 0.05);
    ctx.translate(headRot.y * r * 0.25, headRot.x * r * 0.25);

    // Sphere body with depth shading
    const bodyGrad = ctx.createRadialGradient(
      -r * 0.35 + headRot.y * r * 0.2,
      -r * 0.45 + headRot.x * r * 0.2,
      r * 0.1,
      0, 0, r
    );
    bodyGrad.addColorStop(0, palette.skinTop);
    bodyGrad.addColorStop(0.45, palette.skinMid);
    bodyGrad.addColorStop(0.85, palette.skinBot);
    bodyGrad.addColorStop(1, '#000000');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    // Rim light
    ctx.strokeStyle = glow + '44';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.98, 0, Math.PI * 2);
    ctx.stroke();

    // Cybernetic crosshair rings
    ctx.strokeStyle = glow + '22';
    ctx.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.rotate((time * 0.04 + i * Math.PI * 2 / 3) % (Math.PI * 2));
      ctx.beginPath();
      ctx.moveTo(r * 0.72, 0);
      ctx.lineTo(r * 0.95, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Eyes
    const eyeY = -r * 0.12 + headRot.x * r * 0.18;
    const eyeX = r * 0.30 + headRot.y * r * 0.18;
    const eyeRX = r * 0.13;
    const eyeRY = r * 0.16;
    const lookX = (mouse.x - 0.5) * r * 0.22;
    const lookY = (mouse.y - 0.5) * r * 0.18;

    drawEye(eyeX, eyeY, eyeRX, eyeRY, lookX, lookY, iris, palette.pupil);
    drawEye(-eyeX, eyeY, eyeRX, eyeRY, lookX, lookY, iris, palette.pupil);

    // Mouth / jaw
    drawMouth(r, headRot, mouthOpen, palette);

    // Glitch scanlines
    ctx.globalCompositeOperation = 'overlay';
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let y = -r; y < r; y += 4) {
      ctx.fillRect(-r, y, r * 2, 1);
    }
    ctx.globalCompositeOperation = 'source-over';

    ctx.restore();
    ctx.restore();

    // Audio ring outside head
    if (isSpeaking && audioLevel > 0.05) {
      ctx.strokeStyle = glow + '77';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.98 + audioLevel * 0.18), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawEye(x, y, rx, ry, lookX, lookY, iris, pupil) {
    const lid = blink;
    const openY = ry * (1 - Math.max(0, lid - 0.3) * 0.95);

    // Sclera
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, openY, 0, 0, Math.PI * 2);
    ctx.fill();

    // Iris
    if (lid <= 0.7) {
      const irisR = rx * 0.55;
      const irisGrad = ctx.createRadialGradient(
        x + lookX * 0.3, y + lookY * 0.3, irisR * 0.1,
        x + lookX * 0.3, y + lookY * 0.3, irisR
      );
      irisGrad.addColorStop(0, iris);
      irisGrad.addColorStop(1, '#000000');
      ctx.fillStyle = irisGrad;
      ctx.beginPath();
      ctx.ellipse(x + lookX, y + lookY, irisR, irisR * (openY / ry), 0, 0, Math.PI * 2);
      ctx.fill();

      // Pupil
      ctx.fillStyle = pupil;
      ctx.beginPath();
      ctx.arc(x + lookX, y + lookY, irisR * 0.42, 0, Math.PI * 2);
      ctx.fill();

      // Highlight
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath();
      ctx.arc(x + lookX - irisR * 0.25, y + lookY - irisR * 0.25, irisR * 0.12, 0, Math.PI * 2);
      ctx.fill();
    }

    // Eyelid
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = Math.max(1, r * 0.015);
    ctx.beginPath();
    ctx.ellipse(x, y, rx, openY, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawMouth(r, headRot, open, palette) {
    const baseY = r * 0.26 + headRot.x * r * 0.12;
    const mouthW = r * 0.38;
    const openH = open * r * 0.45;

    ctx.save();
    ctx.translate(0, baseY);
    ctx.rotate(jawRot * 0.3);

    if (open < 0.05) {
      // Closed smile
      ctx.strokeStyle = 'rgba(0,0,0,0.7)';
      ctx.lineWidth = Math.max(2, r * 0.035);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-mouthW / 2, 0);
      ctx.quadraticCurveTo(0, r * 0.08, mouthW / 2, 0);
      ctx.stroke();
    } else {
      // Open mouth with depth
      const mouthGrad = ctx.createLinearGradient(0, -openH, 0, openH);
      mouthGrad.addColorStop(0, '#330000');
      mouthGrad.addColorStop(0.5, '#000000');
      mouthGrad.addColorStop(1, '#661111');
      ctx.fillStyle = mouthGrad;
      ctx.beginPath();
      ctx.moveTo(-mouthW / 2, 0);
      ctx.quadraticCurveTo(-mouthW * 0.2, -openH * 0.4, 0, -openH * 0.15);
      ctx.quadraticCurveTo(mouthW * 0.2, -openH * 0.4, mouthW / 2, 0);
      ctx.quadraticCurveTo(mouthW * 0.15, openH * 0.8, 0, openH);
      ctx.quadraticCurveTo(-mouthW * 0.15, openH * 0.8, -mouthW / 2, 0);
      ctx.fill();

      // Lips
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.lineWidth = Math.max(2, r * 0.03);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-mouthW / 2, 0);
      ctx.quadraticCurveTo(-mouthW * 0.2, -openH * 0.4, 0, -openH * 0.15);
      ctx.quadraticCurveTo(mouthW * 0.2, -openH * 0.4, mouthW / 2, 0);
      ctx.stroke();
    }

    ctx.restore();
  }

  function setTalking(flag) {
    isTalking = flag;
  }

  function setEmotion(e) {
    emotion = e;
  }

  function setAudioLevel(level) {
    audioLevel = Math.max(0, Math.min(1, level));
  }

  function setTargetRot(x, y) {
    mouse.x = 0.5 + y * 0.5;
    mouse.y = 0.5 + x * 0.5;
  }

  function getState() {
    return { talking: isTalking, emotion, audioLevel };
  }

  function destroy() {
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    canvas = null;
    ctx = null;
  }

  global.LYTAAvatar = {
    init,
    start,
    setTalking,
    setEmotion,
    setAudioLevel,
    setTargetRot,
    getState,
    destroy,
  };
})(window);
