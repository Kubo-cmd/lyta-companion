// LYTA v4.0 avatar driver — procedural 3D-style Canvas2D face.
// Replaces the flat face with a shaded sphere, depth, 3D eye tracking,
// speaking jaw motion, breathing, and audio-reactive glow.
(function (global) {
  'use strict';

  let avatarEl = null;
  let imgEl = null;
  let canvasEl = null;
  let asciiEl = null;
  let isTalking = false;
  let emotion = 'neutral';

  const COLORS = {
    neutral:  { fg: '#00FFCC', bg: '#8A56D6', glow: '#00FFCC', iris: '#BD93FF' },
    happy:    { fg: '#00FFCC', bg: '#BD93FF', glow: '#00FFCC', iris: '#FFFFFF' },
    love:     { fg: '#F29DB4', bg: '#8A56D6', glow: '#F29DB4', iris: '#FF4D4D' },
    angry:    { fg: '#FFB000', bg: '#FF4D4D', glow: '#FFB000', iris: '#FF0000' },
    sad:      { fg: '#6B7BA8', bg: '#3D4A6B', glow: '#6B7BA8', iris: '#8A9BC4' },
    surprised:{ fg: '#00FFCC', bg: '#FFFFFF', glow: '#00FFCC', iris: '#BD93FF' },
    tired:    { fg: '#007F7F', bg: '#003B3B', glow: '#007F7F', iris: '#00BF99' },
    confused: { fg: '#BD93FF', bg: '#8A56D6', glow: '#BD93FF', iris: '#00FFCC' }
  };

  function init(container) {
    if (!container) return;
    avatarEl = document.getElementById('avatar');
    imgEl = document.getElementById('avatarImage');
    canvasEl = document.getElementById('avatarCanvas');
    asciiEl = document.getElementById('lytaAsciiFace');
    // 3D mode = the procedural Canvas2D face on #avatarCanvas (LYTAAvatar).
    // The static image must stay hidden here, or 3D looks identical to LYTA mode.
    if (imgEl) {
      imgEl.style.display = 'none';
      imgEl.style.opacity = '0';
    }
    if (asciiEl) {
      asciiEl.style.display = 'none';
      asciiEl.style.opacity = '0';
    }
    if (canvasEl) {
      canvasEl.style.display = 'block';
      canvasEl.classList.add('visible');
    }
    if (global.LYTAAvatar) {
      // keep the procedural canvas running as an audio-reactive fallback layer
      global.LYTAAvatar.init(container);
      global.LYTAAvatar.setTalking(false);
    }
    applyEmotion();
  }

  function applyEmotion() {
    if (!avatarEl) return;
    const color = (COLORS[emotion] || COLORS.neutral).glow;
    avatarEl.style.boxShadow = `0 0 24px ${color}, inset 0 0 20px rgba(189, 147, 255, 0.25)`;
    if (global.LYTAAvatar) global.LYTAAvatar.setEmotion(emotion);
  }

  function setTalking(flag) {
    isTalking = flag;
    if (!avatarEl) return;
    if (flag) {
      avatarEl.classList.add('speaking');
    } else {
      avatarEl.classList.remove('speaking');
    }
    if (global.LYTAAvatar) global.LYTAAvatar.setTalking(flag);
  }

  function setEmotion(e) {
    emotion = e;
    applyEmotion();
  }

  function setTargetRot(x, y) {
    if (global.LYTAAvatar) global.LYTAAvatar.setTargetRot(x, y);
  }

  function setAudioLevel(level) {
    if (global.LYTAAvatar) global.LYTAAvatar.setAudioLevel(level);
  }

  function getState() {
    return { talking: isTalking, emotion };
  }

  function destroy() {
    avatarEl = null;
    imgEl = null;
    canvasEl = null;
    asciiEl = null;
    isTalking = false;
    emotion = 'neutral';
    if (global.LYTAAvatar) global.LYTAAvatar.destroy();
  }

  global.LYTA3D = {
    init,
    setTalking,
    setEmotion,
    setAudioLevel,
    setTargetRot,
    getState,
    destroy
  };
})(window);
