
    const input = document.getElementById('input');
    const sendBtn = document.getElementById('sendBtn');
    const micBtn = document.getElementById('micBtn');
    const chat = document.getElementById('chat');
    const loading = document.getElementById('loading');
    const ttsCheck = document.getElementById('ttsCheck');
    const parrotCheck = document.getElementById('parrotCheck');
    const streamCheck = document.getElementById('streamCheck');
    // PARROT MODE: LYTA reads back what you type. Default ON.
    window.PARROT_MODE = parrotCheck ? parrotCheck.checked : true;
    if (parrotCheck) {
      parrotCheck.addEventListener('change', () => { window.PARROT_MODE = parrotCheck.checked; });
    }
    const v2vCheck = document.getElementById('v2vCheck');
    const topCheck = document.getElementById('topCheck');
    const langCheck = document.getElementById('langCheck');
    const ttsLangCheck = document.getElementById('ttsLangCheck');
    const micSelect = document.getElementById('micSelect');
    const voiceCycleCheck = document.getElementById('voiceCycleCheck');
    const micStatus = document.getElementById('micStatus');
    const terminalPane = document.getElementById('terminalPane');
    const avatar = document.getElementById('avatar');
    const emotionLabel = document.getElementById('emotionLabel');
    const minBtn = document.getElementById('minBtn');
    const closeBtn = document.getElementById('closeBtn');
    const speechBubble = document.getElementById('speechBubble');

    const clearBtn = document.getElementById('clearBtn');

    let isListening = false;
    let isSpeaking = false;
    let mediaRecorder = null;
    let recordedChunks = [];
    let micStream = null;
    let audioContext = null;
    let analyser = null;
    let selectedDeviceId = '';
    let vadInterval = null;
    let bubbleTimer = null;
    let currentVoice = 'lyta_bright';
    let voiceCycle = ['lyta_jp_bright', 'lyta_bright', 'lyta_jp_emo'];
    let voiceIndex = 0;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let speechRecognition = null;
    let fallbackTimer = null;
    let webSpeechFailed = false;
    let speechSilenceTimer = null;
    let lastSpeechResult = '';
    let speechLastResultTime = 0;
    let inputLanguage = 'ja-JP'; // speech input language (user speaks Japanese by default)
    let outputLanguage = 'en';   // chat text output language
    let ttsLanguage = 'ja';      // assistant voice language (default Japanese for LYTA persona)

    function updateLanguageConfig() {
      inputLanguage = ttsLangCheck.checked ? 'ja-JP' : 'en-US';
      outputLanguage = langCheck.checked ? 'ja' : 'en';
      ttsLanguage = ttsLangCheck.checked ? 'ja' : 'en';
    }

    function terminal(line, muted = false, isError = false) {
      const div = document.createElement('div');
      div.textContent = line;
      if (isError) div.className = 'error';
      else if (muted) div.className = 'muted';
      terminalPane.appendChild(div);
      terminalPane.classList.add('active');
      terminalPane.scrollTop = terminalPane.scrollHeight;
    }

    function clearTerminal() {
      terminalPane.innerHTML = '';
    }

    function showBubble(text, durationMs = 3000) {
      if (!speechBubble) return;
      speechBubble.textContent = text;
      speechBubble.classList.add('visible');
      if (bubbleTimer) clearTimeout(bubbleTimer);
      bubbleTimer = setTimeout(() => {
        speechBubble.classList.remove('visible');
      }, durationMs);
    }

    async function initMicDevices() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        micPermission = 'unsupported';
        updateMicPermissionUI();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(t => t.stop());
        micPermission = 'granted';
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices.filter(d => d.kind === 'audioinput');
        micSelect.innerHTML = '<option value="">Default mic</option>';
        mics.forEach((mic, idx) => {
          const opt = document.createElement('option');
          opt.value = mic.deviceId;
          opt.textContent = mic.label || `Mic ${idx + 1}`;
          micSelect.appendChild(opt);
        });
        updateMicPermissionUI();
      } catch (err) {
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
          micPermission = 'denied';
        } else {
          micPermission = 'unsupported';
        }
        updateMicPermissionUI();
        console.error('mic enumerate error', err);
      }
    }
    initMicDevices();

    micSelect.addEventListener('change', (e) => {
      selectedDeviceId = e.target.value;
      if (micPermission === 'granted') {
        micStatus.textContent = selectedDeviceId ? 'mic selected' : 'mic ready';
      }
    });

    function time() {
      const d = new Date();
      return d.getHours().toString().padStart(2,'0') + ':' + d.getMinutes().toString().padStart(2,'0');
    }

    function addMsg(sender, text) {
      const div = document.createElement('div');
      div.className = 'msg ' + (sender === 'you' ? 'you' : 'lyta');
      const label = sender === 'you' ? 'YOU' : 'LYTA';
      const now = new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
      const msgId = Date.now().toString() + '-' + Math.floor(Math.random() * 1000);
      div.dataset.msgId = msgId;
      const visualizer = (sender !== 'you') ? '<div class="audio-visualizer" id="viz-' + msgId + '"><div class="bar"></div><div class="bar"></div><div class="bar"></div><div class="bar"></div><div class="bar"></div></div>' : '';
      const msgTextId = 'msgText-' + msgId;
      div.innerHTML = `<div class="label">${label} <span class="time">${now}</span></div><span class="msg-text" id="${msgTextId}">${escapeHtml(text)}</span>${visualizer}`;
      chat.appendChild(div);
      chat.scrollTop = chat.scrollHeight;
      const shortText = text.slice(0, 100);
      if (sender !== 'you') showBubble(shortText, 4000);
      return { div, textEl: document.getElementById(msgTextId), msgId };
    }

    function bindVisualizerToSource(sourceNode, msgId) {
      const viz = document.getElementById('viz-' + msgId);
      if (!viz || !playbackCtx) return;
      const analyser = playbackCtx.createAnalyser();
      analyser.fftSize = 32;
      sourceNode.connect(analyser);
      const bars = viz.querySelectorAll('.bar');
      const data = new Uint8Array(analyser.frequencyBinCount);
      let active = true;
      viz.classList.add('visible');
      function render() {
        if (!active) return;
        analyser.getByteFrequencyData(data);
        for (let i = 0; i < bars.length; i++) {
          const idx = Math.floor(i * data.length / bars.length);
          const h = Math.max(3, data[idx] / 255 * 14);
          bars[i].style.height = h + 'px';
        }
        requestAnimationFrame(render);
      }
      render();
      return {
        stop() {
          active = false;
          viz.classList.remove('visible');
        }
      };
    }

    function bindAvatarToSource(sourceNode) {
      if (!playbackCtx || (!window.LYTA3D && !window.LYTALive2D)) return;
      const analyser = playbackCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.5;
      sourceNode.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      let active = true;
      function render() {
        if (!active) return;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const level = sum / (data.length * 255);
        if (window.LYTA3D) window.LYTA3D.setAudioLevel(level);
        if (window.LYTALive2D) window.LYTALive2D.setAudioLevel(level);
        requestAnimationFrame(render);
      }
      render();
      return {
        stop() {
          active = false;
          if (window.LYTA3D) window.LYTA3D.setAudioLevel(0);
          if (window.LYTALive2D) window.LYTALive2D.setAudioLevel(0);
        }
      };
    }

    function escapeHtml(text) {
      const div = document.createElement('div');
      div.textContent = text;
      return div.innerHTML;
    }

    function setEmotion(emotion) {
      emotionLabel.textContent = emotion;
      const map = {
        love: 'var(--purple)',
        happy: 'var(--cyan)',
        angry: 'var(--gold)',
        sad: '#6b7ba8',
        surprised: 'var(--cyan-dim)',
        tired: 'var(--dim)',
        confused: 'var(--purple-dim)',
        neutral: 'var(--cyan)'
      };
      // Hakko format uses minimal chrome; emotion is rendered via image filters only.
      if (!avatar.classList.contains('hakko')) {
        avatar.style.boxShadow = `0 0 24px ${map[emotion] || map.neutral}99`;
      } else {
        avatar.style.boxShadow = '';
      }
      if (window.LYTA3D) window.LYTA3D.setEmotion(emotion);
      if (window.LYTALive2D) window.LYTALive2D.setEmotion(emotion);
    }

    function startSpeaking() {
      isSpeaking = true;
      avatar.classList.add('speaking');
      const img = document.getElementById('avatarImage');
      if (img && !avatar.classList.contains('hakko')) {
        img.classList.add('talking');
        img.style.transform = 'scale(1.14)';
      }
      if (window.LYTA3D) window.LYTA3D.setTalking(true);
      if (window.LYTALive2D) window.LYTALive2D.setTalking(true);
    }

    function stopSpeaking() {
      isSpeaking = false;
      avatar.classList.remove('speaking');
      const img = document.getElementById('avatarImage');
      if (img && !avatar.classList.contains('hakko')) {
        img.classList.remove('talking');
        img.style.transform = 'scale(1.08)';
      }
      if (window.LYTA3D) {
        window.LYTA3D.setTalking(false);
        window.LYTA3D.setAudioLevel(0);
      }
      if (window.LYTALive2D) window.LYTALive2D.setTalking(false);
    }

    let playbackCtx = null;
    let activeVisualizer = null;

    async function initAudio() {
      if (!playbackCtx) {
        playbackCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (playbackCtx.state === 'suspended') {
        await playbackCtx.resume();
      }
      return playbackCtx;
    }

    async function playAudio(url, msgId) {
      if (!url) return;
      const ctx = await initAudio();
      startSpeaking();
      if (activeVisualizer) { activeVisualizer.stop(); activeVisualizer = null; }
      let avatarLevelLoop = null;
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (!res.ok) throw new Error('audio fetch failed: ' + res.status + ' ' + res.statusText);
        const arrayBuf = await res.arrayBuffer();
        const buf = await ctx.decodeAudioData(arrayBuf);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.onended = () => {
          stopSpeaking();
          if (activeVisualizer) { activeVisualizer.stop(); activeVisualizer = null; }
          if (avatarLevelLoop) { avatarLevelLoop.stop(); avatarLevelLoop = null; }
        };
        if (msgId) activeVisualizer = bindVisualizerToSource(src, msgId);
        avatarLevelLoop = bindAvatarToSource(src);
        src.start(0);
      } catch (e) {
        stopSpeaking();
        if (activeVisualizer) { activeVisualizer.stop(); activeVisualizer = null; }
        if (avatarLevelLoop) { avatarLevelLoop.stop(); avatarLevelLoop = null; }
        terminal('Audio error: ' + e.message, true);
        console.error('LYTA audio error:', e);
      }
    }

    function currentApiVoice() {
      if (ttsLanguage !== 'ja') return 'lyta_bright';
      if (voiceCycleCheck && voiceCycleCheck.checked) {
        currentVoice = voiceCycle[voiceIndex % voiceCycle.length];
        voiceIndex = (voiceIndex + 1) % voiceCycle.length;
        return currentVoice;
      }
      return 'lyta_jp_bright';
    }

    const ttsCache = new Map(); // key: voice:text -> audio_url

    async function cachedSpeak(text, voice, language) {
      const key = `${voice}:${language}:${text}`;
      if (ttsCache.has(key)) {
        return ttsCache.get(key);
      }
      const speakRes = await fetch('/api/speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice, language })
      });
      const speakData = await speakRes.json();
      if (speakData.audio_url) {
        ttsCache.set(key, speakData.audio_url);
      }
      return speakData.audio_url;
    }

    async function sendChat(prompt) {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt,
          model: 'gemma2:9b',
          tts: ttsCheck.checked,
          voice: currentApiVoice(),
          language: outputLanguage,
          tts_language: ttsLanguage,
          remember: true
        })
      });
      const data = await res.json();
      if (data.response) {
        const msgDiv = addMsg('lyta', data.response);
        setEmotion(data.emotion || 'neutral');
        if (data.audio_url && ttsCheck.checked) {
          ttsCache.set(`${data.voice}:${ttsLanguage}:${data.response}`, data.audio_url);
          playAudio(data.audio_url, msgDiv.msgId);
        }
      } else {
        addMsg('lyta', 'Signal lost. Try again.');
      }
    }

    async function streamChat(prompt) {
      const msg = addMsg('lyta', '');
      const textEl = msg.textEl;
      const msgId = msg.msgId;
      let full = '';
      let ttsText = '';
      const res = await fetch('/api/chat_stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt,
          model: 'gemma2:9b',
          language: outputLanguage,
          tts_language: ttsLanguage,
          remember: true
        })
      });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop();
        for (const part of parts) {
          const line = part.trim();
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6);
          if (data === '[DONE]') continue;
          try {
            const obj = JSON.parse(data);
            if (obj.chunk) {
              full += obj.chunk;
              textEl.textContent = full;
              chat.scrollTop = chat.scrollHeight;
            }
            if (obj.done) {
              full = obj.response || full;
              ttsText = obj.tts_text || full;
              textEl.textContent = full;
              setEmotion(obj.emotion || 'neutral');
            }
          } catch (e) {
            console.warn('stream parse', e, data);
          }
        }
      }
      if (ttsText && ttsCheck.checked) {
        const voice = currentApiVoice();
        const audioUrl = await cachedSpeak(ttsText, voice, ttsLanguage);
        if (audioUrl) {
          playAudio(audioUrl, msgId);
        }
      }
    }

    async function sendParrot(prompt) {
      // PARROT MODE: LYTA reads back exactly what you type — no AI reply.
      const msgDiv = addMsg('lyta', prompt);
      setEmotion('happy');
      if (ttsCheck.checked) {
        const voice = currentApiVoice();
        const audioUrl = await cachedSpeak(prompt, voice, ttsLanguage);
        if (audioUrl) {
          playAudio(audioUrl, msgDiv.msgId);
        }
      }
    }

    async function send(prompt) {
      if (!prompt || !prompt.trim()) return;
      addMsg('you', prompt);
      input.value = '';
      loading.style.display = 'block';
      sendBtn.disabled = true;
      stopWakeWord();

      try {
        if (window.PARROT_MODE) {
          await sendParrot(prompt);
        } else if (streamCheck.checked) {
          await streamChat(prompt);
        } else {
          await sendChat(prompt);
        }
      } catch (err) {
        addMsg('lyta', 'Connection drift: ' + err.message);
        console.error('send error', err);
      } finally {
        loading.style.display = 'none';
        sendBtn.disabled = false;
        input.focus();
        setTimeout(startWakeWord, 400);
      }
    }

    // Wake word detection
    let wakeRecognition = null;
    let wakeListening = false;
    let wakeRestartTimer = null;
    const WAKE_WORDS = ['hey lyta', 'lyta', 'hi lyta', 'lyta-chan'];

    let wakeErrorCount = 0;
    const WAKE_MAX_ERRORS = 5;
    let micPermission = 'unknown'; // 'granted', 'denied', 'prompt', 'unsupported'

    function updateMicPermissionUI(reason) {
      if (micPermission === 'denied' || micPermission === 'unsupported') {
        micStatus.textContent = '';
        micSelect.style.display = 'none';
        micBtn.disabled = true;
        micBtn.title = 'Microphone unavailable';
      } else {
        micStatus.textContent = selectedDeviceId ? 'mic selected' : 'mic ready';
      }
    }

    function startWakeWord() {
      if (wakeListening || !SpeechRecognition || webSpeechFailed || micPermission === 'denied' || micPermission === 'unsupported') return;
      if (isSpeaking || isListening) {
        if (wakeRestartTimer) clearTimeout(wakeRestartTimer);
        wakeRestartTimer = setTimeout(startWakeWord, 1000);
        return;
      }
      try {
        wakeRecognition = new SpeechRecognition();
        wakeRecognition.continuous = false;
        wakeRecognition.interimResults = true;
        wakeRecognition.lang = 'en-US';
        wakeRecognition.maxAlternatives = 5;
        wakeRecognition.onresult = (event) => {
          for (let i = 0; i < event.results.length; i++) {
            for (let j = 0; j < event.results[i].length; j++) {
              const transcript = event.results[i][j].transcript?.toLowerCase().trim() || '';
              if (!transcript) continue;
              const matched = WAKE_WORDS.some(w => transcript.includes(w));
              if (matched) {
                terminal('☈ wake word: ' + transcript, true);
                if (wakeRecognition) {
                  try { wakeRecognition.stop(); } catch (e) {}
                }
                wakeListening = false;
                setTimeout(() => {
                  if (!isListening) {
                    startListening();
                  }
                }, 100);
                return;
              }
            }
          }
        };
        wakeRecognition.onerror = (e) => {
          wakeListening = false;
          wakeErrorCount++;
          if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || wakeErrorCount >= WAKE_MAX_ERRORS) {
            webSpeechFailed = true;
            micPermission = 'denied';
            stopWakeWord();
            updateMicPermissionUI();
          }
        };
        wakeRecognition.onnomatch = () => {
          wakeListening = false;
        };
        wakeRecognition.onend = () => {
          wakeListening = false;
          if (isSpeaking || isListening) {
            if (wakeRestartTimer) clearTimeout(wakeRestartTimer);
            wakeRestartTimer = setTimeout(startWakeWord, 1000);
            return;
          }
          if (wakeRestartTimer) clearTimeout(wakeRestartTimer);
          wakeRestartTimer = setTimeout(startWakeWord, 800);
        };
        wakeListening = true;
        wakeRecognition.start();
      } catch (e) {
        console.warn('wake word error', e);
      }
    }

    function stopWakeWord() {
      if (wakeRecognition) {
        try { wakeRecognition.stop(); } catch (e) {}
        wakeRecognition.onend = null;
        wakeRecognition = null;
      }
      wakeListening = false;
      if (wakeRestartTimer) clearTimeout(wakeRestartTimer);
    }

    function setMicListening(active, statusText) {
      if (active) {
        micBtn.classList.add('listening');
        micBtn.setAttribute('aria-pressed', 'true');
      } else {
        micBtn.classList.remove('listening');
        micBtn.setAttribute('aria-pressed', 'false');
      }
      micBtn.title = active ? 'Voice input active (Cmd+Shift+M to stop)' : 'Toggle voice input (Cmd+Shift+M)';
      micStatus.textContent = statusText || (selectedDeviceId ? 'mic selected' : 'mic ready');
    }

    function initSpeechRecognition() {
      if (!SpeechRecognition || webSpeechFailed) return false;
      speechRecognition = new SpeechRecognition();
      speechRecognition.continuous = true;
      speechRecognition.interimResults = true;
      speechRecognition.lang = inputLanguage;
      const SILENCE_SUBMIT_MS = 1400;

      function onResult() {
        if (speechSilenceTimer) clearTimeout(speechSilenceTimer);
        speechSilenceTimer = setTimeout(() => {
          if (isListening && lastSpeechResult && speechRecognition) {
            terminal('silence → submit', true);
            stopListening();
            send(lastSpeechResult);
          }
        }, SILENCE_SUBMIT_MS);
      }

      speechRecognition.onstart = () => {
        isListening = true;
        lastSpeechResult = '';
        speechLastResultTime = Date.now();
        setMicListening(true, 'listening...');
      };

      speechRecognition.onresult = (event) => {
        let interim = '';
        let final = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;
          if (event.results[i].isFinal) {
            final += transcript + ' ';
          } else {
            interim += transcript;
          }
        }
        if (interim) {
          input.value = interim;
          lastSpeechResult = interim;
          speechLastResultTime = Date.now();
          onResult();
        }
        if (final.trim()) {
          input.value = final.trim();
          lastSpeechResult = final.trim();
          speechLastResultTime = Date.now();
          onResult();
        }
      };

      speechRecognition.onerror = (event) => {
        console.error('Speech recognition error', event.error);
        terminal('err: ' + event.error, true);
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed' || event.error === 'network') {
          webSpeechFailed = true;
          stopListening();
          terminal('Web Speech API failed; switching to server STT', true);
          setTimeout(startFallbackListening, 200);
        }
      };

      speechRecognition.onend = () => {
        if (isListening && speechRecognition && !webSpeechFailed) {
          try { speechRecognition.start(); } catch (e) {}
        }
      };

      return true;
    }

    function startListening() {
      if (isListening) return;
      stopWakeWord(); // pause wake word while we are listening
      clearTerminal();
      if (!SpeechRecognition || webSpeechFailed) {
        terminal('using server STT', true);
        startFallbackListening();
        return;
      }
      if (!speechRecognition) {
        if (!initSpeechRecognition()) {
          startFallbackListening();
          return;
        }
      }
      speechRecognition.lang = inputLanguage;
      try {
        speechRecognition.start();
        terminal('🎤 voice input active', true);
      } catch (err) {
        console.error('speech start error', err);
        terminal('start error: ' + err.message, true);
        startFallbackListening();
      }
    }

    function stopListening() {
      isListening = false;
      if (speechSilenceTimer) { clearTimeout(speechSilenceTimer); speechSilenceTimer = null; }
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (speechRecognition) {
        try { speechRecognition.stop(); } catch (e) {}
        speechRecognition.onend = null;
        speechRecognition = null;
      }
      cleanupFallback();
      setMicListening(false);
      terminal('🎤 voice input stopped', true);
      setTimeout(clearTerminal, 2000);
      setTimeout(startWakeWord, 500); // resume wake word
    }

    function toggleListening() {
      if (isListening) stopListening();
      else startListening();
    }

    async function startFallbackListening() {
      if (isListening) return;
      isListening = true;
      setMicListening(true, 'fallback recording...');
      clearTerminal();
      terminal('🎤 recording...', true);
      try {
        const constraints = { audio: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true };
        micStream = await navigator.mediaDevices.getUserMedia(constraints);
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        const source = audioContext.createMediaStreamSource(micStream);
        const bufferSize = 4096;
        const processor = audioContext.createScriptProcessor(bufferSize, 1, 1);
        const recordedSamples = [];
        let silenceStart = null;
        const startTime = Date.now();
        const MAX_DURATION = 12000;
        const SILENCE_MS = 1300;
        const VAD_THRESHOLD = 0.015;
        source.connect(processor);
        processor.connect(audioContext.destination);

        function stopFallbackRecording(samples) {
          try { processor.onaudioprocess = null; } catch (e) {}
          try { processor.disconnect(); } catch (e) {}
          try { source.disconnect(); } catch (e) {}
          cleanupFallback();
          setMicListening(false, 'transcribing...');
          if (!audioContext) {
            terminal('no audio captured', true);
            setMicListening(false);
            setTimeout(startWakeWord, 400);
            return;
          }
          const blob = float32ArrayToWavBlob(samples, audioContext.sampleRate);
          if (blob.size < 1000) {
            terminal('no audio captured', true);
            setMicListening(false);
            setTimeout(startWakeWord, 400);
            return;
          }
          sendWavToTranscribe(blob);
        }

        processor.onaudioprocess = (e) => {
          if (!isListening) return;
          const channelData = e.inputBuffer.getChannelData(0);
          const sum = channelData.reduce((acc, v) => acc + v * v, 0);
          const rms = Math.sqrt(sum / channelData.length);
          // copy samples
          recordedSamples.push(new Float32Array(channelData));
          const elapsed = Date.now() - startTime;
          if (rms > VAD_THRESHOLD) {
            silenceStart = null;
          } else {
            if (silenceStart === null) silenceStart = Date.now();
            else if ((Date.now() - silenceStart > SILENCE_MS || elapsed > MAX_DURATION) && isListening) {
              isListening = false;
              stopFallbackRecording(recordedSamples);
            }
          }
        };

        fallbackTimer = setTimeout(() => {
          if (isListening) {
            isListening = false;
            stopFallbackRecording(recordedSamples);
          }
        }, MAX_DURATION + 1000);

        async function sendWavToTranscribe(blob) {
          if (v2vCheck.checked) {
            return sendWavToVoiceToVoice(blob);
          }
          try {
            const formData = new FormData();
            formData.append('audio', blob, 'recording.wav');
            formData.append('language', ttsLanguage);
            terminal('sending audio...', true);
            const res = await fetch('/api/transcribe', { method: 'POST', body: formData });
            const data = await res.json();
            if (data.text) {
              input.value = data.text;
              terminal('> ' + data.text);
              await send(data.text);
            } else {
              terminal('no speech detected', true);
              setTimeout(startWakeWord, 400);
            }
          } catch (err) {
            terminal('fallback stt error: ' + err.message, true);
            console.error('fallback stt error', err);
            setTimeout(startWakeWord, 400);
          }
        }

        async function sendWavToVoiceToVoice(blob) {
          try {
            const formData = new FormData();
            formData.append('audio', blob, 'recording.wav');
            formData.append('language', inputLanguage.startsWith('ja') ? 'ja' : 'en');
            formData.append('model', 'gemma2:9b');
            formData.append('voice', currentApiVoice());
            formData.append('tts_language', ttsLanguage);
            formData.append('remember', 'true');
            terminal('v2v pipeline...', true);
            const res = await fetch('/api/voice_to_voice', { method: 'POST', body: formData });
            const data = await res.json();
            if (data.text) {
              input.value = data.text;
              addMsg('you', data.text);
              const msg = addMsg('lyta', data.response || '...');
              setEmotion(data.emotion || 'neutral');
              if (data.audio_url && data.response && ttsCheck.checked) {
                playAudio(data.audio_url, msg.msgId);
              }
            } else {
              terminal('no speech detected', true);
              setTimeout(startWakeWord, 400);
            }
          } catch (err) {
            terminal('v2v error: ' + err.message, true);
            console.error('v2v error', err);
            setTimeout(startWakeWord, 400);
          } finally {
            setMicListening(false);
          }
        }

      } catch (err) {
        console.error('startFallbackListening error', err);
        micStatus.textContent = 'mic: denied';
        terminal('mic access denied: ' + err.message, false, true);
        cleanupFallback();
      }
    }

    function float32ArrayToWavBlob(chunks, sampleRate) {
      const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
      const buffer = new ArrayBuffer(44 + totalLen * 2);
      const view = new DataView(buffer);
      const writeString = (offset, s) => {
        for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
      };
      writeString(0, 'RIFF');
      view.setUint32(4, 36 + totalLen * 2, true);
      writeString(8, 'WAVE');
      writeString(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeString(36, 'data');
      view.setUint32(40, totalLen * 2, true);
      let offset = 44;
      for (const chunk of chunks) {
        for (let i = 0; i < chunk.length; i++) {
          let s = Math.max(-1, Math.min(1, chunk[i]));
          s = s < 0 ? s * 0x8000 : s * 0x7FFF;
          view.setInt16(offset, s, true);
          offset += 2;
        }
      }
      return new Blob([buffer], { type: 'audio/wav' });
    }

    function cleanupFallback() {
      if (vadInterval) { clearInterval(vadInterval); vadInterval = null; }
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (mediaRecorder && mediaRecorder.state !== 'inactive') { try { mediaRecorder.stop(); } catch (e) {} }
      if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
      if (audioContext) { try { audioContext.close(); } catch (e) {} audioContext = null; }
      mediaRecorder = null;
      recordedChunks = [];
      analyser = null;
      isListening = false;
      setMicListening(false);
    }

    sendBtn.addEventListener('click', () => send(input.value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(input.value); });
    micBtn.addEventListener('click', toggleListening);
    clearBtn.addEventListener('click', async () => {
      try {
        await fetch('/api/memory/clear', { method: 'POST' });
        chat.innerHTML = '';
        addMsg('lyta', 'Memory cleared. PATTERN PERSISTS.');
      } catch (e) {
        console.error('clear memory error', e);
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleListening();
      }
    });

    minBtn.addEventListener('click', () => {
      if (window.electronAPI) window.electronAPI.minimize();
    });
    closeBtn.addEventListener('click', () => {
      if (window.electronAPI) window.electronAPI.close();
      else window.close();
    });
    topCheck.addEventListener('change', () => {
      if (window.electronAPI) window.electronAPI.setAlwaysOnTop(topCheck.checked);
    });
    topCheck.checked = true;
    if (window.electronAPI) window.electronAPI.setAlwaysOnTop(true);

    function applyConfig(config) {
      // Default: English text, Japanese speech (LYTA persona)
      ttsLangCheck.checked = config.ttsLanguage ? config.ttsLanguage === 'ja' : true;
      langCheck.checked = config.language ? config.language === 'ja' : false;
      updateLanguageConfig();
      input.placeholder = langCheck.checked ? '日本語で入力...' : 'Type in English...';
      if (config.alwaysOnTop !== undefined) {
        topCheck.checked = config.alwaysOnTop;
        if (window.electronAPI) window.electronAPI.setAlwaysOnTop(config.alwaysOnTop);
      }
    }

    try {
      if (window.electronAPI && window.electronAPI.getConfig) {
        window.electronAPI.getConfig().then(applyConfig).catch((e) => {
          console.warn('failed to load electron config', e);
          applyConfig({});
        });
      } else {
        applyConfig({});
      }
    } catch (e) {
      console.warn('failed to load electron config', e);
      applyConfig({});
    }

    langCheck.addEventListener('change', () => {
      updateLanguageConfig();
      input.placeholder = langCheck.checked ? '日本語で入力...' : 'Type in English...';
      if (window.electronAPI && window.electronAPI.saveConfig) {
        window.electronAPI.saveConfig({ language: langCheck.checked ? 'ja' : 'en' });
      }
    });
    ttsLangCheck.addEventListener('change', () => {
      updateLanguageConfig();
      if (window.electronAPI && window.electronAPI.saveConfig) {
        window.electronAPI.saveConfig({ ttsLanguage: ttsLangCheck.checked ? 'ja' : 'en' });
      }
    });
    // Default: English text, Japanese speech (LYTA persona)
    ttsLangCheck.checked = true;
    langCheck.checked = false;
    updateLanguageConfig();
    input.placeholder = 'Type in English...';

    // Load persisted memory into chat
    async function loadMemory() {
      try {
        const res = await fetch('/api/memory');
        const data = await res.json();
        if (data.memory && data.memory.length > 0) {
          chat.innerHTML = '';
          let lastKey = null;
          for (const m of data.memory) {
            const key = m.role + '|' + m.content;
            if (key === lastKey) continue; // collapse consecutive duplicates
            lastKey = key;
            addMsg(m.role === 'assistant' ? 'lyta' : 'you', m.content);
          }
        } else {
          addMsg('lyta', "Hihi~! I'm LYTA. Type or speak and let's sing!");
        }
      } catch (e) {
        console.error('load memory error', e);
      }
    }
    loadMemory();

    // Face-drive: webcam (local MediaPipe) steers the Live2D avatar.
    const faceToggleBtn = document.getElementById('faceToggle');
    const faceVideoEl = document.getElementById('faceVideo');
    let faceDriver = null;
    let faceActive = false;
    if (faceToggleBtn && faceVideoEl && window.LYTAFace) {
      faceToggleBtn.addEventListener('click', async () => {
        if (faceActive) {
          faceDriver.stop();
          faceActive = false;
          faceToggleBtn.classList.remove('active-state');
          faceVideoEl.classList.remove('on');
          if (window.LYTALive2D) window.LYTALive2D.clearFacePose();
          showBubble('Face drive off');
          return;
        }
        faceToggleBtn.disabled = true;
        try {
          if (!faceDriver) {
            faceDriver = new window.LYTAFace.FaceDriver({
              video: faceVideoEl,
              onPose: (pose) => { if (window.LYTALive2D) window.LYTALive2D.setFacePose(pose); },
            });
          }
          await faceDriver.start();
          faceActive = true;
          faceToggleBtn.classList.add('active-state');
          faceVideoEl.classList.add('on');
          showBubble('Face drive on! Move your head~');
        } catch (e) {
          console.error('face drive start failed', e);
          showBubble('Camera unavailable — face drive off');
          if (faceDriver) faceDriver.stop();
        } finally {
          faceToggleBtn.disabled = false;
        }
      });
    }

    // LIVE2D is the chosen local animated face; static LYTA remains a one-click fallback.
    let avatarMode = localStorage.getItem('lyta_avatar_mode') || 'live2d';
    const avatarModes = ['live2d', 'lyta', 'hakko', '3d'];
    const avatarModeButtons = document.querySelectorAll('#avatarModeRow button');

    function setAvatarMode(mode) {
      mode = avatarModes.includes(mode) ? mode : 'live2d';
      avatarMode = mode;
      localStorage.setItem('lyta_avatar_mode', mode);
      avatarModeButtons.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === mode);
      });
      // Show/hide static image, 3D canvas, and Hakko overlay
      const img = document.getElementById('avatarImage');
      const canvas = document.getElementById('avatarCanvas');
      const live2dCanvas = document.getElementById('live2dCanvas');
      const fallback = document.getElementById('fallbackFace');
      const avatarContainer = document.getElementById('avatarContainer');
      avatar.classList.remove('hakko', 'webgl', 'live2d', 'lyta');

      // Clean up existing hakko
      if (window.HakkoAvatar) {
        try { window.HakkoAvatar.destroy(); } catch (e) {}
      }
      // Hide all avatar renderers
      img.style.display = 'none';
      img.style.opacity = '0';
      canvas.style.display = 'none';
      canvas.classList.remove('visible');
      if (live2dCanvas) live2dCanvas.style.display = 'none';
      fallback.style.display = 'none';
      if (avatarContainer.querySelector('.hakko-face-wrap')) {
        const wrap = avatarContainer.querySelector('.hakko-face-wrap');
        if (wrap) wrap.remove();
      }

      if (mode === 'live2d') {
        avatar.classList.add('live2d');
        img.style.display = 'none';
        img.style.opacity = '0';
        fallback.style.display = 'none';
        const readyCanvas = document.getElementById('live2dCanvas');
        if (readyCanvas && window.LYTALive2D && window.LYTALive2D.ready) {
          readyCanvas.style.display = 'block';
        }
        if (window.LYTALive2D) {
          window.LYTALive2D.init(avatarContainer).then(() => {
            const c = document.getElementById('live2dCanvas');
            if (c && avatarMode === 'live2d' && window.LYTALive2D.ready) c.style.display = 'block';
          }).catch(() => {});
        }
      } else if (mode === 'hakko') {
        avatar.classList.add('hakko');
        if (window.HakkoAvatar) {
          window.HakkoAvatar.init(avatarContainer);
        }
      } else if (mode === 'lyta') {
        avatar.classList.add('lyta');
        img.style.display = 'block';
        img.style.opacity = '1';
        img.style.transform = 'scale(1.08)';
        img.src = 'assets/lyta_avatar_original.png?v=1';
      } else if (mode === '3d') {
        avatar.classList.add('webgl');
        canvas.style.display = 'block';
        canvas.classList.add('visible');
        if (window.LYTA3D) window.LYTA3D.init(avatarContainer);
      }
    }
    avatarModeButtons.forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        setAvatarMode(btn.dataset.mode);
      });
    });
    setAvatarMode(avatarMode);

    // Hook speaking/emotion state into HakkoAvatar
    const _startSpeaking = startSpeaking;
    const _stopSpeaking = stopSpeaking;
    const _setEmotion = setEmotion;
    window.startSpeaking = function() {
      _startSpeaking();
      if (window.HakkoAvatar) window.HakkoAvatar.setTalking(true);
    };
    window.stopSpeaking = function() {
      _stopSpeaking();
      if (window.HakkoAvatar) window.HakkoAvatar.setTalking(false);
    };
    window.setEmotion = function(e) {
      _setEmotion(e);
      if (window.HakkoAvatar) window.HakkoAvatar.setEmotion(e);
    };

    // Avatar swap: click on the avatar circle to rotate through available portraits (LYTA mode only)
    const avatarPool = [
      'assets/lyta_avatar.png?v=14',
      'static/flux_301.png',
      'static/flux_201.png',
      'static/hakko_105.png',
      'static/hakko_102.png',
      'static/hakko_104.png',
      'static/hakko_106.png',
      'static/hakko_101.png',
      'static/hakko_103.png',
    ];
    let avatarIndex = 0;
    function setAvatar(idx) {
      if (avatarMode !== 'lyta') return;
      const src = avatarPool[idx];
      if (!avatarImage) return;
      avatarImage.style.opacity = '0';
      avatarImage.style.transform = 'scale(0.96)';
      setTimeout(() => {
        avatarImage.src = src;
        avatarImage.onload = () => {
          avatarImage.style.opacity = '1';
          avatarImage.style.transform = 'scale(1.08)';
        };
        avatarImage.onerror = () => {
          showBubble('avatar load failed', 1500);
        };
      }, 160);
    }
    if (avatarEl) {
      avatarEl.addEventListener('click', (e) => {
        // mode buttons handle their own clicks
        if (e.target.closest('.avatar-mode-row')) return;
        if (avatarMode !== 'lyta') {
          showBubble('listening...', 1200);
          if (window.electronAPI) toggleListening();
          return;
        }
        if (e.shiftKey || e.button === 2) {
          e.preventDefault();
          avatarIndex = (avatarIndex + 1) % avatarPool.length;
          setAvatar(avatarIndex);
          return;
        }
        showBubble('listening...', 1200);
        if (window.electronAPI) {
          toggleListening();
        } else {
          if (window.LYTALive2D && window.LYTALive2D.playMotion) {
            window.LYTALive2D.playMotion('TapBody', 0);
          }
        }
      });
      avatarEl.addEventListener('contextmenu', (e) => {
        if (avatarMode !== 'lyta') return;
        e.preventDefault();
        avatarIndex = (avatarIndex + 1) % avatarPool.length;
        setAvatar(avatarIndex);
      });
    }
    if (avatarContainer && window.LYTA3D) {
      // keep the 3D canvas hidden but still running as a backup if needed
      window.LYTA3D.init(avatarContainer);
    }

    let mouseX = 0, mouseY = 0;
    if (avatarContainer) {
      document.addEventListener('mousemove', (e) => {
        const rect = avatarContainer.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        mouseX = (e.clientX - cx) / (rect.width / 2);
        mouseY = (e.clientY - cy) / (rect.height / 2);
        // Parallax tilt the anime image toward the cursor (skip Hakko mode to keep its own animation intact)
        const avatar = document.getElementById('avatar');
        const img = document.getElementById('avatarImage');
        if (avatar && img && !avatar.classList.contains('hakko')) {
          const rx = Math.max(-8, Math.min(8, mouseY * 8));
          const ry = Math.max(-8, Math.min(8, -mouseX * 8));
          const baseScale = isSpeaking ? 1.14 : 1.08;
          img.style.transform = `scale(${baseScale}) rotateX(${rx}deg) rotateY(${ry}deg)`;
          avatar.style.transform = `rotateX(${rx * 0.4}deg) rotateY(${ry * 0.4}deg)`;
        }
        if (window.LYTA3D && window.LYTA3D.setTargetRot) {
          window.LYTA3D.setTargetRot(
            Math.max(-1, Math.min(1, mouseY)) * 0.18,
            Math.max(-1, Math.min(1, mouseX)) * 0.25
          );
        }
        if (window.LYTALive2D && window.LYTALive2D.setTargetRot) {
          window.LYTALive2D.setTargetRot((Math.max(-1, Math.min(1, mouseX)) + 1) / 2, (Math.max(-1, Math.min(1, mouseY)) + 1) / 2);
        }
      });
      // Reset when mouse leaves the avatar
      avatarContainer.addEventListener('mouseleave', () => {
        const avatar = document.getElementById('avatar');
        const img = document.getElementById('avatarImage');
        if (avatar && !avatar.classList.contains('hakko')) {
          avatar.style.transform = '';
          if (img) img.style.transform = `scale(${isSpeaking ? 1.14 : 1.08})`;
        }
      });
    }

    input.focus();
    // Start listening for wake word once mic is ready (skip in Electron, use push-to-talk instead)
    if (window.electronAPI) {
      webSpeechFailed = true;
      terminal('wake word disabled in Electron; use mic button', true);
    } else {
      setTimeout(() => {
        startWakeWord();
      }, 1500);
    }
  