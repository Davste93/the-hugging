const BASE_MASTER_GAIN = 0.58;
const WARMTH_MASTER_BOOST = 0.14;
const BASE_RUMBLE_FREQ = 220;
const WARMTH_RUMBLE_FREQ_BOOST = 85;
const BASE_RUMBLE_GAIN = 0.48;
const WARMTH_RUMBLE_GAIN_BOOST = 0.14;
const BASE_MID_FLAME_GAIN = 0.36;
const WARMTH_MID_FLAME_BOOST = 0.08;

// 1-sample silent 44.1kHz 16-bit mono PCM WAV to unlock iOS playback channel.
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQIAAAAAAA==';

// Dreamy Pode-style D-major pentatonic frequencies: D5, E5, F#5, A5, B5, D6.
const BLOOM_CHIME_NOTES = [587.33, 659.25, 739.99, 880.0, 987.77, 1174.66];

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function createSeamlessNoiseBuffer(ctx, durationSeconds, type) {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(Math.floor(sampleRate * durationSeconds), 1);
  const fadeSamples = Math.min(
    Math.floor(sampleRate * 0.25),
    Math.floor(length / 4)
  );
  const totalLength = length + fadeSamples;
  const raw = new Float32Array(totalLength);

  if (type === 'brown') {
    let lastOut = 0;
    for (let i = 0; i < totalLength; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      raw[i] = lastOut * 3.2;
    }
  } else {
    // Paul Kellet's gentle pink noise filter approximation
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < totalLength; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
  }

  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  let mean = 0;
  for (let i = 0; i < length; i++) {
    if (i < fadeSamples) {
      const t = i / fadeSamples;
      data[i] = raw[i] * t + raw[length + i] * (1 - t);
    } else {
      data[i] = raw[i];
    }
    mean += data[i];
  }

  // Remove any slow DC offset so the seamless loop remains quiet and smooth.
  mean /= length;
  for (let i = 0; i < length; i++) {
    data[i] = clamp(data[i] - mean, -1, 1);
  }

  return buffer;
}

function createCrackleGrainBuffer(ctx) {
  const sampleRate = ctx.sampleRate;
  const duration = 0.045;
  const length = Math.max(Math.floor(sampleRate * duration), 1);
  const attackSamples = Math.max(Math.floor(sampleRate * 0.002), 1);

  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    const attack = i < attackSamples ? i / attackSamples : 1;
    const decay = Math.exp(-i / (sampleRate * 0.0085));
    data[i] = white * attack * decay;
  }

  return buffer;
}

export function createHearthAudio() {
  let ctx = null;
  let masterGain = null;
  let rumbleSource = null;
  let rumbleFilter = null;
  let rumbleGain = null;
  let midFlameSource = null;
  let midFlameFilter = null;
  let midFlameGain = null;
  let airSource = null;
  let airFilter = null;
  let airGain = null;
  let crackleBuffer = null;
  let crackleTimer = null;
  let emberTimer = null;
  let unlockAudio = null;

  let started = false;
  let disposed = false;
  let muted = false;
  let warmth = 0;
  let chimeIndex = 0;
  let wasInterrupted = false;
  let initialFadeDoneAt = 0;
  let visibilityListenerAttached = false;

  function getTargetMasterGain() {
    if (muted) return 0;
    return BASE_MASTER_GAIN + warmth * WARMTH_MASTER_BOOST;
  }

  function unlockIOSMediaChannel() {
    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      try {
        navigator.audioSession.type = 'playback';
      } catch {}
    }

    if (typeof Audio === 'undefined' || unlockAudio) return;

    try {
      unlockAudio = new Audio(SILENT_WAV_DATA_URI);
      unlockAudio.playsInline = true;
      unlockAudio.setAttribute('playsinline', '');
      unlockAudio.preload = 'auto';
      unlockAudio.play()?.catch?.(() => {});
    } catch {}
  }

  function ensureMasterGainTarget(rampSeconds = 0.35) {
    if (!ctx || !masterGain || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(masterGain.gain.value, now);
    masterGain.gain.linearRampToValueAtTime(
      getTargetMasterGain(),
      now + rampSeconds
    );
  }

  function handleContextStateChange() {
    if (disposed || !ctx) return;

    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      wasInterrupted = true;
      return;
    }

    if (ctx.state === 'running' && !muted && masterGain) {
      if (wasInterrupted || ctx.currentTime >= initialFadeDoneAt) {
        wasInterrupted = false;
        ensureMasterGainTarget(0.35);
      }
    }
  }

  function handleVisibilityChange() {
    if (disposed || typeof document === 'undefined') return;
    if (document.visibilityState === 'visible') {
      resumeIfNeeded();
    }
  }

  function triggerSoftCrackle() {
    if (
      disposed ||
      !started ||
      !ctx ||
      !masterGain ||
      !crackleBuffer ||
      muted ||
      ctx.state !== 'running'
    ) {
      return;
    }

    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = crackleBuffer;
    source.playbackRate.value = 0.85 + Math.random() * 0.45;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1500 + Math.random() * 2100;
    filter.Q.value = 1.8 + Math.random() * 1.4;

    const burstGain = ctx.createGain();
    const peak = (0.18 + Math.random() * 0.2) * (1 + warmth * 0.25);
    burstGain.gain.setValueAtTime(peak, now);

    source.connect(filter);
    filter.connect(burstGain);
    burstGain.connect(masterGain);

    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      burstGain.disconnect();
    };

    source.start(now);
  }

  function scheduleNextCrackle() {
    if (disposed || !started) return;

    const minDelay = 160 - warmth * 40;
    const spread = 460 - warmth * 120;
    const delayMs = minDelay + Math.random() * spread;

    crackleTimer = setTimeout(() => {
      crackleTimer = null;
      if (disposed || !started) return;

      triggerSoftCrackle();

      // Occasional soft secondary ember pop right after the first.
      if (Math.random() < 0.34) {
        emberTimer = setTimeout(() => {
          emberTimer = null;
          triggerSoftCrackle();
        }, 45 + Math.random() * 90);
      }

      scheduleNextCrackle();
    }, delayMs);
  }

  function applyWarmth(rampSeconds = 0.25) {
    if (!ctx || !started) return;
    const now = ctx.currentTime;

    if (rumbleFilter) {
      const targetFreq = BASE_RUMBLE_FREQ + warmth * WARMTH_RUMBLE_FREQ_BOOST;
      rumbleFilter.frequency.setTargetAtTime(targetFreq, now, rampSeconds);
    }
    if (rumbleGain) {
      const targetRumbleGain = BASE_RUMBLE_GAIN + warmth * WARMTH_RUMBLE_GAIN_BOOST;
      rumbleGain.gain.setTargetAtTime(targetRumbleGain, now, rampSeconds);
    }
    if (midFlameGain) {
      const targetMidGain = BASE_MID_FLAME_GAIN + warmth * WARMTH_MID_FLAME_BOOST;
      midFlameGain.gain.setTargetAtTime(targetMidGain, now, rampSeconds);
    }
    if (masterGain && !muted) {
      masterGain.gain.setTargetAtTime(getTargetMasterGain(), now, rampSeconds);
    }
  }

  function start() {
    if (disposed) return;

    // Must happen synchronously inside user tap gesture for iOS silent-switch bypass.
    unlockIOSMediaChannel();

    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext || window.webkitAudioContext
        : typeof globalThis !== 'undefined'
          ? globalThis.AudioContext || globalThis.webkitAudioContext
          : null;

    if (!AudioCtx) return;

    if (started && ctx) {
      resumeIfNeeded();
      return;
    }

    try {
      // Construct and resume synchronously within the user tap gesture.
      ctx = new AudioCtx();
      ctx.onstatechange = handleContextStateChange;

      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        ctx.resume()?.catch?.(() => {});
      }

      const now = ctx.currentTime;
      initialFadeDoneAt = now + 1.8;

      masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(0, now);
      masterGain.connect(ctx.destination);

      // Layer 1: Warm hearth rumble (seamless brown noise + 220 Hz low-pass)
      const rumbleBuffer = createSeamlessNoiseBuffer(ctx, 3.0, 'brown');
      rumbleSource = ctx.createBufferSource();
      rumbleSource.buffer = rumbleBuffer;
      rumbleSource.loop = true;

      rumbleFilter = ctx.createBiquadFilter();
      rumbleFilter.type = 'lowpass';
      rumbleFilter.frequency.setValueAtTime(
        BASE_RUMBLE_FREQ + warmth * WARMTH_RUMBLE_FREQ_BOOST,
        now
      );
      rumbleFilter.Q.setValueAtTime(0.7, now);

      rumbleGain = ctx.createGain();
      rumbleGain.gain.setValueAtTime(
        BASE_RUMBLE_GAIN + warmth * WARMTH_RUMBLE_GAIN_BOOST,
        now
      );

      rumbleSource.connect(rumbleFilter);
      rumbleFilter.connect(rumbleGain);
      rumbleGain.connect(masterGain);
      rumbleSource.start(now);

      // Layer 2: Mid-flame hearth warmth (3s pink noise through 400 Hz filter for phone speakers)
      const pinkBuffer = createSeamlessNoiseBuffer(ctx, 3.0, 'pink');
      midFlameSource = ctx.createBufferSource();
      midFlameSource.buffer = pinkBuffer;
      midFlameSource.loop = true;

      midFlameFilter = ctx.createBiquadFilter();
      midFlameFilter.type = 'bandpass';
      midFlameFilter.frequency.setValueAtTime(400, now);
      midFlameFilter.Q.setValueAtTime(0.7, now);

      midFlameGain = ctx.createGain();
      midFlameGain.gain.setValueAtTime(
        BASE_MID_FLAME_GAIN + warmth * WARMTH_MID_FLAME_BOOST,
        now
      );

      midFlameSource.connect(midFlameFilter);
      midFlameFilter.connect(midFlameGain);
      midFlameGain.connect(masterGain);
      midFlameSource.start(now);

      // Layer 3: Soft wood crackle grain buffer + randomized timer
      crackleBuffer = createCrackleGrainBuffer(ctx);

      // Layer 4: Barely-audible distant winter air hush (soft band-pass pink noise)
      airSource = ctx.createBufferSource();
      airSource.buffer = pinkBuffer;
      airSource.loop = true;

      airFilter = ctx.createBiquadFilter();
      airFilter.type = 'bandpass';
      airFilter.frequency.setValueAtTime(420, now);
      airFilter.Q.setValueAtTime(1.4, now);

      airGain = ctx.createGain();
      airGain.gain.setValueAtTime(0.045, now);

      airSource.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(masterGain);
      airSource.start(now);

      if (typeof document !== 'undefined' && !visibilityListenerAttached) {
        document.addEventListener('visibilitychange', handleVisibilityChange);
        visibilityListenerAttached = true;
      }

      started = true;

      if (!muted) {
        masterGain.gain.setValueAtTime(0, now);
        masterGain.gain.linearRampToValueAtTime(getTargetMasterGain(), now + 1.8);
      }

      scheduleNextCrackle();
    } catch {
      started = false;
    }
  }

  function resumeIfNeeded() {
    if (disposed) return;

    if (!started) {
      start();
      return;
    }

    if (ctx && (ctx.state === 'suspended' || ctx.state === 'interrupted')) {
      ctx
        .resume()
        .then(() => {
          if (!disposed && !muted && masterGain && ctx && ctx.state === 'running') {
            ensureMasterGainTarget(0.35);
          }
        })
        .catch(() => {});
    } else if (ctx && ctx.state === 'running' && !muted && masterGain) {
      if (ctx.currentTime >= initialFadeDoneAt) {
        ensureMasterGainTarget(0.35);
      }
    }
  }

  function playBloomChime() {
    if (
      disposed ||
      !started ||
      !ctx ||
      !masterGain ||
      muted ||
      ctx.state !== 'running'
    ) {
      return;
    }

    const now = ctx.currentTime;
    const step = Math.random() < 0.25 ? 2 : 1;
    chimeIndex = (chimeIndex + step) % BLOOM_CHIME_NOTES.length;
    const baseFreq = BLOOM_CHIME_NOTES[chimeIndex];
    const freq = baseFreq * (1 + (Math.random() - 0.5) * 0.004);

    const fundamental = ctx.createOscillator();
    fundamental.type = 'sine';
    fundamental.frequency.setValueAtTime(freq, now);

    const harmonic = ctx.createOscillator();
    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(freq * 2, now);

    const fundamentalGain = ctx.createGain();
    fundamentalGain.gain.setValueAtTime(0.11, now);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.11 * 0.22, now);

    const envGain = ctx.createGain();
    envGain.gain.setValueAtTime(0.0001, now);
    envGain.gain.linearRampToValueAtTime(1.0, now + 0.03);
    envGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.98);

    fundamental.connect(fundamentalGain);
    harmonic.connect(harmonicGain);
    fundamentalGain.connect(envGain);
    harmonicGain.connect(envGain);
    envGain.connect(masterGain);

    fundamental.onended = () => {
      fundamental.disconnect();
      harmonic.disconnect();
      fundamentalGain.disconnect();
      harmonicGain.disconnect();
      envGain.disconnect();
    };

    fundamental.start(now);
    harmonic.start(now);
    fundamental.stop(now + 1.0);
    harmonic.stop(now + 1.0);
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);

    if (!ctx || !masterGain || !started || disposed) return;

    const now = ctx.currentTime;
    const current = masterGain.gain.value;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setValueAtTime(current, now);
    masterGain.gain.linearRampToValueAtTime(getTargetMasterGain(), now + 0.25);
  }

  function isMuted() {
    return muted;
  }

  function setWarmth(warmthBoost) {
    warmth = Number.isFinite(warmthBoost) ? clamp(warmthBoost, 0, 1) : 0;
    if (started && !disposed) {
      applyWarmth(0.2);
    }
  }

  function dispose() {
    disposed = true;
    started = false;

    if (crackleTimer !== null) {
      clearTimeout(crackleTimer);
      crackleTimer = null;
    }
    if (emberTimer !== null) {
      clearTimeout(emberTimer);
      emberTimer = null;
    }

    if (typeof document !== 'undefined' && visibilityListenerAttached) {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      visibilityListenerAttached = false;
    }

    if (ctx) {
      ctx.onstatechange = null;
    }

    try {
      rumbleSource?.stop();
    } catch {}
    try {
      midFlameSource?.stop();
    } catch {}
    try {
      airSource?.stop();
    } catch {}

    rumbleSource?.disconnect();
    rumbleFilter?.disconnect();
    rumbleGain?.disconnect();
    midFlameSource?.disconnect();
    midFlameFilter?.disconnect();
    midFlameGain?.disconnect();
    airSource?.disconnect();
    airFilter?.disconnect();
    airGain?.disconnect();
    masterGain?.disconnect();

    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }

    rumbleSource = null;
    rumbleFilter = null;
    rumbleGain = null;
    midFlameSource = null;
    midFlameFilter = null;
    midFlameGain = null;
    airSource = null;
    airFilter = null;
    airGain = null;
    crackleBuffer = null;
    masterGain = null;
    unlockAudio = null;
    ctx = null;
  }

  return {
    start,
    resumeIfNeeded,
    playBloomChime,
    setMuted,
    isMuted,
    setWarmth,
    dispose,
  };
}
