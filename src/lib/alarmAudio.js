/**
 * Dedicated Zero-Dependency Web Audio API Alarm Engine for DayGrid (alarmAudio.js).
 * - Unlocks AudioContext cleanly via resume() + brief confirmation tone.
 * - Plays a loud, looping alternating 880Hz / 660Hz siren routed through
 *   DynamicsCompressorNode -> GainNode(1.0) so it rings clearly on mobile & desktop.
 * - Automatically recovers from browser autoplay blocks on the user's very first tap/key.
 */

import { getCustomRingtone } from '../utils/idbSync';

export const BROWSER_ALARM_TONE_STORAGE_KEY = 'daygrid_browser_alarm_tone';
export const ALARM_TONE_STORAGE_KEY = 'daygrid_alarm_tone';
export const LOUD_ALARM_TONE_STORAGE_KEY = 'daygrid:loud_alarm_tone';

export const LOUD_ALARM_TONES = [
  {
    id: 'classic-digital',
    ringtoneId: 'builtin:digital',
    name: 'Classic Digital Siren',
    description: 'Loud alternating 880Hz / 660Hz dual-oscillator siren every 0.7s',
  },
  {
    id: 'urgent-double-beep',
    ringtoneId: 'builtin:double-beep',
    name: 'Urgent Double-Beep',
    description: 'Rapid high-pitch 1046.5Hz double-beep cadence every 0.6s',
  },
  {
    id: 'emergency-pulse',
    ringtoneId: 'builtin:siren',
    name: 'Emergency Pulse',
    description: 'Rising 660Hz to 1320Hz wake-up sweep every 0.8s',
  },
];

function normalizeLoudToneId(raw) {
  if (!raw) return null;
  if (raw === 'classic-digital' || raw === 'builtin:digital') {
    return 'classic-digital';
  }
  if (
    raw === 'urgent-double-beep' ||
    raw === 'builtin:double-beep' ||
    raw === 'builtin:radar'
  ) {
    return 'urgent-double-beep';
  }
  if (
    raw === 'emergency-pulse' ||
    raw === 'loud-chime-siren' ||
    raw === 'builtin:siren' ||
    raw === 'builtin:pulse'
  ) {
    return 'emergency-pulse';
  }
  return null;
}

export function getSelectedLoudTone() {
  try {
    const primary = normalizeLoudToneId(
      localStorage.getItem(BROWSER_ALARM_TONE_STORAGE_KEY)
    );
    if (primary) return primary;

    const secondary = normalizeLoudToneId(
      localStorage.getItem(ALARM_TONE_STORAGE_KEY)
    );
    if (secondary) return secondary;

    const legacy = normalizeLoudToneId(
      localStorage.getItem(LOUD_ALARM_TONE_STORAGE_KEY)
    );
    if (legacy) return legacy;
  } catch {
    // Ignore storage restriction
  }
  return 'classic-digital';
}

export function setSelectedLoudTone(toneId) {
  try {
    localStorage.setItem(BROWSER_ALARM_TONE_STORAGE_KEY, toneId);
    localStorage.setItem(ALARM_TONE_STORAGE_KEY, toneId);
    localStorage.setItem(LOUD_ALARM_TONE_STORAGE_KEY, toneId);
  } catch {
    // Ignore storage restriction
  }
}

export function mapRingtoneIdToLoudTone(ringtoneId) {
  const normalized = normalizeLoudToneId(ringtoneId);
  if (normalized) return normalized;
  return getSelectedLoudTone();
}

export function mapLoudToneToRingtoneId(toneId) {
  const match = LOUD_ALARM_TONES.find((t) => t.id === toneId);
  return match ? match.ringtoneId : 'builtin:digital';
}

class DayGridAlarmAudioEngine {
  constructor() {
    this.ctx = null;
    this.loopTimer = null;
    this.vibrateTimer = null;
    this.autoStopTimer = null;
    this.activeNodes = [];
    this.activeHtmlAudio = null;
    this.activeObjectUrl = null;
    this.ringing = false;
    this.awaitingGestureForAlarm = false;
    this.currentTaskTitle = '';
    this.currentTaskTime = '';
    this.pendingStart = null;
    this.unlockListenersAttached = false;
  }

  getAudioContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtxCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtxCtor) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtxCtor();
    }
    return this.ctx;
  }

  /**
   * High-output master bus: Input -> DynamicsCompressorNode -> GainNode (safe 1.0 max) -> destination
   */
  createLoudMasterBus(ctx, volume = 1.0) {
    const now = ctx.currentTime;
    const clampedVol = Math.min(1.0, Math.max(0.25, volume));

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-18, now);
    compressor.knee.setValueAtTime(6, now);
    compressor.ratio.setValueAtTime(18, now);
    compressor.attack.setValueAtTime(0.002, now);
    compressor.release.setValueAtTime(0.05, now);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(clampedVol, now);

    const inputGain = ctx.createGain();
    inputGain.gain.setValueAtTime(1.35, now);

    inputGain.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);

    this.activeNodes.push(inputGain, compressor, masterGain);
    return inputGain;
  }

  /**
   * 1. Classic Digital Siren:
   * Loud, unmistakable alternating 880Hz and 660Hz dual-oscillator siren every 0.7s.
   */
  playAlternatingSiren(ctx, bus) {
    const now = ctx.currentTime;
    const steps = [
      { offset: 0.0, duration: 0.28, primaryFreq: 880.0, harmonicFreq: 1760.0 },
      { offset: 0.32, duration: 0.28, primaryFreq: 660.0, harmonicFreq: 1320.0 },
    ];

    for (const step of steps) {
      const start = now + step.offset;
      const end = start + step.duration;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.98, start + 0.01);
      env.gain.setValueAtTime(0.95, end - 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, end);

      const oscSquare = ctx.createOscillator();
      oscSquare.type = 'square';
      oscSquare.frequency.setValueAtTime(step.primaryFreq, start);

      const oscTriangle = ctx.createOscillator();
      oscTriangle.type = 'triangle';
      oscTriangle.frequency.setValueAtTime(step.harmonicFreq, start);

      const sqGain = ctx.createGain();
      sqGain.gain.setValueAtTime(0.75, start);

      const triGain = ctx.createGain();
      triGain.gain.setValueAtTime(0.4, start);

      oscSquare.connect(sqGain);
      oscTriangle.connect(triGain);
      sqGain.connect(env);
      triGain.connect(env);
      env.connect(bus);

      oscSquare.start(start);
      oscTriangle.start(start);
      oscSquare.stop(end + 0.02);
      oscTriangle.stop(end + 0.02);
      this.activeNodes.push(oscSquare, oscTriangle, sqGain, triGain, env);
    }

    return 700;
  }

  /**
   * 2. Urgent Double-Beep:
   * Rapid high-pitch 1046.5Hz double-beep cadence every 0.6s.
   */
  playUrgentDoubleBeep(ctx, bus) {
    const now = ctx.currentTime;
    const bursts = [
      { offset: 0.0, duration: 0.14 },
      { offset: 0.19, duration: 0.14 },
    ];

    for (const burst of bursts) {
      const start = now + burst.offset;
      const end = start + burst.duration;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(1.0, start + 0.006);
      env.gain.setValueAtTime(0.96, end - 0.012);
      env.gain.exponentialRampToValueAtTime(0.001, end);

      const oscPrimary = ctx.createOscillator();
      oscPrimary.type = 'square';
      oscPrimary.frequency.setValueAtTime(1046.5, start);

      const oscHarmonic = ctx.createOscillator();
      oscHarmonic.type = 'triangle';
      oscHarmonic.frequency.setValueAtTime(2093.0, start);

      const harmonicGain = ctx.createGain();
      harmonicGain.gain.setValueAtTime(0.45, start);

      oscPrimary.connect(env);
      oscHarmonic.connect(harmonicGain);
      harmonicGain.connect(env);
      env.connect(bus);

      oscPrimary.start(start);
      oscHarmonic.start(start);
      oscPrimary.stop(end + 0.02);
      oscHarmonic.stop(end + 0.02);
      this.activeNodes.push(oscPrimary, oscHarmonic, harmonicGain, env);
    }

    return 600;
  }

  /**
   * 3. Emergency Pulse:
   * Rising frequency sweep 660Hz -> 1320Hz every 0.8s.
   */
  playEmergencyPulse(ctx, bus) {
    const now = ctx.currentTime;
    const start = now;
    const end = now + 0.62;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.98, start + 0.02);
    env.gain.setValueAtTime(0.95, end - 0.04);
    env.gain.exponentialRampToValueAtTime(0.001, end);

    const oscSweep = ctx.createOscillator();
    oscSweep.type = 'sawtooth';
    oscSweep.frequency.setValueAtTime(660, start);
    oscSweep.frequency.exponentialRampToValueAtTime(1320, end);

    const oscSquare = ctx.createOscillator();
    oscSquare.type = 'square';
    oscSquare.frequency.setValueAtTime(880, start);
    oscSquare.frequency.exponentialRampToValueAtTime(660, end);

    const sqGain = ctx.createGain();
    sqGain.gain.setValueAtTime(0.5, start);

    oscSweep.connect(env);
    oscSquare.connect(sqGain);
    sqGain.connect(env);
    env.connect(bus);

    oscSweep.start(start);
    oscSquare.start(start);
    oscSweep.stop(end + 0.02);
    oscSquare.stop(end + 0.02);
    this.activeNodes.push(oscSweep, oscSquare, sqGain, env);

    return 800;
  }

  playToneCycle(ctx, tone, volume) {
    const bus = this.createLoudMasterBus(ctx, volume);
    switch (tone) {
      case 'urgent-double-beep':
        return this.playUrgentDoubleBeep(ctx, bus);
      case 'emergency-pulse':
        return this.playEmergencyPulse(ctx, bus);
      case 'classic-digital':
      default:
        return this.playAlternatingSiren(ctx, bus);
    }
  }

  triggerVibrationPulse() {
    try {
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        navigator.vibrate([500, 250, 500, 250, 500]);
      }
    } catch {
      // Vibration unsupported or blocked
    }
  }

  isAudioUnlocked() {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  /**
   * Resumes AudioContext inside a user gesture and plays a 1-sample silent buffer
   * to permanently unlock audio playback for this browser session.
   * If an alarm was blocked by autoplay prior to this tap, starts the siren immediately.
   */
  async unlockAudio() {
    try {
      const ctx = this.getAudioContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      // Play a silent 1-sample buffer to permanently unlock iOS/Safari/Chrome audio hardware
      const buffer = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);

      const unlocked = ctx.state === 'running';
      if (unlocked && this.pendingStart && this.awaitingGestureForAlarm) {
        const queued = this.pendingStart;
        this.pendingStart = null;
        this.awaitingGestureForAlarm = false;
        void this.startAlarm(queued.taskTitle, queued.taskTime, queued.options);
      }
      return unlocked;
    } catch {
      return false;
    }
  }

  /**
   * Resumes AudioContext inside a user gesture and plays a brief, crisp two-note
   * confirmation chime so the user hears confirmation that alarm sound is unlocked.
   */
  async unlockAudioWithChime() {
    const unlocked = await this.unlockAudio();
    const ctx = this.ctx;
    if (!unlocked || !ctx) return false;

    try {
      const now = ctx.currentTime;
      const notes = [
        { freq: 660.0, start: now, duration: 0.13 },
        { freq: 880.0, start: now + 0.11, duration: 0.2 },
      ];

      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, note.start);

        gain.gain.setValueAtTime(0.0001, note.start);
        gain.gain.linearRampToValueAtTime(0.2, note.start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, note.start + note.duration);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(note.start);
        osc.stop(note.start + note.duration + 0.02);
      }
      return true;
    } catch {
      return unlocked;
    }
  }

  attachGlobalUnlock() {
    if (typeof window === 'undefined' || this.unlockListenersAttached) {
      return () => undefined;
    }
    this.unlockListenersAttached = true;

    const handleGesture = () => {
      void this.unlockAudio();
    };

    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('touchstart', handleGesture, { passive: true });
    window.addEventListener('click', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });

    return () => {
      this.unlockListenersAttached = false;
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('touchstart', handleGesture);
      window.removeEventListener('click', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }

  async startAlarm(taskTitle = 'DayGrid Alarm', taskTime = '', options = {}) {
    const {
      toneId,
      ringtoneId,
      volume = 1.0,
      loop = true,
      maxDurationMs = 120_000,
      onEnded,
    } = options;

    this.stopAlarm();
    this.currentTaskTitle = taskTitle;
    this.currentTaskTime = taskTime;
    this.triggerVibrationPulse();

    // Support custom uploaded ringtone blobs from IndexedDB when selected
    if (ringtoneId && ringtoneId.startsWith('custom:')) {
      try {
        const record = await getCustomRingtone(ringtoneId);
        if (record && record.blob) {
          const objectUrl = URL.createObjectURL(record.blob);
          this.activeObjectUrl = objectUrl;
          const audio = new Audio(objectUrl);
          audio.volume = Math.min(1.0, Math.max(0.25, volume));
          audio.loop = loop;
          this.activeHtmlAudio = audio;
          this.ringing = true;

          audio.onended = () => {
            if (!loop) {
              this.stopAlarm();
              if (onEnded) onEnded();
            }
          };

          await audio.play();

          if (loop) {
            this.vibrateTimer = window.setInterval(() => {
              if (this.ringing) this.triggerVibrationPulse();
            }, 3000);
          }

          if (maxDurationMs > 0) {
            this.autoStopTimer = window.setTimeout(() => {
              this.stopAlarm();
              if (onEnded) onEnded();
            }, maxDurationMs);
          }
          return true;
        }
      } catch {
        this.stopAlarm();
      }
    }

    const resolvedTone = toneId || mapRingtoneIdToLoudTone(ringtoneId);

    try {
      const ctx = this.getAudioContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }

      // If browser autoplay blocked audio before user gesture (e.g. cold ?ring=1 launch),
      // queue pendingStart so the very first tap anywhere on screen starts the siren immediately.
      if (ctx.state !== 'running') {
        this.pendingStart = { taskTitle, taskTime, options };
        this.awaitingGestureForAlarm = true;
        this.ringing = true;
        return false;
      }

      this.pendingStart = null;
      this.awaitingGestureForAlarm = false;
      this.ringing = true;
      const cycleMs = this.playToneCycle(ctx, resolvedTone, volume);

      if (loop) {
        this.loopTimer = window.setInterval(() => {
          if (!this.ringing || !this.ctx) return;
          if (this.ctx.state === 'suspended') {
            void this.ctx.resume().catch(() => undefined);
          }
          if (this.ctx.state === 'running') {
            this.playToneCycle(this.ctx, resolvedTone, volume);
          }
        }, cycleMs);

        this.vibrateTimer = window.setInterval(() => {
          if (this.ringing) this.triggerVibrationPulse();
        }, 3000);

        if (maxDurationMs > 0) {
          this.autoStopTimer = window.setTimeout(() => {
            this.stopAlarm();
            if (onEnded) onEnded();
          }, maxDurationMs);
        }
      } else {
        this.autoStopTimer = window.setTimeout(() => {
          this.stopAlarm();
          if (onEnded) onEnded();
        }, cycleMs + 100);
      }

      return true;
    } catch {
      this.ringing = false;
      return false;
    }
  }

  async previewAlarm(toneOrRingtoneId, volume = 1.0) {
    await this.unlockAudio();
    const resolvedTone = toneOrRingtoneId
      ? mapRingtoneIdToLoudTone(toneOrRingtoneId)
      : getSelectedLoudTone();

    return this.startAlarm('Loud Alarm Preview', '', {
      toneId: resolvedTone,
      volume,
      loop: true,
      maxDurationMs: 2000,
    });
  }

  async playPreviewBeep(toneOrRingtoneId, volume = 1.0) {
    return this.previewAlarm(toneOrRingtoneId, volume);
  }

  stopAlarm() {
    this.ringing = false;
    this.pendingStart = null;
    this.awaitingGestureForAlarm = false;

    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.vibrateTimer !== null) {
      window.clearInterval(this.vibrateTimer);
      this.vibrateTimer = null;
    }
    if (this.autoStopTimer !== null) {
      window.clearTimeout(this.autoStopTimer);
      this.autoStopTimer = null;
    }

    try {
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        navigator.vibrate(0);
      }
    } catch {
      // Ignore vibration stop error
    }

    if (this.activeHtmlAudio) {
      try {
        this.activeHtmlAudio.pause();
        this.activeHtmlAudio.currentTime = 0;
        this.activeHtmlAudio.src = '';
      } catch {
        // Ignore cleanup errors
      }
      this.activeHtmlAudio = null;
    }

    if (this.activeObjectUrl) {
      try {
        URL.revokeObjectURL(this.activeObjectUrl);
      } catch {
        // Ignore
      }
      this.activeObjectUrl = null;
    }

    for (const node of this.activeNodes) {
      try {
        if (typeof node.stop === 'function') {
          node.stop();
        }
        node.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeNodes = [];
  }

  isAlarmRinging() {
    return this.ringing;
  }

  isRinging() {
    return this.ringing;
  }

  getCurrentAlarmInfo() {
    return {
      taskTitle: this.currentTaskTitle,
      taskTime: this.currentTaskTime,
    };
  }
}

export const BrowserAlarmEngine = new DayGridAlarmAudioEngine();
export const AlarmEngine = BrowserAlarmEngine;

export function unlockAlarmAudio() {
  return BrowserAlarmEngine.unlockAudio();
}

export function unlockAudio() {
  return BrowserAlarmEngine.unlockAudio();
}

export function unlockAudioWithChime() {
  return BrowserAlarmEngine.unlockAudioWithChime();
}

export function playConfirmationTone() {
  return BrowserAlarmEngine.unlockAudioWithChime();
}

export function startLoudSiren(taskTitle = 'DayGrid Alarm', taskTime = '', options = {}) {
  return BrowserAlarmEngine.startAlarm(taskTitle, taskTime, options);
}

export function stopLoudSiren() {
  return BrowserAlarmEngine.stopAlarm();
}

export function isAlarmRinging() {
  return BrowserAlarmEngine.isAlarmRinging();
}
