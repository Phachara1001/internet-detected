let audioCtx = null;
let listenersAttached = false;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx) {
    try {
      audioCtx = new AudioContextClass();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

export function unlockAudio() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

export function setupAudioUnlock() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  const onInteract = () => {
    unlockAudio();
  };
  window.addEventListener('pointerdown', onInteract, { once: true, passive: true });
  window.addEventListener('keydown', onInteract, { once: true, passive: true });
}

function playTone(ctx, freq, startOffset, duration, gainPeak = 0.14, type = 'square') {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + startOffset);
  gain.gain.linearRampToValueAtTime(gainPeak, ctx.currentTime + startOffset + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + startOffset + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration + 0.02);
}

export function playCriticalAlarm() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    // Distinct dual-tone siren pulse (3 short bursts)
    playTone(ctx, 880, 0.0, 0.16, 0.12, 'sawtooth');
    playTone(ctx, 660, 0.18, 0.16, 0.12, 'sawtooth');
    playTone(ctx, 880, 0.36, 0.18, 0.13, 'sawtooth');
  } catch {
    // Ignore autoplay errors silently
  }
}

export function playWarningBeep() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    playTone(ctx, 520, 0.0, 0.12, 0.08, 'sine');
  } catch {
    // Ignore autoplay errors silently
  }
}
