/**
 * Synthesizes a short, uplifting offline victory chime via Web Audio API
 * when daily completion reaches 100%. Never throws if audio is locked/unavailable.
 */
export function playCelebrationChime(volume = 0.45): void {
  if (typeof window === 'undefined') return;

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const startPlayback = () => {
      const now = ctx.currentTime + 0.02;
      const master = ctx.createGain();
      master.gain.setValueAtTime(Math.max(0.08, Math.min(volume, 0.85)), now);
      master.connect(ctx.destination);

      // Warm ascending C-major9 celebratory arpeggio (C5 -> E5 -> G5 -> B5 -> C6)
      const notes = [
        { freq: 523.25, offset: 0.0, duration: 0.34, gain: 0.24 },
        { freq: 659.25, offset: 0.08, duration: 0.36, gain: 0.24 },
        { freq: 783.99, offset: 0.16, duration: 0.42, gain: 0.26 },
        { freq: 987.77, offset: 0.24, duration: 0.48, gain: 0.22 },
        { freq: 1046.5, offset: 0.32, duration: 0.72, gain: 0.32 },
      ];

      for (const note of notes) {
        const t0 = now + note.offset;
        const osc = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const noteGain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(note.freq, t0);

        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(note.freq * 2, t0);

        const overtoneGain = ctx.createGain();
        overtoneGain.gain.setValueAtTime(0.18, t0);

        noteGain.gain.setValueAtTime(0.0001, t0);
        noteGain.gain.linearRampToValueAtTime(note.gain, t0 + 0.018);
        noteGain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.duration);

        osc.connect(noteGain);
        overtone.connect(overtoneGain);
        overtoneGain.connect(noteGain);
        noteGain.connect(master);

        osc.start(t0);
        overtone.start(t0);
        osc.stop(t0 + note.duration + 0.04);
        overtone.stop(t0 + note.duration + 0.04);
      }

      window.setTimeout(() => {
        void ctx.close().catch(() => undefined);
      }, 1400);
    };

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(startPlayback)
        .catch(() => {
          void ctx.close().catch(() => undefined);
        });
    } else {
      startPlayback();
    }
  } catch {
    // Audio playback unavailable in this context; fail silently
  }
}
