import { getCustomRingtone } from '../utils/idbSync';

/**
 * High-Output Zero-Dependency Browser Web Audio Siren Engine for DayGrid.
 * Routes synthesized tones through DynamicsCompressorNode -> GainNode (1.0)
 * so alarms ring loudly and clearly on laptop and mobile speakers with zero
 * external .mp3 dependencies (100% offline-safe).
 */

export type LoudAlarmToneId =
  | 'classic-digital'
  | 'urgent-double-beep'
  | 'emergency-pulse';

export interface LoudAlarmToneMeta {
  id: LoudAlarmToneId;
  ringtoneId: string;
  name: string;
  description: string;
}

export const BROWSER_ALARM_TONE_STORAGE_KEY = 'daygrid_browser_alarm_tone';
export const ALARM_TONE_STORAGE_KEY = 'daygrid_alarm_tone';
export const LOUD_ALARM_TONE_STORAGE_KEY = 'daygrid:loud_alarm_tone';

export const LOUD_ALARM_TONES: readonly LoudAlarmToneMeta[] = [
  {
    id: 'classic-digital',
    ringtoneId: 'builtin:digital',
    name: 'Classic Digital Siren',
    description: 'Piercing 880Hz / 1174.66Hz square + triangle pulse every 0.7s',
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
    description: 'Rising 750Hz to 1350Hz wake-up sweep every 0.8s',
  },
] as const;

function normalizeLoudToneId(raw: string | null | undefined): LoudAlarmToneId | null {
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

export function getSelectedLoudTone(): LoudAlarmToneId {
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

export function setSelectedLoudTone(toneId: LoudAlarmToneId): void {
  try {
    localStorage.setItem(BROWSER_ALARM_TONE_STORAGE_KEY, toneId);
    localStorage.setItem(ALARM_TONE_STORAGE_KEY, toneId);
    localStorage.setItem(LOUD_ALARM_TONE_STORAGE_KEY, toneId);
  } catch {
    // Ignore storage restriction
  }
}

export function mapRingtoneIdToLoudTone(ringtoneId?: string): LoudAlarmToneId {
  const normalized = normalizeLoudToneId(ringtoneId);
  if (normalized) return normalized;
  return getSelectedLoudTone();
}

export function mapLoudToneToRingtoneId(toneId: LoudAlarmToneId): string {
  const match = LOUD_ALARM_TONES.find((t) => t.id === toneId);
  return match ? match.ringtoneId : 'builtin:digital';
}

export interface StartAlarmOptions {
  toneId?: LoudAlarmToneId;
  ringtoneId?: string;
  volume?: number;
  loop?: boolean;
  maxDurationMs?: number;
  onEnded?: () => void;
}

class HighOutputBrowserAlarmEngine {
  private ctx: AudioContext | null = null;
  private loopTimer: number | null = null;
  private vibrateTimer: number | null = null;
  private autoStopTimer: number | null = null;
  private activeNodes: AudioNode[] = [];
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeObjectUrl: string | null = null;
  private ringing = false;
  private currentTaskTitle = '';
  private currentTaskTime = '';
  private pendingStart: {
    taskTitle: string;
    taskTime: string;
    options: StartAlarmOptions;
  } | null = null;
  private unlockListenersAttached = false;

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    if (!this.ctx) {
      this.ctx = new Ctor();
    }
    return this.ctx;
  }

  /**
   * High-output bus: Input -> DynamicsCompressorNode -> GainNode (safe 1.0 max) -> destination
   */
  private createLoudMasterBus(ctx: AudioContext, volume = 1.0): GainNode {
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
   * Piercing alternating 880Hz / 1174.66Hz square + triangle dual-oscillator pulse every 0.7s.
   */
  private playClassicDigitalSiren(ctx: AudioContext, bus: GainNode): number {
    const now = ctx.currentTime;
    const steps = [
      { offset: 0.0, duration: 0.24, sqFreq: 880.0, triFreq: 1174.66 },
      { offset: 0.28, duration: 0.26, sqFreq: 1174.66, triFreq: 880.0 },
    ];

    for (const step of steps) {
      const start = now + step.offset;
      const end = start + step.duration;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.98, start + 0.008);
      env.gain.setValueAtTime(0.95, end - 0.015);
      env.gain.exponentialRampToValueAtTime(0.001, end);

      const oscSquare = ctx.createOscillator();
      oscSquare.type = 'square';
      oscSquare.frequency.setValueAtTime(step.sqFreq, start);

      const oscTriangle = ctx.createOscillator();
      oscTriangle.type = 'triangle';
      oscTriangle.frequency.setValueAtTime(step.triFreq, start);

      const sqGain = ctx.createGain();
      sqGain.gain.setValueAtTime(0.7, start);

      const triGain = ctx.createGain();
      triGain.gain.setValueAtTime(0.55, start);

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

    return 700; // 0.7s cadence
  }

  /**
   * 2. Urgent Double-Beep:
   * Rapid high-pitch 1046.5Hz double-beep cadence every 0.6s.
   */
  private playUrgentDoubleBeep(ctx: AudioContext, bus: GainNode): number {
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

    return 600; // 0.6s cadence
  }

  /**
   * 3. Emergency Pulse:
   * Rising frequency sweep 750Hz -> 1350Hz every 0.8s.
   */
  private playEmergencyPulse(ctx: AudioContext, bus: GainNode): number {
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
    oscSweep.frequency.setValueAtTime(750, start);
    oscSweep.frequency.exponentialRampToValueAtTime(1350, end);

    const oscSquare = ctx.createOscillator();
    oscSquare.type = 'square';
    oscSquare.frequency.setValueAtTime(750, start);
    oscSquare.frequency.exponentialRampToValueAtTime(1350, end);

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

    return 800; // 0.8s cadence
  }

  private playToneCycle(
    ctx: AudioContext,
    tone: LoudAlarmToneId,
    volume: number
  ): number {
    const bus = this.createLoudMasterBus(ctx, volume);
    switch (tone) {
      case 'urgent-double-beep':
        return this.playUrgentDoubleBeep(ctx, bus);
      case 'emergency-pulse':
        return this.playEmergencyPulse(ctx, bus);
      case 'classic-digital':
      default:
        return this.playClassicDigitalSiren(ctx, bus);
    }
  }

  private triggerVibrationPulse(): void {
    try {
      if (
        typeof navigator !== 'undefined' &&
        typeof navigator.vibrate === 'function'
      ) {
        navigator.vibrate([500, 200, 500, 200, 500, 200, 500]);
      }
    } catch {
      // Vibration unsupported or blocked
    }
  }

  public isAudioUnlocked(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  public async unlockAudio(): Promise<boolean> {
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
      if (unlocked && this.pendingStart && !this.ringing) {
        const queued = this.pendingStart;
        this.pendingStart = null;
        void this.startAlarm(queued.taskTitle, queued.taskTime, queued.options);
      }
      return unlocked;
    } catch {
      return false;
    }
  }

  /**
   * Resumes AudioContext inside a user gesture and plays a brief, soft two-note
   * confirmation chime so the user knows alarm audio is unlocked and ready.
   */
  public async unlockAudioWithChime(): Promise<boolean> {
    const unlocked = await this.unlockAudio();
    const ctx = this.ctx;
    if (!unlocked || !ctx) return false;

    try {
      const now = ctx.currentTime;
      const notes = [
        { freq: 659.25, start: now, duration: 0.14 }, // E5
        { freq: 880.0, start: now + 0.11, duration: 0.22 }, // A5
      ];

      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, note.start);

        gain.gain.setValueAtTime(0.0001, note.start);
        gain.gain.linearRampToValueAtTime(0.16, note.start + 0.015);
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

  public attachGlobalUnlock(): () => void {
    if (typeof window === 'undefined' || this.unlockListenersAttached) {
      return () => undefined;
    }
    this.unlockListenersAttached = true;

    const handleGesture = () => {
      void this.unlockAudio();
    };

    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('touchstart', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });

    return () => {
      this.unlockListenersAttached = false;
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('touchstart', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }

  public async startAlarm(
    taskTitle = 'DayGrid Alarm',
    taskTime = '',
    options: StartAlarmOptions = {}
  ): Promise<boolean> {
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
        if (record?.blob) {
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
              onEnded?.();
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
              onEnded?.();
            }, maxDurationMs);
          }
          return true;
        }
      } catch {
        this.stopAlarm();
      }
    }

    const resolvedTone = toneId ?? mapRingtoneIdToLoudTone(ringtoneId);

    try {
      const ctx = this.getAudioContext();
      if (!ctx) return false;
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }

      if (ctx.state !== 'running') {
        this.pendingStart = { taskTitle, taskTime, options };
      } else {
        this.pendingStart = null;
      }

      this.ringing = true;
      const cycleMs = this.playToneCycle(ctx, resolvedTone, volume);

      if (loop) {
        this.loopTimer = window.setInterval(() => {
          if (!this.ringing || !this.ctx) return;
          if (this.ctx.state === 'suspended') {
            void this.ctx.resume().catch(() => undefined);
          }
          this.playToneCycle(this.ctx, resolvedTone, volume);
        }, cycleMs);

        this.vibrateTimer = window.setInterval(() => {
          if (this.ringing) this.triggerVibrationPulse();
        }, 3000);

        if (maxDurationMs > 0) {
          this.autoStopTimer = window.setTimeout(() => {
            this.stopAlarm();
            onEnded?.();
          }, maxDurationMs);
        }
      } else {
        this.autoStopTimer = window.setTimeout(() => {
          this.stopAlarm();
          onEnded?.();
        }, cycleMs + 100);
      }

      return ctx.state === 'running';
    } catch {
      this.ringing = false;
      return false;
    }
  }

  /**
   * Plays 2 seconds of the currently selected loud alarm tone so the user can test volume immediately.
   */
  public async previewAlarm(
    toneOrRingtoneId?: LoudAlarmToneId | string,
    volume = 1.0
  ): Promise<boolean> {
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

  public async playPreviewBeep(
    toneOrRingtoneId?: LoudAlarmToneId | string,
    volume = 1.0
  ): Promise<boolean> {
    return this.previewAlarm(toneOrRingtoneId, volume);
  }

  public stopAlarm(): void {
    this.ringing = false;
    this.pendingStart = null;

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
        if (
          'stop' in node &&
          typeof (node as OscillatorNode).stop === 'function'
        ) {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.activeNodes = [];
  }

  public isAlarmRinging(): boolean {
    return this.ringing;
  }

  public isRinging(): boolean {
    return this.ringing;
  }

  public getCurrentAlarmInfo(): { taskTitle: string; taskTime: string } {
    return {
      taskTitle: this.currentTaskTitle,
      taskTime: this.currentTaskTime,
    };
  }
}

export const BrowserAlarmEngine = new HighOutputBrowserAlarmEngine();
export const AlarmEngine = BrowserAlarmEngine;

export function unlockAlarmAudio(): Promise<boolean> {
  return BrowserAlarmEngine.unlockAudio();
}

export function unlockAudio(): Promise<boolean> {
  return BrowserAlarmEngine.unlockAudio();
}

export function unlockAudioWithChime(): Promise<boolean> {
  return BrowserAlarmEngine.unlockAudioWithChime();
}

export function isAlarmRinging(): boolean {
  return BrowserAlarmEngine.isAlarmRinging();
}
