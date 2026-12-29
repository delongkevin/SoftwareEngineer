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
    if (ctx && ctx.state === "suspended") ctx.resume();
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

  return {
    toggleMute() {
      muted = !muted;
      return muted;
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
    romance() {
      tone(523.25, 0.12, "sine", 0.07, 0.0);
      tone(659.25, 0.12, "sine", 0.07, 0.09);
      tone(783.99, 0.22, "sine", 0.08, 0.18);
    },
  };
})();
