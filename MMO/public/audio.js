// Pure Web Audio retro 1950s SFX synthesizer (zero external audio files!)
window.RetroAudio = (() => {
  let ctx = null;
  let muted = false;

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    // iOS also reports "interrupted", after a call or a locked screen.
    if (ctx && ctx.state !== "running") ctx.resume().catch(() => {});
    return ctx;
  }

  function tone(freq, dur, type = "triangle", gainVal = 0.08, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gainVal, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    osc.connect(g);
    g.connect(c.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // Filtered noise: crumpling metal and breaking glass.
  function noise(dur, type, freq, gainVal, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 2);
    const src = c.createBufferSource();
    const filter = c.createBiquadFilter();
    const g = c.createGain();
    src.buffer = buffer;
    filter.type = type;
    filter.frequency.value = freq;
    g.gain.value = gainVal;
    src.connect(filter);
    filter.connect(g);
    g.connect(c.destination);
    src.start(c.currentTime + delay);
  }

  return {
    // Browsers only allow sound after a click or tap; call this from one.
    unlock() {
      ensureCtx();
    },
    setMuted(value) {
      muted = value;
    },
    isMuted() {
      return muted;
    },
    horn() {
      // Classic 1955 dual-tone Cadillac/Bel-Air horn (F4 + A4 sawtooth!)
      tone(349.23, 0.24, "sawtooth", 0.06, 0.0);
      tone(440.0, 0.24, "sawtooth", 0.05, 0.0);
    },
    door() {
      tone(523.25, 0.09, "triangle", 0.07, 0.0);
      tone(659.25, 0.14, "triangle", 0.07, 0.07);
    },
    cash() {
      tone(880, 0.08, "sine", 0.09, 0.0);
      tone(1318.5, 0.18, "sine", 0.09, 0.07);
    },
    hit() {
      tone(587.33, 0.07, "square", 0.05, 0.0);
    },
    miss() {
      tone(185.0, 0.16, "sawtooth", 0.06, 0.0);
    },
    crash(force = 0.5) {
      noise(0.25 + force * 0.35, "lowpass", 900, 0.12 + force * 0.22);
      tone(70, 0.25, "sine", 0.12 + force * 0.1);
      if (force > 0.25) noise(0.5, "highpass", 3800, 0.05 + force * 0.07, 0.06);
    },
    hammer() {
      noise(0.07, "bandpass", 1500, 0.16);
      tone(190, 0.07, "triangle", 0.09);
    },
    thunder() {
      noise(2.6, "lowpass", 170, 0.4, 0.35);
      noise(0.5, "lowpass", 480, 0.18, 0.3);
    },
    death() {
      [392, 349.23, 311.13, 261.63].forEach((f, i) => tone(f, 0.5, "triangle", 0.08, i * 0.28));
    },
    romance() {
      tone(523.25, 0.12, "sine", 0.07, 0.0);
      tone(659.25, 0.12, "sine", 0.07, 0.09);
      tone(783.99, 0.22, "sine", 0.08, 0.18);
    },
  };
})();
