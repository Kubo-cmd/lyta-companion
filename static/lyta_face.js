/* LYTA Face Driver — MediaPipe FaceLandmarker (vendored, local) -> Live2D pose.
   Pure landmark math is exported for deterministic testing:
   window.LYTAFace.landmarksToPose(landmarks) -> {yaw, pitch, eyeL, eyeR, mouth}
   Conventions (mirror feel): user turns head to their right -> avatar yaw +1.
   User looks down -> pitch -1. All outputs clamped roughly to [-1, 1] / [0, 1]. */
(function () {
  'use strict';

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  // Canonical MediaPipe FaceMesh indices.
  const IDX = {
    nose: 1,
    leftEyeOuter: 33, leftEyeInner: 133, leftEyeTop: 159, leftEyeBottom: 145,
    rightEyeOuter: 263, rightEyeInner: 362, rightEyeTop: 386, rightEyeBottom: 374,
    mouthLeft: 61, mouthRight: 291, lipTop: 13, lipBottom: 14,
  };

  function landmarksToPose(lm) {
    if (!lm || lm.length < 400) return null;
    const nose = lm[IDX.nose];
    const eyeCL = mid(lm[IDX.leftEyeOuter], lm[IDX.leftEyeInner]);
    const eyeCR = mid(lm[IDX.rightEyeOuter], lm[IDX.rightEyeInner]);
    const midEyes = mid(eyeCL, eyeCR);
    const eyeDist = Math.max(dist(eyeCL, eyeCR), 1e-6);

    // Head yaw: nose offset from eye-line center, mirrored for selfie view.
    const yaw = clamp(-((nose.x - midEyes.x) / eyeDist) * 2.2, -1, 1);

    // Head pitch: nose height between eye line and mouth line (~0.45 neutral).
    const mouthMidY = (lm[IDX.lipTop].y + lm[IDX.lipBottom].y) / 2;
    const faceSpan = Math.max(mouthMidY - midEyes.y, 1e-6);
    const pitchRaw = (nose.y - midEyes.y) / faceSpan;
    const pitch = clamp((0.45 - pitchRaw) * 2.4, -1, 1);

    // Eye openness from eye aspect ratio (open ~0.28, closed ~0.02).
    const earL = dist(lm[IDX.leftEyeTop], lm[IDX.leftEyeBottom]) / Math.max(dist(lm[IDX.leftEyeOuter], lm[IDX.leftEyeInner]), 1e-6);
    const earR = dist(lm[IDX.rightEyeTop], lm[IDX.rightEyeBottom]) / Math.max(dist(lm[IDX.rightEyeOuter], lm[IDX.rightEyeInner]), 1e-6);
    const eyeL = clamp((earL - 0.06) / 0.20, 0, 1);
    const eyeR = clamp((earR - 0.06) / 0.20, 0, 1);

    // Mouth openness: inner-lip gap relative to mouth width.
    const mouthW = Math.max(dist(lm[IDX.mouthLeft], lm[IDX.mouthRight]), 1e-6);
    const mouthRatio = dist(lm[IDX.lipTop], lm[IDX.lipBottom]) / mouthW;
    const mouth = clamp((mouthRatio - 0.015) * 3.2, 0, 1);

    return { yaw, pitch, eyeL, eyeR, mouth };
  }

  class FaceDriver {
    constructor(opts) {
      this.video = opts.video;
      this.onPose = opts.onPose || (() => {});
      this.onState = opts.onState || (() => {});
      this.landmarker = null;
      this.stream = null;
      this.running = false;
      this._raf = 0;
      this._lastVideoTime = -1;
    }

    async _loadLandmarker() {
      if (this.landmarker) return this.landmarker;
      const vision = await import('./vendor/mediapipe/vision_bundle.mjs');
      const fileset = await vision.FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');
      const make = (delegate) => vision.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: './vendor/mediapipe/face_landmarker.task',
          delegate,
        },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFacialTransformationMatrixes: false,
        outputFaceBlendshapes: false,
      });
      try {
        this.landmarker = await make('GPU');
      } catch (e) {
        this.landmarker = await make('CPU');
      }
      return this.landmarker;
    }

    async start() {
      if (this.running) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('camera API unavailable');
      }
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
      await this._loadLandmarker();
      this.running = true;
      this.onState('on');
      const loop = () => {
        if (!this.running) return;
        this._raf = requestAnimationFrame(loop);
        if (this.video.readyState >= 2 && this.video.currentTime !== this._lastVideoTime) {
          this._lastVideoTime = this.video.currentTime;
          try {
            const res = this.landmarker.detectForVideo(this.video, performance.now());
            const lm = res && res.faceLandmarks && res.faceLandmarks[0];
            if (lm) this.onPose(landmarksToPose(lm));
          } catch (e) {
            /* transient frame errors are ignored; loop keeps running */
          }
        }
      };
      loop();
    }

    stop() {
      this.running = false;
      cancelAnimationFrame(this._raf);
      if (this.stream) {
        this.stream.getTracks().forEach(t => t.stop());
        this.stream = null;
      }
      if (this.video) this.video.srcObject = null;
      this.onState('off');
    }
  }

  window.LYTAFace = { landmarksToPose, FaceDriver, IDX };
})();
