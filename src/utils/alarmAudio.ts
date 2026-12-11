import { BuiltinRingtoneKey } from '../types/schedule';
import { AlarmEngine, mapRingtoneIdToLoudTone } from '../lib/alarmAudio';
import { getCustomRingtone } from './idbSync';

/**
 * Unified offline alarm & ringtone audio controller:
 * - 5 built-in Web Audio API ringtones (zero external audio files)
 * - Custom uploaded audio playback from IndexedDB Blobs (.mp3/.wav/.ogg/.m4a)
 * - Volume control, loop toggle, and clean single-instance playback/preview
 */

let sharedCtx: AudioContext | null = null;
let alarmLoopTimer: number | null = null;
let autoStopTimer: number | null = null;
let activeNodes: AudioNode[] = [];
let activeHtmlAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let ringing = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  return sharedCtx;
}

function createLoudnessCurve(drive = 2.4): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

export function isAudioUnlocked(): boolean {
  return AlarmEngine.isAudioUnlocked() || Boolean(sharedCtx && sharedCtx.state === 'running');
}

export async function unlockAlarmAudio(): Promise<boolean> {
  const engineUnlocked = await AlarmEngine.unlockAudio();
  try {
    const ctx = getAudioContext();
    if (!ctx) return engineUnlocked;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return engineUnlocked || ctx.state === 'running';
  } catch {
    return engineUnlocked;
  }
}

function createMasterBus(ctx: AudioContext, volume: number, boost = 1.0): GainNode {
  const now = ctx.currentTime;
  const clampedVol = Math.min(1, Math.max(0.2, volume));

  const shaper = ctx.createWaveShaper();
  shaper.curve = createLoudnessCurve(boost > 1 ? 2.4 : 1.4);
  shaper.oversample = '2x';

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-14, now);
  compressor.knee.setValueAtTime(10, now);
  compressor.ratio.setValueAtTime(14, now);
  compressor.attack.setValueAtTime(0.002, now);
  compressor.release.setValueAtTime(0.07, now);

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(clampedVol, now);

  const inputGain = ctx.createGain();
  inputGain.gain.setValueAtTime(boost, now);

  inputGain.connect(shaper);
  shaper.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  activeNodes.push(inputGain, shaper, compressor, masterGain);
  return inputGain;
}

/** 1. Classic Digital Alarm — loud quadruple-beep digital bedside clock */
function playClassicDigital(ctx: AudioContext, bus: GainNode): number {
  const now = ctx.currentTime;
  const beeps = [0.0, 0.13, 0.26, 0.39];
  for (const offset of beeps) {
    const start = now + offset;
    const end = start + 0.095;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.98, start + 0.008);
    env.gain.setValueAtTime(0.95, end - 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, end);

    const oscA = ctx.createOscillator();
    oscA.type = 'square';
    oscA.frequency.setValueAtTime(2093, start);

    const oscB = ctx.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.setValueAtTime(1046.5, start);

    oscA.connect(env);
    oscB.connect(env);
    env.connect(bus);

    oscA.start(start);
    oscB.start(start);
    oscA.stop(end + 0.015);
    oscB.stop(end + 0.015);
    activeNodes.push(oscA, oscB, env);
  }
  return 950;
}

/** 2. Gentle Morning Chime — warm ascending Cmaj9 harmonic notes */
function playMorningChime(ctx: AudioContext, bus: GainNode): number {
  const now = ctx.currentTime;
  const notes = [
    { offset: 0.0, freq: 523.25 },  // C5
    { offset: 0.18, freq: 659.25 }, // E5
    { offset: 0.36, freq: 783.99 }, // G5
    { offset: 0.54, freq: 987.77 }, // B5
    { offset: 0.72, freq: 1174.66 },// D6
  ];
  for (const n of notes) {
    const start = now + n.offset;
    const end = start + 0.85;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.62, start + 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, end);

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(n.freq, start);

    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(n.freq * 2, start);

    const shimmerGain = ctx.createGain();
    shimmerGain.gain.setValueAtTime(0.22, start);

    osc.connect(env);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(env);
    env.connect(bus);

    osc.start(start);
    shimmer.start(start);
    osc.stop(end + 0.03);
    shimmer.stop(end + 0.03);
    activeNodes.push(osc, shimmer, shimmerGain, env);
  }
  return 1850;
}

/** 3. Soft Zen Bell — deep resonant singing bowl / temple bell */
function playSoftZenBell(ctx: AudioContext, bus: GainNode): number {
  const now = ctx.currentTime;
  const partials = [
    { freq: 392.0, gain: 0.78, decay: 2.1 },  // G4 fundamental
    { freq: 394.5, gain: 0.35, decay: 2.0 },  // Gentle acoustic shimmer beat
    { freq: 784.0, gain: 0.3, decay: 1.5 },
    { freq: 1176.0, gain: 0.16, decay: 1.1 },
  ];
  for (const p of partials) {
    const start = now;
    const end = start + p.decay;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(p.gain, start + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, end);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, start);

    osc.connect(env);
    env.connect(bus);
    osc.start(start);
    osc.stop(end + 0.05);
    activeNodes.push(osc, env);
  }
  return 2300;
}

/** 4. Energetic Pulse — upbeat rhythmic synth arpeggio */
function playEnergeticPulse(ctx: AudioContext, bus: GainNode): number {
  const now = ctx.currentTime;
  const steps = [
    { offset: 0.0, freq: 659.25 },
    { offset: 0.14, freq: 880.0 },
    { offset: 0.28, freq: 1046.5 },
    { offset: 0.42, freq: 880.0 },
    { offset: 0.56, freq: 1318.51 },
  ];
  for (const s of steps) {
    const start = now + s.offset;
    const end = start + 0.12;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.85, start + 0.01);
    env.gain.exponentialRampToValueAtTime(0.001, end);

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(s.freq, start);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2800, start);

    osc.connect(filter);
    filter.connect(env);
    env.connect(bus);

    osc.start(start);
    osc.stop(end + 0.02);
    activeNodes.push(osc, filter, env);
  }
  return 1020;
}

/** 5. Urgent Radar Beep — sharp high-contrast sonar radar pings */
function playUrgentRadar(ctx: AudioContext, bus: GainNode): number {
  const now = ctx.currentTime;
  const pings = [
    { offset: 0.0, f1: 1567.98, f2: 1975.53 },
    { offset: 0.19, f1: 1567.98, f2: 2093.0 },
    { offset: 0.46, f1: 1760.0, f2: 2349.32 },
  ];
  for (const p of pings) {
    const start = now + p.offset;
    const end = start + 0.15;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, start);
    env.gain.linearRampToValueAtTime(0.95, start + 0.006);
    env.gain.setValueAtTime(0.9, end - 0.02);
    env.gain.exponentialRampToValueAtTime(0.001, end);

    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(p.f1, start);
    osc.frequency.linearRampToValueAtTime(p.f2, end);

    osc.connect(env);
    env.connect(bus);
    osc.start(start);
    osc.stop(end + 0.02);
    activeNodes.push(osc, env);
  }
  return 980;
}

function playBuiltinCycle(
  ctx: AudioContext,
  key: BuiltinRingtoneKey,
  volume: number
): number {
  const isLoudAlert = key === 'digital' || key === 'radar' || key === 'pulse';
  const bus = createMasterBus(ctx, volume, isLoudAlert ? 1.15 : 0.95);
  switch (key) {
    case 'chime':
      return playMorningChime(ctx, bus);
    case 'zen':
      return playSoftZenBell(ctx, bus);
    case 'pulse':
      return playEnergeticPulse(ctx, bus);
    case 'radar':
      return playUrgentRadar(ctx, bus);
    case 'digital':
    default:
      return playClassicDigital(ctx, bus);
  }
}

export interface PlayRingtoneOptions {
  ringtoneId: string;
  taskTitle?: string;
  taskTime?: string;
  volume?: number;
  loop?: boolean;
  maxDurationMs?: number;
  onEnded?: () => void;
}

/**
 * Play either a built-in Web Audio ringtone ("builtin:<key>") or a custom IndexedDB Blob ("custom:<id>").
 */
export async function startRingtonePlayback(
  options: PlayRingtoneOptions
): Promise<boolean> {
  const {
    ringtoneId,
    taskTitle = 'DayGrid Alarm',
    taskTime = '',
    volume = 1.0,
    loop = true,
    maxDurationMs = 120_000,
    onEnded,
  } = options;

  stopLoudAlarm();

  // Route the 3 loud built-in Web Audio alarm tones directly through BrowserAlarmEngine
  if (
    ringtoneId === 'builtin:digital' ||
    ringtoneId === 'builtin:double-beep' ||
    ringtoneId === 'builtin:siren'
  ) {
    return AlarmEngine.startAlarm(taskTitle, taskTime, {
      toneId: mapRingtoneIdToLoudTone(ringtoneId),
      volume,
      loop,
      maxDurationMs,
      onEnded,
    });
  }

  // Handle custom uploaded audio stored in IndexedDB
  if (ringtoneId.startsWith('custom:')) {
    try {
      const record = await getCustomRingtone(ringtoneId);
      if (record && record.blob) {
        const objectUrl = URL.createObjectURL(record.blob);
        activeObjectUrl = objectUrl;
        const audio = new Audio(objectUrl);
        audio.volume = Math.min(1, Math.max(0.2, volume));
        audio.loop = loop;
        activeHtmlAudio = audio;
        ringing = true;

        audio.onended = () => {
          if (!loop) {
            stopLoudAlarm();
            onEnded?.();
          }
        };

        await audio.play();

        if (maxDurationMs > 0) {
          autoStopTimer = window.setTimeout(() => {
            stopLoudAlarm();
            onEnded?.();
          }, maxDurationMs);
        }
        return true;
      }
    } catch {
      // Fall back cleanly to Classic Digital Alarm if custom audio fails or was deleted
      stopLoudAlarm();
    }
  }

  // Handle 5 built-in Web Audio API ringtones
  const builtinKey = (
    ringtoneId.startsWith('builtin:') ? ringtoneId.slice('builtin:'.length) : 'digital'
  ) as BuiltinRingtoneKey;

  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    ringing = true;
    const cycleMs = playBuiltinCycle(ctx, builtinKey, volume);

    if (loop) {
      alarmLoopTimer = window.setInterval(() => {
        if (!ringing || !sharedCtx) return;
        if (sharedCtx.state === 'suspended') {
          void sharedCtx.resume();
        }
        playBuiltinCycle(sharedCtx, builtinKey, volume);
      }, cycleMs);

      if (maxDurationMs > 0) {
        autoStopTimer = window.setTimeout(() => {
          stopLoudAlarm();
          onEnded?.();
        }, maxDurationMs);
      }
    } else {
      autoStopTimer = window.setTimeout(() => {
        stopLoudAlarm();
        onEnded?.();
      }, cycleMs + 120);
    }

    return true;
  } catch {
    ringing = false;
    return false;
  }
}

export function stopLoudAlarm(): void {
  AlarmEngine.stopAlarm();
  ringing = false;

  if (alarmLoopTimer !== null) {
    window.clearInterval(alarmLoopTimer);
    alarmLoopTimer = null;
  }
  if (autoStopTimer !== null) {
    window.clearTimeout(autoStopTimer);
    autoStopTimer = null;
  }

  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
      activeHtmlAudio.src = '';
    } catch {
      // Ignore cleanup errors
    }
    activeHtmlAudio = null;
  }

  if (activeObjectUrl) {
    try {
      URL.revokeObjectURL(activeObjectUrl);
    } catch {
      // Ignore
    }
    activeObjectUrl = null;
  }

  for (const node of activeNodes) {
    try {
      if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
        (node as OscillatorNode).stop();
      }
      node.disconnect();
    } catch {
      // Already stopped
    }
  }
  activeNodes = [];
}

export function isAlarmRinging(): boolean {
  return ringing || AlarmEngine.isRinging();
}
