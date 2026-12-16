import { getCustomRingtone } from '../lib/ringtones-db';

export interface PlayRingtoneOptions {
  onAutoStop?: () => void;
  onBlockedChange?: (blocked: boolean) => void;
  maxDurationMs?: number;
  isPreview?: boolean;
}

// Tiny valid 1-sample silent PCM WAV data URI used to unlock HTML5 <audio> on mobile browsers
const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

/**
 * Generates an in-memory 2.5s warm C5-E5-G5-B5 crystal bell chime WAV Blob URL
 * for the fallback HTML5 <audio loop> element. Zero external files required.
 */
function createCrystalBellChimeWavUrl(): string | null {
  if (typeof window === 'undefined' || typeof Blob === 'undefined') return null;
  try {
    const sampleRate = 22050;
    const durationSec = 2.5;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const dataBytes = totalSamples * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);

    const writeString = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };

    writeString(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeString(8, 'WAVE');
    writeString(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // Byte rate
    view.setUint16(32, 2, true); // Block align
    view.setUint16(34, 16, true); // Bits per sample
    writeString(36, 'data');
    view.setUint32(40, dataBytes, true);

    const notes = [
      { freq: 523.25, start: 0.04, decay: 2.3, gain: 0.34 },
      { freq: 659.25, start: 0.26, decay: 2.5, gain: 0.31 },
      { freq: 783.99, start: 0.48, decay: 2.6, gain: 0.29 },
      { freq: 987.77, start: 0.72, decay: 2.8, gain: 0.27 },
    ];
    const attackSec = 0.025;
    const endFadeSamples = Math.floor(sampleRate * 0.08);

    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      for (const n of notes) {
        if (t >= n.start) {
          const dt = t - n.start;
          const attack = dt < attackSec ? 0.5 * (1 - Math.cos(Math.PI * (dt / attackSec))) : 1.0;
          const env = attack * Math.exp(-dt * n.decay);
          const tone =
            Math.sin(2 * Math.PI * n.freq * dt) +
            0.22 * Math.sin(2 * Math.PI * (n.freq * 2) * dt) * Math.exp(-dt * 1.4) +
            0.06 * Math.sin(2 * Math.PI * (n.freq * 3) * dt) * Math.exp(-dt * 2.5);
          sample += tone * env * n.gain;
        }
      }
      if (i > totalSamples - endFadeSamples) {
        sample *= Math.max(0, (totalSamples - i) / endFadeSamples);
      }
      const raw = Math.max(-0.95, Math.min(0.95, sample));
      view.setInt16(44 + i * 2, Math.round(raw * 32767), true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/**
 * Singleton Audio Unlock & Loud Alarm Sound Controller.
 * Unlocks both Web Audio API (AudioContext + silent buffer) and HTML5 <audio> on the
 * user's first gesture, and plays a continuous 880Hz/660Hz dual-tone siren + fallback
 * <audio> loop whenever an alarm fires or the app opens with ?ring=1.
 */
class AlarmAudioController {
  audioCtx: AudioContext | null = null;
  alarmIntervalId: ReturnType<typeof setInterval> | null = null;
  autoStopTimeoutId: ReturnType<typeof setTimeout> | null = null;
  customAudioEl: HTMLAudioElement | null = null;
  customObjectUrl: string | null = null;
  fallbackAudioEl: HTMLAudioElement | null = null;
  sirenWavUrl: string | null = null;
  isRinging = false;
  isUnlocked = false;
  isAudioBlocked = false;
  volume = 1.0;

  private activeRingtoneId: string | null = null;
  private activeOptions: PlayRingtoneOptions = {};
  private blockedListeners = new Set<(blocked: boolean) => void>();

  private getAudioContextCtor(): typeof AudioContext | null {
    if (typeof window === 'undefined') return null;
    return (
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
      null
    );
  }

  private ensureContext(): AudioContext | null {
    if (!this.audioCtx) {
      const Ctor = this.getAudioContextCtor();
      if (!Ctor) return null;
      this.audioCtx = new Ctor();
    }
    return this.audioCtx;
  }

  private ensureFallbackAudioEl(): HTMLAudioElement | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (!this.fallbackAudioEl) {
      this.fallbackAudioEl = new Audio();
      this.fallbackAudioEl.preload = 'auto';
      this.fallbackAudioEl.setAttribute('playsinline', 'true');
    }
    return this.fallbackAudioEl;
  }

  private setAudioBlocked(blocked: boolean): void {
    if (this.isAudioBlocked === blocked) return;
    this.isAudioBlocked = blocked;
    this.activeOptions.onBlockedChange?.(blocked);
    this.blockedListeners.forEach((listener) => {
      try {
        listener(blocked);
      } catch {
        // Ignore listener errors
      }
    });
  }

  subscribeBlockedState(listener: (blocked: boolean) => void): () => void {
    this.blockedListeners.add(listener);
    listener(this.isAudioBlocked);
    return () => {
      this.blockedListeners.delete(listener);
    };
  }

  setVolume(volume: number): void {
    const clamped = Math.min(1, Math.max(0.2, Number(volume) || 1.0));
    this.volume = clamped;
    if (this.customAudioEl) {
      this.customAudioEl.volume = clamped;
    }
    if (this.fallbackAudioEl && this.isRinging) {
      const webAudioRunning = this.audioCtx?.state === 'running';
      this.fallbackAudioEl.volume = webAudioRunning ? Math.min(0.25, clamped * 0.25) : clamped;
    }
  }

  /**
   * Unlocks both Web Audio AudioContext (resume + silent buffer) and HTML5 <audio>
   * on the user's first tap/click or when enabling Alarms in Settings.
   * If an alarm is currently ringing in a blocked state (e.g. cold launch ?ring=1),
   * immediately starts the audible siren.
   */
  async unlock(): Promise<boolean> {
    let ctxUnlocked = false;
    const ctx = this.ensureContext();
    if (ctx) {
      try {
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        // Play a 1-sample near-silent buffer to satisfy strict iOS/Android Safari unlock rules
        const buffer = ctx.createBuffer(1, 1, ctx.sampleRate || 22050);
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, ctx.currentTime);
        source.buffer = buffer;
        source.connect(gain);
        gain.connect(ctx.destination);
        source.start(0);
        ctxUnlocked = ctx.state === 'running';
      } catch {
        ctxUnlocked = ctx.state === 'running';
      }
    }

    let htmlUnlocked = false;
    const el = this.ensureFallbackAudioEl();
    if (el) {
      if (this.isRinging) {
        htmlUnlocked = !el.paused;
      } else {
        try {
          el.src = SILENT_WAV_DATA_URI;
          el.loop = false;
          el.volume = 0.01;
          await el.play();
          el.pause();
          el.currentTime = 0;
          htmlUnlocked = true;
        } catch {
          htmlUnlocked = false;
        }
      }
    }

    if (ctxUnlocked || htmlUnlocked) {
      this.isUnlocked = true;
    }

    // If an alarm was waiting on a user gesture (cold launch ?ring=1), sound it immediately!
    if (this.isRinging && this.isAudioBlocked) {
      this.setAudioBlocked(false);
      const pendingId = this.activeRingtoneId || 'CRYSTAL_BELL';
      const pendingOpts = this.activeOptions;
      await this.playRingtone(pendingId, pendingOpts);
    }

    return ctxUnlocked || htmlUnlocked;
  }

  private scheduleAutoStop(durationMs: number, onAutoStop?: () => void): void {
    if (this.autoStopTimeoutId) {
      clearTimeout(this.autoStopTimeoutId);
      this.autoStopTimeoutId = null;
    }
    if (durationMs > 0) {
      this.autoStopTimeoutId = setTimeout(() => {
        this.stop();
        if (typeof onAutoStop === 'function') onAutoStop();
      }, durationMs);
    }
  }

  private async startFallbackSirenLoop(webAudioRunning: boolean): Promise<boolean> {
    const el = this.ensureFallbackAudioEl();
    if (!el) return false;
    if (!this.sirenWavUrl) {
      this.sirenWavUrl = createCrystalBellChimeWavUrl();
    }
    if (!this.sirenWavUrl) return false;

    try {
      el.pause();
      el.src = this.sirenWavUrl;
      el.loop = true;
      // Play at subtle backing level when Web Audio siren is actively running, or full volume as fallback
      el.volume = webAudioRunning ? Math.min(0.2, this.volume * 0.2) : this.volume;
      el.currentTime = 0;
      await el.play();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Soft, warm, melodic crystal bell chime (C5–E5–G5–B5 harmonic sine waves
   * with smooth attack, natural bell resonance decay, and gentle volume ramp-in)
   * repeating every ~2.5 seconds, plus fallback HTML5 <audio> loop.
   */
  async startCrystalBellChime(
    onAutoStop: () => void = () => {},
    maxDurationMs = 180_000,
    onBlockedChange?: (blocked: boolean) => void
  ): Promise<boolean> {
    this.stop();
    this.isRinging = true;
    this.activeRingtoneId = 'CRYSTAL_BELL';
    this.activeOptions = { onAutoStop, maxDurationMs, onBlockedChange, isPreview: false };

    const ctx = this.ensureContext();
    let webAudioRunning = false;
    if (ctx) {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      webAudioRunning = ctx.state === 'running';
    }

    let cycleIndex = 0;
    const playBellCycle = () => {
      if (!this.isRinging || !this.audioCtx) return;
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      if (this.audioCtx.state !== 'running') return;

      const now = this.audioCtx.currentTime;
      // Gentle volume ramp-in over the first two chime cycles to avoid jarring spikes
      const rampFactor = cycleIndex === 0 ? 0.48 : cycleIndex === 1 ? 0.76 : 1.0;
      cycleIndex += 1;
      const peak = 0.28 * this.volume * rampFactor;

      const notes = [
        { freq: 523.25, offset: 0.04, dur: 1.45, weight: 1.0 },
        { freq: 659.25, offset: 0.26, dur: 1.45, weight: 0.92 },
        { freq: 783.99, offset: 0.48, dur: 1.5, weight: 0.86 },
        { freq: 987.77, offset: 0.72, dur: 1.65, weight: 0.8 },
      ];

      for (const note of notes) {
        const osc1 = this.audioCtx.createOscillator();
        const osc2 = this.audioCtx.createOscillator();
        const osc3 = this.audioCtx.createOscillator();
        const overtoneGain2 = this.audioCtx.createGain();
        const overtoneGain3 = this.audioCtx.createGain();
        const noteGain = this.audioCtx.createGain();

        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(note.freq, now + note.offset);

        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(note.freq * 2, now + note.offset);
        overtoneGain2.gain.setValueAtTime(0.22, now + note.offset);

        osc3.type = 'sine';
        osc3.frequency.setValueAtTime(note.freq * 3, now + note.offset);
        overtoneGain3.gain.setValueAtTime(0.06, now + note.offset);

        const notePeak = peak * note.weight;
        noteGain.gain.setValueAtTime(0.0001, now + note.offset);
        noteGain.gain.linearRampToValueAtTime(notePeak, now + note.offset + 0.03);
        noteGain.gain.exponentialRampToValueAtTime(0.0008, now + note.offset + note.dur);

        osc1.connect(noteGain);
        osc2.connect(overtoneGain2);
        overtoneGain2.connect(noteGain);
        osc3.connect(overtoneGain3);
        overtoneGain3.connect(noteGain);
        noteGain.connect(this.audioCtx.destination);

        osc1.start(now + note.offset);
        osc2.start(now + note.offset);
        osc3.start(now + note.offset);
        osc1.stop(now + note.offset + note.dur + 0.04);
        osc2.stop(now + note.offset + note.dur + 0.04);
        osc3.stop(now + note.offset + note.dur + 0.04);
      }

      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate([140, 140, 140]);
      }
    };

    if (webAudioRunning) {
      playBellCycle();
    }
    this.alarmIntervalId = setInterval(playBellCycle, 2500);

    const htmlAudioPlaying = await this.startFallbackSirenLoop(webAudioRunning);
    const audible = webAudioRunning || htmlAudioPlaying;
    this.setAudioBlocked(!audible);

    this.scheduleAutoStop(maxDurationMs, onAutoStop);
    return audible;
  }

  /**
   * Preserved alias delegating to the soft harmonic crystal bell chime.
   */
  async startLoudAlarm(
    onAutoStop: () => void = () => {},
    maxDurationMs = 180_000,
    onBlockedChange?: (blocked: boolean) => void
  ): Promise<boolean> {
    return this.startCrystalBellChime(onAutoStop, maxDurationMs, onBlockedChange);
  }

  /**
   * 2. Soft offline two-note C6 -> E6 chime.
   */
  async playGentleChime(
    onAutoStop: () => void = () => {},
    repeat = false,
    maxDurationMs = 120_000
  ): Promise<boolean> {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    this.isRinging = true;
    const playNotes = () => {
      if (!this.isRinging || !this.audioCtx) return;
      const now = this.audioCtx.currentTime;
      const peak = 0.28 * this.volume;
      const notes = [
        { freq: 1046.5, start: 0.0, duration: 0.25 },
        { freq: 1318.5, start: 0.16, duration: 0.38 },
      ];

      notes.forEach(({ freq, start, duration }) => {
        const osc = this.audioCtx!.createOscillator();
        const gain = this.audioCtx!.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + start);

        gain.gain.setValueAtTime(0.001, now + start);
        gain.gain.linearRampToValueAtTime(peak, now + start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + duration);

        osc.connect(gain);
        gain.connect(this.audioCtx!.destination);

        osc.start(now + start);
        osc.stop(now + start + duration + 0.02);
      });
    };

    playNotes();
    if (repeat) {
      this.alarmIntervalId = setInterval(playNotes, 1800);
      this.scheduleAutoStop(maxDurationMs, onAutoStop);
    } else {
      this.scheduleAutoStop(800, () => {
        this.isRinging = false;
        onAutoStop();
      });
    }
    const audible = ctx.state === 'running';
    this.setAudioBlocked(!audible);
    return audible;
  }

  /**
   * 3. Classic Twin-Bell Alarm (bright metallic 1046Hz + 1397Hz rapid clapper strikes).
   */
  async startClassicBell(onAutoStop: () => void = () => {}, maxDurationMs = 120_000): Promise<boolean> {
    return this.startWebAudioPattern(1100, onAutoStop, maxDurationMs, (ctx, now) => {
      const peak = 0.38 * this.volume;
      for (let i = 0; i < 6; i++) {
        const offset = i * 0.095;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        osc1.type = 'triangle';
        osc1.frequency.setValueAtTime(i % 2 === 0 ? 1046.5 : 1174.66, now + offset);

        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(i % 2 === 0 ? 2093 : 2349.32, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.085);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now + offset);
        osc2.start(now + offset);
        osc1.stop(now + offset + 0.09);
        osc2.stop(now + offset + 0.09);
      }
      if (navigator.vibrate) navigator.vibrate([300, 140, 300]);
    });
  }

  /**
   * 4. Urgent Pulse Siren (880Hz <-> 660Hz + sweep).
   */
  async startUrgentSiren(onAutoStop: () => void = () => {}, maxDurationMs = 120_000): Promise<boolean> {
    return this.startWebAudioPattern(1000, onAutoStop, maxDurationMs, (ctx, now) => {
      const peak = 0.45 * this.volume;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.25);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.5);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.8);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.03);
      gain.gain.setValueAtTime(peak, now + 0.72);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.86);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.88);
      if (navigator.vibrate) navigator.vibrate([500, 200]);
    });
  }

  /**
   * 5. Morning Melody (bright ascending arpeggio C5 -> E5 -> G5 -> C6 -> E6).
   */
  async startMorningMelody(onAutoStop: () => void = () => {}, maxDurationMs = 120_000): Promise<boolean> {
    return this.startWebAudioPattern(1550, onAutoStop, maxDurationMs, (ctx, now) => {
      const peak = 0.32 * this.volume;
      const notes = [
        { freq: 523.25, offset: 0.0, dur: 0.24 },
        { freq: 659.25, offset: 0.14, dur: 0.24 },
        { freq: 783.99, offset: 0.28, dur: 0.24 },
        { freq: 1046.5, offset: 0.42, dur: 0.34 },
        { freq: 1318.51, offset: 0.58, dur: 0.48 },
      ];
      notes.forEach(({ freq, offset, dur }) => {
        const osc = ctx.createOscillator();
        const overtone = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + offset);
        overtone.type = 'sine';
        overtone.frequency.setValueAtTime(freq * 2, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);

        osc.connect(gain);
        overtone.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + offset);
        overtone.start(now + offset);
        osc.stop(now + offset + dur + 0.03);
        overtone.stop(now + offset + dur + 0.03);
      });
      if (navigator.vibrate) navigator.vibrate([180, 120, 180]);
    });
  }

  /**
   * 6. Radar Ping (crisp sonar ping).
   */
  async startRadarPing(onAutoStop: () => void = () => {}, maxDurationMs = 120_000): Promise<boolean> {
    return this.startWebAudioPattern(1250, onAutoStop, maxDurationMs, (ctx, now) => {
      const peak = 0.4 * this.volume;
      const pings = [
        { freq: 1396.91, offset: 0.0 },
        { freq: 1567.98, offset: 0.16 },
        { freq: 1396.91, offset: 0.32 },
        { freq: 1760.0, offset: 0.48 },
      ];
      pings.forEach(({ freq, offset }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + offset);
        osc.stop(now + offset + 0.15);
      });
      if (navigator.vibrate) navigator.vibrate([220, 120, 220]);
    });
  }

  /**
   * 7. Retro Arcade (upbeat 8-bit chiptune melody).
   */
  async startRetroArcade(onAutoStop: () => void = () => {}, maxDurationMs = 120_000): Promise<boolean> {
    return this.startWebAudioPattern(1400, onAutoStop, maxDurationMs, (ctx, now) => {
      const peak = 0.28 * this.volume;
      const notes = [
        { freq: 659.25, offset: 0.0, dur: 0.11 },
        { freq: 783.99, offset: 0.12, dur: 0.11 },
        { freq: 1046.5, offset: 0.24, dur: 0.11 },
        { freq: 1318.51, offset: 0.36, dur: 0.18 },
        { freq: 1046.5, offset: 0.56, dur: 0.11 },
        { freq: 1318.51, offset: 0.68, dur: 0.24 },
      ];
      notes.forEach(({ freq, offset, dur }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'square';
        osc.frequency.setValueAtTime(freq, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.02);
      });
      if (navigator.vibrate) navigator.vibrate([160, 100, 160]);
    });
  }

  /**
   * 8. Soft Zen Bell (warm resonant harmonic bowl at 528Hz + 1056Hz).
   */
  async startSoftZen(onAutoStop: () => void = () => {}, maxDurationMs = 120_000): Promise<boolean> {
    return this.startWebAudioPattern(2100, onAutoStop, maxDurationMs, (ctx, now) => {
      const peak = 0.3 * this.volume;
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();

      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(528, now);
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1056, now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.65);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(ctx.destination);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 1.7);
      osc2.stop(now + 1.7);
    });
  }

  private async startWebAudioPattern(
    intervalMs: number,
    onAutoStop: () => void,
    maxDurationMs: number,
    renderCycle: (ctx: AudioContext, now: number) => void
  ): Promise<boolean> {
    this.stop();
    this.isRinging = true;
    const ctx = this.ensureContext();
    let webAudioRunning = false;
    if (ctx) {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      webAudioRunning = ctx.state === 'running';
    }

    const tick = () => {
      if (!this.isRinging || !this.audioCtx) return;
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume().catch(() => {});
      }
      if (this.audioCtx.state === 'running') {
        renderCycle(this.audioCtx, this.audioCtx.currentTime);
      }
    };

    if (webAudioRunning) {
      tick();
    }
    this.alarmIntervalId = setInterval(tick, intervalMs);

    const htmlAudioPlaying = !this.activeOptions.isPreview
      ? await this.startFallbackSirenLoop(webAudioRunning)
      : false;
    const audible = webAudioRunning || htmlAudioPlaying;
    this.setAudioBlocked(!audible);

    this.scheduleAutoStop(maxDurationMs, onAutoStop);
    return audible;
  }

  /**
   * Plays a user-uploaded custom ringtone stored offline in IndexedDB.
   * Falls back cleanly to startLoudAlarm if the file is missing or blocked.
   */
  async startCustomRingtone(
    ringtoneId: string,
    onAutoStop: () => void = () => {},
    maxDurationMs = 120_000
  ): Promise<boolean> {
    this.stop();
    this.isRinging = true;
    this.activeRingtoneId = ringtoneId;

    try {
      const record = await getCustomRingtone(ringtoneId);
      if (!record || !record.blob) {
        return await this.startLoudAlarm(onAutoStop, maxDurationMs, this.activeOptions.onBlockedChange);
      }
      if (!this.isRinging) return false;

      const objectUrl = URL.createObjectURL(record.blob);
      const audio = new Audio(objectUrl);
      audio.loop = true;
      audio.volume = this.volume;

      this.customObjectUrl = objectUrl;
      this.customAudioEl = audio;

      await audio.play();
      this.setAudioBlocked(false);

      if (navigator.vibrate) {
        navigator.vibrate([420, 220, 420]);
        this.alarmIntervalId = setInterval(() => {
          if (this.isRinging && navigator.vibrate) {
            navigator.vibrate([420, 220, 420]);
          }
        }, 1600);
      }

      this.scheduleAutoStop(maxDurationMs, onAutoStop);
      return true;
    } catch {
      if (this.isRinging) {
        return await this.startLoudAlarm(onAutoStop, maxDurationMs, this.activeOptions.onBlockedChange);
      }
      return false;
    }
  }

  /**
   * Unified entry point to play any built-in default ringtone or uploaded custom ringtone.
   */
  async playRingtone(
    ringtoneId = 'CRYSTAL_BELL',
    options: PlayRingtoneOptions = {}
  ): Promise<boolean> {
    const {
      onAutoStop = () => {},
      onBlockedChange,
      maxDurationMs = 180_000,
      isPreview = false,
    } = options;

    this.activeRingtoneId = ringtoneId;
    this.activeOptions = { onAutoStop, onBlockedChange, maxDurationMs, isPreview };

    if (typeof ringtoneId === 'string' && ringtoneId.startsWith('custom:')) {
      return await this.startCustomRingtone(ringtoneId, onAutoStop, maxDurationMs);
    }

    switch (ringtoneId) {
      case 'GENTLE_CHIME':
        return await this.playGentleChime(onAutoStop, !isPreview, maxDurationMs);
      case 'CLASSIC_BELL':
        return await this.startClassicBell(onAutoStop, maxDurationMs);
      case 'URGENT_SIREN':
        return await this.startUrgentSiren(onAutoStop, maxDurationMs);
      case 'MORNING_MELODY':
        return await this.startMorningMelody(onAutoStop, maxDurationMs);
      case 'RADAR_PING':
        return await this.startRadarPing(onAutoStop, maxDurationMs);
      case 'RETRO_ARCADE':
        return await this.startRetroArcade(onAutoStop, maxDurationMs);
      case 'SOFT_ZEN':
        return await this.startSoftZen(onAutoStop, maxDurationMs);
      case 'CRYSTAL_BELL':
      case 'LOUD_ALARM':
      default:
        return await this.startCrystalBellChime(onAutoStop, maxDurationMs, onBlockedChange);
    }
  }

  stop(): void {
    this.isRinging = false;
    this.activeRingtoneId = null;
    this.setAudioBlocked(false);

    if (this.alarmIntervalId) {
      clearInterval(this.alarmIntervalId);
      this.alarmIntervalId = null;
    }
    if (this.autoStopTimeoutId) {
      clearTimeout(this.autoStopTimeoutId);
      this.autoStopTimeoutId = null;
    }
    if (this.fallbackAudioEl) {
      try {
        this.fallbackAudioEl.pause();
        this.fallbackAudioEl.currentTime = 0;
      } catch {
        // Ignore cleanup errors
      }
    }
    if (this.customAudioEl) {
      try {
        this.customAudioEl.pause();
        this.customAudioEl.currentTime = 0;
        this.customAudioEl.src = '';
      } catch {
        // Ignore cleanup errors
      }
      this.customAudioEl = null;
    }
    if (this.customObjectUrl) {
      try {
        URL.revokeObjectURL(this.customObjectUrl);
      } catch {
        // Ignore
      }
      this.customObjectUrl = null;
    }
    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate(0);
    }
  }
}

export const alarmAudio = new AlarmAudioController();
