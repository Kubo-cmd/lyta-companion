// lyta_live2d.js — LYTA Live2D Engine (Cubism SDK 4)
// LYTA sovereign anime companion renderer.
// Loads any .model3.json with .moc3, textures, motions, expressions.
// Falls back to existing 2D avatar image if no model is configured or loading fails.
// ES module: load Cubism Core as a global script before this module.

import {
  CubismFramework,
  Option,
  LogLevel
} from './cubism-sdk/Framework/dist/live2dcubismframework.js';
import { CubismModelSettingJson } from './cubism-sdk/Framework/dist/cubismmodelsettingjson.js';
import { CubismUserModel } from './cubism-sdk/Framework/dist/model/cubismusermodel.js';
import { CubismMatrix44 } from './cubism-sdk/Framework/dist/math/cubismmatrix44.js';
import { CubismString } from './cubism-sdk/Framework/dist/utils/cubismstring.js';
import { CubismEyeBlink } from './cubism-sdk/Framework/dist/effect/cubismeyeblink.js';
import { CubismBreath, BreathParameterData } from './cubism-sdk/Framework/dist/effect/cubismbreath.js';
import { CubismDefaultParameterId } from './cubism-sdk/Framework/dist/cubismdefaultparameterid.js';
import { csmVector } from './cubism-sdk/Framework/dist/type/csmvector.js';

const DEFAULT_MODEL = 'static/models/hiyori/Hiyori.model3.json';

function id(s) {
  return CubismFramework.getIdManager().getId(s);
}

class LYTAUserModel extends CubismUserModel {
  constructor() {
    super();
    this._modelSetting = null;
    this._modelHomeDir = '';
    this._textures = [];
    this._motions = new Map();
    this._expressions = new Map();
    this._hiddenPartIndices = [];
    this._idleGroup = 'Idle';
    this._talkGroup = 'Talk';
    this._userTimeSeconds = 0.0;

    this._eyeBlinkIds = new csmVector();
    this._lipSyncIds = new csmVector();
    this._lipSyncIds.pushBack(id(CubismDefaultParameterId.ParamMouthOpenY));

    this._idParamAngleX = id(CubismDefaultParameterId.ParamAngleX);
    this._idParamAngleY = id(CubismDefaultParameterId.ParamAngleY);
    this._idParamAngleZ = id(CubismDefaultParameterId.ParamAngleZ);
    this._idParamEyeBallX = id(CubismDefaultParameterId.ParamEyeBallX);
    this._idParamEyeBallY = id(CubismDefaultParameterId.ParamEyeBallY);
    this._idParamMouthOpenY = id(CubismDefaultParameterId.ParamMouthOpenY);
    this._idParamBodyAngleX = id(CubismDefaultParameterId.ParamBodyAngleX);
    this._idParamBreath = id(CubismDefaultParameterId.ParamBreath);
    this._idParamEyeLOpen = id(CubismDefaultParameterId.ParamEyeLOpen);
    this._idParamEyeROpen = id(CubismDefaultParameterId.ParamEyeROpen);
    this._facePose = null;
    this._facePoseAt = 0;
    this._faceSmooth = { yaw: 0, pitch: 0, eyeL: 1, eyeR: 1, mouth: 0 };

    this._tmpMatrix = new CubismMatrix44();
  }

  setLipSyncValue(v) { this._lipSyncValue = v; }

  setFacePose(pose) {
    this._facePose = pose;
    this._facePoseAt = performance.now();
  }

  clearFacePose() {
    this._facePose = null;
    this._facePoseAt = 0;
  }

  async loadAssets(gl, modelPath) {
    this._modelHomeDir = modelPath.substring(0, modelPath.lastIndexOf('/') + 1);
    const jsonBuf = await fetch(modelPath).then(r => r.arrayBuffer());
    this._modelSetting = new CubismModelSettingJson(jsonBuf, jsonBuf.byteLength);

    const mocPath = this._modelHomeDir + this._modelSetting.getModelFileName();
    const mocBuf = await fetch(mocPath).then(r => r.arrayBuffer());
    this.loadModel(mocBuf, mocBuf.byteLength);
    { const a = this._modelMatrix.getArray(); a[0] = 3.0; a[5] = 3.0; a[12] = 0; a[13] = -0.8; }

    this.createRenderer(1);
    this._renderer.startUp(gl);

    this._setupEyeBlinkIds();
    this._setupLipSyncIds();

    const exprCount = this._modelSetting.getExpressionCount();
    for (let i = 0; i < exprCount; i++) {
      const name = this._modelSetting.getExpressionName(i);
      const file = this._modelSetting.getExpressionFileName(i);
      const buf = await fetch(this._modelHomeDir + file).then(r => r.arrayBuffer());
      const motion = this.loadExpression(buf, buf.byteLength, name);
      this._expressions.set(name, motion);
    }

    const physFile = this._modelSetting.getPhysicsFileName();
    if (physFile && physFile !== '') {
      const buf = await fetch(this._modelHomeDir + physFile).then(r => r.arrayBuffer());
      this.loadPhysics(buf, buf.byteLength);
    }

    const poseFile = this._modelSetting.getPoseFileName();
    if (poseFile && poseFile !== '') {
      const buf = await fetch(this._modelHomeDir + poseFile).then(r => r.arrayBuffer());
      this.loadPose(buf, buf.byteLength);
    }

    this._breath = CubismBreath.create();
    const breathParams = new csmVector();
    breathParams.pushBack(new BreathParameterData(this._idParamAngleX, 0.0, 15.0, 2.0, 0.5));
    breathParams.pushBack(new BreathParameterData(this._idParamAngleY, 0.0, 10.0, 3.0, 0.5));
    breathParams.pushBack(new BreathParameterData(id(CubismDefaultParameterId.ParamAngleZ), 0.0, 10.0, 3.0, 0.5));
    breathParams.pushBack(new BreathParameterData(this._idParamBodyAngleX, 0.0, 4.0, 3.0, 0.5));
    breathParams.pushBack(new BreathParameterData(this._idParamBreath, 0.5, 0.5, 2.0, 1.0));
    this._breath.setParameters(breathParams);

    const texCount = this._modelSetting.getTextureCount();
    for (let i = 0; i < texCount; i++) {
      const file = this._modelSetting.getTextureFileName(i);
      const img = await loadTextureImage(this._modelHomeDir + file);
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      // Premultiply on upload so mipmaps average premultiplied colors.
      // Without this, transparent texels' garbage RGB (white in the atlas)
      // bleeds into silhouette mips as a bright halo around the model.
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this._textures.push(tex);
      this._renderer.bindTexture(i, tex);
    }
    this._renderer.setIsPremultipliedAlpha(true);
    this._renderer.setIsCulling(false);

    this._setupMotionGroups();
    if (this._model) {
      for (let i = 0; i < this._model.getDrawableCount(); i++) {
        const nm = this._model.getDrawableId(i)?.getString?.()?.s || '';
        if (nm.startsWith('HitArea')) {
          const p = this._model.getDrawableParentPartIndex(i);
          if (!this._hiddenPartIndices.includes(p)) this._hiddenPartIndices.push(p);
        }
      }
    }
    return this;
  }

  _setupEyeBlinkIds() {
    if (!this._modelSetting || !this._model) return;
    const ids = new csmVector();
    for (let i = 0; i < this._modelSetting.getEyeBlinkParameterCount(); i++) {
      ids.pushBack(this._modelSetting.getEyeBlinkParameterId(i));
    }
    if (ids.getSize() > 0) {
      this._eyeBlinkIds = ids;
      this._eyeBlink = CubismEyeBlink.create(this._modelSetting);
    }
  }

  _setupLipSyncIds() {
    if (!this._modelSetting || !this._model) return;
    const ids = new csmVector();
    for (let i = 0; i < this._modelSetting.getLipSyncParameterCount(); i++) {
      ids.pushBack(this._modelSetting.getLipSyncParameterId(i));
    }
    if (ids.getSize() > 0) this._lipSyncIds = ids;
  }

  _setupMotionGroups() {
    for (let i = 0; i < this._modelSetting.getMotionGroupCount(); i++) {
      const group = this._modelSetting.getMotionGroupName(i);
      const lower = group.toLowerCase();
      if (lower.includes('idle')) this._idleGroup = group;
      if (lower.includes('talk') || lower.includes('speak') || lower.includes('lip')) this._talkGroup = group;
    }
  }

  async startMotion(group, no, priority = 3) {
    if (!this._modelSetting) return;
    const count = this._modelSetting.getMotionCount(group);
    if (!count) return;
    const name = CubismString.getFormatedString('{0}_{1}', group, no);
    let motion = this._motions.get(name);
    if (!motion) {
      const file = this._modelSetting.getMotionFileName(group, no);
      const buf = await fetch(this._modelHomeDir + file).then(r => r.arrayBuffer());
      const fadeIn = this._modelSetting.getMotionFadeInTimeValue(group, no);
      const fadeOut = this._modelSetting.getMotionFadeOutTimeValue(group, no);
      motion = this.loadMotion(buf, buf.byteLength, name);
      if (fadeIn >= 0.0) motion.setFadeInTime(fadeIn);
      if (fadeOut >= 0.0) motion.setFadeOutTime(fadeOut);
      motion.setEffectIds(this._eyeBlinkIds, this._lipSyncIds);
      this._motions.set(name, motion);
    }
    this._motionManager.startMotionPriority(motion, false, priority);
  }

  playIdle() {
    if (this._idleGroup) {
      this.startMotion(this._idleGroup, 0, 1).catch(() => {});
    }
  }

  playTalk() {
    if (this._talkGroup) {
      this.startMotion(this._talkGroup, 0, 2).catch(() => {});
    }
  }

  setExpression(name) {
    if (!this._modelSetting || !this._expressionManager) return;
    const expr = this._expressions.get(name) || this._expressions.values().next().value;
    if (expr) this._expressionManager.startMotionPriority(expr, false, 3);
  }

  update(deltaTime, mouseX, mouseY) {
    if (!this._renderer || this._renderer.isGeneratingMask()) return;
    this._userTimeSeconds += deltaTime;

    this._motionManager.updateMotion(this._model, this._userTimeSeconds);
    this._model.loadParameters();
    if (this._expressionManager) this._expressionManager.updateMotion(this._model, this._userTimeSeconds);
    if (this._eyeBlink) this._eyeBlink.updateParameters(this._model, this._userTimeSeconds);
    if (this._breath) this._breath.updateParameters(this._model, this._userTimeSeconds);
    if (this._physics) this._physics.evaluate(this._model, this._userTimeSeconds);
    if (this._pose) this._pose.updateParameters(this._model, this._userTimeSeconds);
    this._model.saveParameters();

    const m = this.getModel();
    const px = mouseX * 2 - 1;
    const py = -(mouseY * 2 - 1);
    m.setParameterValueById(this._idParamAngleX, px * 30);
    m.setParameterValueById(this._idParamAngleY, py * 30);
    m.setParameterValueById(this._idParamEyeBallX, px);
    m.setParameterValueById(this._idParamEyeBallY, py);
    m.setParameterValueById(this._idParamBodyAngleX, px * 10);
    m.setParameterValueById(this._idParamBreath, 0.5 + 0.5 * Math.sin(this._userTimeSeconds * 3));
    m.setParameterValueById(this._idParamMouthOpenY, this._lipSyncValue || 0);

    // Face-drive override (webcam pose wins while fresh; TTS lip-sync wins the mouth).
    if (this._facePose && performance.now() - this._facePoseAt < 1500) {
      const fp = this._facePose, s = this._faceSmooth, k = 0.35;
      const clamp1 = (v) => Math.max(-1, Math.min(1, Number(v) || 0));
      const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
      s.yaw += (clamp1(fp.yaw) - s.yaw) * k;
      s.pitch += (clamp1(fp.pitch) - s.pitch) * k;
      s.eyeL += (clamp01(fp.eyeL) - s.eyeL) * k;
      s.eyeR += (clamp01(fp.eyeR) - s.eyeR) * k;
      s.mouth += (clamp01(fp.mouth) - s.mouth) * k;
      m.setParameterValueById(this._idParamAngleX, s.yaw * 30);
      m.setParameterValueById(this._idParamAngleY, s.pitch * 30);
      m.setParameterValueById(this._idParamBodyAngleX, s.yaw * 10);
      m.setParameterValueById(this._idParamEyeBallX, s.yaw);
      m.setParameterValueById(this._idParamEyeBallY, s.pitch);
      m.setParameterValueById(this._idParamEyeLOpen, s.eyeL);
      m.setParameterValueById(this._idParamEyeROpen, s.eyeR);
      if ((this._lipSyncValue || 0) < 0.02) {
        m.setParameterValueById(this._idParamMouthOpenY, s.mouth);
      }
    }
    for (const p of this._hiddenPartIndices) this._model.setPartOpacityByIndex(p, 0);
    this._model.update();

    if (this._motionManager.isFinished() && this._idleGroup) {
      this.playIdle();
    }
  }

  draw(canvas) {
    if (!this._model || !this._renderer) return;
    const w = canvas.width;
    const h = canvas.height;
    const aspect = w / h;
    const m = this._tmpMatrix;
    m.loadIdentity();
    if (this._modelMatrix) {
      if (aspect > 1.0) {
        m.scale(1.0, 1.0 / aspect);
      } else {
        m.scale(aspect, 1.0);
      }
      m.multiplyByMatrix(this._modelMatrix);
    }
    this._renderer.setMvpMatrix(m);
    this._renderer.setRenderState(null, [0, 0, w, h]);
    this._renderer.drawModel();
  }
}

function loadTextureImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Texture load failed: ' + url));
    img.src = url;
  });
}

function setupWebGL(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) throw new Error('WebGL not available');
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return gl;
}

class LytaLive2D {
  constructor() {
    this.container = null;
    this.canvas = null;
    this.gl = null;
    this.model = null;
    this.ready = false;
    this.talking = false;
    this.emotion = 'neutral';
    this.animFrame = null;
    this.lastTime = 0;
    this.mouseX = 0.5;
    this.mouseY = 0.5;
    this.audioLevel = 0;
    this._lipLevel = 0;
    this._initializing = false;
    this.fallbackLoop = false;
  }

  async init(container) {
    if (this.ready || this._initializing) return;
    this._initializing = true;
    this.container = container;
    const modelPath = localStorage.getItem('lyta_live2d_model') || DEFAULT_MODEL;
    try {
      if (!window.Live2DCubismCore) {
        throw new Error('Cubism Core not loaded. Ensure static/cubism-sdk/Core/live2dcubismcore.min.js is loaded before this module.');
      }
      const option = new Option();
      option.logFunction = () => {};
      option.loggingLevel = LogLevel.LogLevel_Off;
      CubismFramework.startUp(option);
      CubismFramework.initialize();

      // Fixed high internal resolution: the container is only ~192 CSS px,
      // but a 192*dpr backing store looks soft/glitchy on Retina displays
      // (and whenever init runs before layout settles). Render at a fixed
      // 768x768 and let CSS scale it into the circle.
      const size = 768;
      this.canvas = document.getElementById('live2dCanvas') || document.createElement('canvas');
      this.canvas.width = size;
      this.canvas.height = size;
      this.canvas.style.width = '100%';
      this.canvas.style.height = '100%';
      this.canvas.style.position = 'absolute';
      this.canvas.style.inset = '0';
      this.canvas.style.borderRadius = '50%';
      this.canvas.style.display = 'none';
      this.canvas.id = 'live2dCanvas';
      if (!this.canvas.parentNode) this.container.appendChild(this.canvas);
      this.gl = setupWebGL(this.canvas);

      const model = new LYTAUserModel();
      await model.loadAssets(this.gl, modelPath);
      this.model = model;
      this.ready = true;

      const avatarEl = document.getElementById('avatar');
      const showLive2D = !!(avatarEl && avatarEl.classList.contains('live2d'));
      const img = document.getElementById('avatarImage');
      if (img) {
        img.style.opacity = showLive2D ? '0' : '1';
        img.style.zIndex = showLive2D ? '1' : '3';
      }
      this.canvas.style.display = showLive2D ? 'block' : 'none';
      this.canvas.style.zIndex = showLive2D ? '3' : '1';
      this.canvas.classList.add('ready');
      this._startLoop();
      model.playIdle();
    } catch (e) {
      console.warn('[LYTA.Live2D] failed to init, using fallback:', e);
      this._useFallback();
    } finally {
      this._initializing = false;
    }
  }

  _useFallback() {
    this.ready = false;
    if (this.canvas) this.canvas.style.display = 'none';
    const img = document.getElementById('avatarImage');
    if (img) {
      img.style.display = 'block';
      img.style.width = '100%';
      img.style.height = '100%';
      img.style.opacity = '1';
    }
    this._startFallbackLoop();
  }

  _startFallbackLoop() {
    if (this.fallbackLoop) return;
    this.fallbackLoop = true;
    const avatar = document.getElementById('avatar');
    if (!avatar) return;
    let last = performance.now();
    let phase = 0;
    const step = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      phase += dt * 2;
      const s = 1 + Math.sin(phase) * 0.02;
      const y = Math.sin(phase * 0.7) * 2;
      // Only animate if no canvas avatar is driving the face
      const canvas = document.getElementById('avatarCanvas');
      if (!canvas || canvas.style.display === 'none' || canvas.classList.contains('lyta-gl')) {
        avatar.style.transform = `scale(${s}) translateY(${y}px)`;
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  _startLoop() {
    this.lastTime = performance.now();
    const loop = (now) => {
      this.animFrame = requestAnimationFrame(loop);
      const dt = Math.min((now - this.lastTime) / 1000, 0.1);
      this.lastTime = now;
      if (this.ready && this.model) {
        const measured = this.talking ? Math.min(1, (this.audioLevel || 0) * 2.4) : 0;
        const synthetic = this.talking && measured < 0.03 ? 0.28 + 0.22 * Math.abs(Math.sin(now * 0.015)) : 0;
        const target = Math.max(measured, synthetic);
        this._lipLevel += (target - this._lipLevel) * 0.35;
        if (!this.talking) this._lipLevel *= 0.8;
        this.model.setLipSyncValue(this._lipLevel);
        this.model.update(dt, this.mouseX, this.mouseY);
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT | this.gl.DEPTH_BUFFER_BIT);
        this.model.draw(this.canvas);
      }
    };
    this.animFrame = requestAnimationFrame(loop);
  }

  setTalking(active) {
    this.talking = active;
    const avatar = document.getElementById('avatar');
    if (!this.ready && avatar) {
      avatar.classList.toggle('speaking', active);
      // Preserve avatar mode classes; don't let the fallback override them.
      if (avatar.className.includes('hakko')) avatar.classList.add('hakko');
      if (avatar.className.includes('webgl')) avatar.classList.add('webgl');
    }
    if (this.ready && this.model) {
      if (active) this.model.playTalk();
    }
  }

  setEmotion(emotion) {
    this.emotion = emotion;
    if (this.ready && this.model) {
      this.model.setExpression(emotion);
      const motions = { neutral: 0, happy: 1, love: 2, surprised: 4, sad: 5, angry: 6, tired: 7, confused: 8 };
      const idx = motions[emotion];
      if (idx !== undefined) this.model.startMotion('Idle', idx, 2).catch(() => {});
    }
    const avatar = document.getElementById('avatar');
    if (!this.ready && avatar) {
      const moods = ['neutral','love','happy','angry','sad','surprised','tired','confused'];
      const wasHakko = avatar.classList.contains('hakko');
      const wasWebgl = avatar.classList.contains('webgl');
      moods.forEach(m => avatar.classList.remove(m));
      avatar.classList.add(emotion);
      if (wasHakko) avatar.classList.add('hakko');
      if (wasWebgl) avatar.classList.add('webgl');
    }
  }

  setAudioLevel(level) {
    this.audioLevel = Math.max(0, Math.min(1, Number(level) || 0));
  }

  setTargetRot(x, y) {
    this.mouseX = x;
    this.mouseY = y;
  }

  setFacePose(pose) {
    if (this.ready && this.model) this.model.setFacePose(pose);
  }

  clearFacePose() {
    if (this.ready && this.model) this.model.clearFacePose();
  }

  playMotion(group, no) {
    if (this.ready && this.model) {
      this.model.startMotion(group, no, 3).catch(e => console.warn('[LYTA.Live2D] motion failed', e));
    }
  }

  destroy() {
    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (this.ready && this.model) this.model.deleteRenderer();
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this.ready = false;
  }
}

const engine = new LytaLive2D();
if (typeof window !== 'undefined') window.LYTALive2D = engine;
export default engine;
