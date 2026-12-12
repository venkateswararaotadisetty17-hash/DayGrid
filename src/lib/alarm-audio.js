import { getCustomRingtone } from './ringtones-db';

/**
 * 100% Offline Web Audio API Default Ringtones & Custom Uploaded Ringtone Player.
 * Built-in ringtones require zero external MP3/WAV files; user-uploaded files play from IndexedDB.
 */
export class AlarmAudioEngine {
  constructor() {
    this.audioCtx = null;
    this.alarmIntervalId = null;
    this.autoStopTimeoutId = null;
    this.customAudioEl = null;
    this.customObjectUrl = null;
    this.isRinging = false;
    this.volume = 1.0;
  }

  _ensureContext() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  setVolume(volume) {
    const clamped = Math.min(1, Math.max(0.2, Number(volume) || 1.0));
    this.volume = clamped;
    if (this.customAudioEl) {
      this.customAudioEl.volume = clamped;
    }
  }

  /**
   * Call once inside any user click handler so browsers unlock audio playback.
   */
  unlock() {
    this._ensureContext();
  }

  _scheduleAutoStop(durationMs, onAutoStop) {
    if (this.autoStopTimeoutId) {
      clearTimeout(this.autoStopTimeoutId);
    }
    this.autoStopTimeoutId = setTimeout(() => {
      this.stop();
      if (typeof onAutoStop === 'function') onAutoStop();
    }, durationMs);
  }

  /**
   * 1. Loud Digital Alarm (4 sharp 880Hz + harmonic pulses repeating every 1.2s + vibration).
   */
  startLoudAlarm(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playPulseCycle = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
      const peak = 0.45 * this.volume;
      const pulseOffsets = [0.0, 0.17, 0.34, 0.51];

      pulseOffsets.forEach((offset) => {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();

        osc1.type = 'sawtooth';
        osc1.frequency.setValueAtTime(880, now + offset);

        osc2.type = 'square';
        osc2.frequency.setValueAtTime(1760, now + offset);

        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(peak, now + offset + 0.01);
        gain.gain.setValueAtTime(peak, now + offset + 0.10);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.125);

        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);

        osc1.start(now + offset);
        osc2.start(now + offset);
        osc1.stop(now + offset + 0.13);
        osc2.stop(now + offset + 0.13);
      });

      if (navigator.vibrate) {
        navigator.vibrate([420, 220, 420]);
      }
    };

    playPulseCycle();
    this.alarmIntervalId = setInterval(playPulseCycle, 1200);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * 2. Soft offline two-note C6 -> E6 chime.
   */
  playGentleChime(onAutoStop = () => {}, repeat = false, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playNotes = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
      const peak = 0.28 * this.volume;
      const notes = [
        { freq: 1046.5, start: 0.0, duration: 0.25 },
        { freq: 1318.5, start: 0.16, duration: 0.38 }
      ];

      notes.forEach(({ freq, start, duration }) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + start);

        gain.gain.setValueAtTime(0.001, now + start);
        gain.gain.linearRampToValueAtTime(peak, now + start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + duration);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start(now + start);
        osc.stop(now + start + duration + 0.02);
      });
    };

    playNotes();
    if (repeat) {
      this.alarmIntervalId = setInterval(playNotes, 1800);
      this._scheduleAutoStop(maxDurationMs, onAutoStop);
    } else {
      this._scheduleAutoStop(800, () => {
        this.isRinging = false;
        onAutoStop();
      });
    }
  }

  /**
   * 3. Classic Twin-Bell Alarm (bright metallic 1046Hz + 1397Hz rapid clapper strikes).
   */
  startClassicBell(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playBellBurst = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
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

      if (navigator.vibrate) {
        navigator.vibrate([300, 140, 300]);
      }
    };

    playBellBurst();
    this.alarmIntervalId = setInterval(playBellBurst, 1100);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * 4. Urgent Pulse Siren (rising 740Hz -> 1480Hz sweep).
   */
  startUrgentSiren(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playSweep = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
      const peak = 0.4 * this.volume;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(740, now);
      osc.frequency.exponentialRampToValueAtTime(1480, now + 0.42);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.72);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.03);
      gain.gain.setValueAtTime(peak, now + 0.65);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(now);
      osc.stop(now + 0.8);

      if (navigator.vibrate) {
        navigator.vibrate([500, 200]);
      }
    };

    playSweep();
    this.alarmIntervalId = setInterval(playSweep, 1000);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * 5. Morning Melody (bright ascending arpeggio C5 -> E5 -> G5 -> C6 -> E6).
   */
  startMorningMelody(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playArpeggio = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
      const peak = 0.32 * this.volume;
      const notes = [
        { freq: 523.25, offset: 0.0, dur: 0.24 },
        { freq: 659.25, offset: 0.14, dur: 0.24 },
        { freq: 783.99, offset: 0.28, dur: 0.24 },
        { freq: 1046.5, offset: 0.42, dur: 0.34 },
        { freq: 1318.51, offset: 0.58, dur: 0.48 }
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

      if (navigator.vibrate) {
        navigator.vibrate([180, 120, 180]);
      }
    };

    playArpeggio();
    this.alarmIntervalId = setInterval(playArpeggio, 1550);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * 6. Radar Ping (crisp triple sonar ping like iPhone Radar).
   */
  startRadarPing(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playRadar = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
      const peak = 0.4 * this.volume;
      const pings = [
        { freq: 1396.91, offset: 0.0 },
        { freq: 1567.98, offset: 0.16 },
        { freq: 1396.91, offset: 0.32 },
        { freq: 1760.0, offset: 0.48 }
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

      if (navigator.vibrate) {
        navigator.vibrate([220, 120, 220]);
      }
    };

    playRadar();
    this.alarmIntervalId = setInterval(playRadar, 1250);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * 7. Retro Arcade (upbeat 8-bit chiptune melody).
   */
  startRetroArcade(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playTune = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
      const peak = 0.28 * this.volume;
      const notes = [
        { freq: 659.25, offset: 0.0, dur: 0.11 },
        { freq: 783.99, offset: 0.12, dur: 0.11 },
        { freq: 1046.5, offset: 0.24, dur: 0.11 },
        { freq: 1318.51, offset: 0.36, dur: 0.18 },
        { freq: 1046.5, offset: 0.56, dur: 0.11 },
        { freq: 1318.51, offset: 0.68, dur: 0.24 }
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

      if (navigator.vibrate) {
        navigator.vibrate([160, 100, 160]);
      }
    };

    playTune();
    this.alarmIntervalId = setInterval(playTune, 1400);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * 8. Soft Zen Bell (warm resonant harmonic bowl at 528Hz + 1056Hz).
   */
  startSoftZen(onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    const ctx = this._ensureContext();
    if (!ctx) return;

    this.isRinging = true;
    const playBowl = () => {
      if (!this.isRinging) return;
      const now = ctx.currentTime;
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
    };

    playBowl();
    this.alarmIntervalId = setInterval(playBowl, 2100);
    this._scheduleAutoStop(maxDurationMs, onAutoStop);
  }

  /**
   * Plays a user-uploaded custom ringtone stored offline in IndexedDB.
   * Falls back cleanly to startLoudAlarm if the file is missing or blocked.
   */
  async startCustomRingtone(ringtoneId, onAutoStop = () => {}, maxDurationMs = 30_000) {
    this.stop();
    this.isRinging = true;

    try {
      const record = await getCustomRingtone(ringtoneId);
      if (!record || !record.blob) {
        this.startLoudAlarm(onAutoStop, maxDurationMs);
        return;
      }

      if (!this.isRinging) return;

      const objectUrl = URL.createObjectURL(record.blob);
      const audio = new Audio(objectUrl);
      audio.loop = true;
      audio.volume = this.volume;

      this.customObjectUrl = objectUrl;
      this.customAudioEl = audio;

      await audio.play();

      if (navigator.vibrate) {
        navigator.vibrate([420, 220, 420]);
        this.alarmIntervalId = setInterval(() => {
          if (this.isRinging && navigator.vibrate) {
            navigator.vibrate([420, 220, 420]);
          }
        }, 1600);
      }

      this._scheduleAutoStop(maxDurationMs, onAutoStop);
    } catch {
      if (this.isRinging) {
        this.startLoudAlarm(onAutoStop, maxDurationMs);
      }
    }
  }

  /**
   * Unified entry point to play any built-in default ringtone or uploaded custom ringtone.
   */
  async playRingtone(
    ringtoneId = 'LOUD_ALARM',
    { onAutoStop = () => {}, maxDurationMs = 30_000, isPreview = false } = {}
  ) {
    if (typeof ringtoneId === 'string' && ringtoneId.startsWith('custom:')) {
      await this.startCustomRingtone(ringtoneId, onAutoStop, maxDurationMs);
      return;
    }

    switch (ringtoneId) {
      case 'GENTLE_CHIME':
        this.playGentleChime(onAutoStop, !isPreview, maxDurationMs);
        break;
      case 'CLASSIC_BELL':
        this.startClassicBell(onAutoStop, maxDurationMs);
        break;
      case 'URGENT_SIREN':
        this.startUrgentSiren(onAutoStop, maxDurationMs);
        break;
      case 'MORNING_MELODY':
        this.startMorningMelody(onAutoStop, maxDurationMs);
        break;
      case 'RADAR_PING':
        this.startRadarPing(onAutoStop, maxDurationMs);
        break;
      case 'RETRO_ARCADE':
        this.startRetroArcade(onAutoStop, maxDurationMs);
        break;
      case 'SOFT_ZEN':
        this.startSoftZen(onAutoStop, maxDurationMs);
        break;
      case 'LOUD_ALARM':
      default:
        this.startLoudAlarm(onAutoStop, maxDurationMs);
        break;
    }
  }

  stop() {
    this.isRinging = false;
    if (this.alarmIntervalId) {
      clearInterval(this.alarmIntervalId);
      this.alarmIntervalId = null;
    }
    if (this.autoStopTimeoutId) {
      clearTimeout(this.autoStopTimeoutId);
      this.autoStopTimeoutId = null;
    }
    if (this.customAudioEl) {
      try {
        this.customAudioEl.pause();
        this.customAudioEl.currentTime = 0;
        this.customAudioEl.src = '';
      } catch {}
      this.customAudioEl = null;
    }
    if (this.customObjectUrl) {
      try {
        URL.revokeObjectURL(this.customObjectUrl);
      } catch {}
      this.customObjectUrl = null;
    }
    if (navigator.vibrate) {
      navigator.vibrate(0);
    }
  }
}
