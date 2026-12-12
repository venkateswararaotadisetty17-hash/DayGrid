export interface PlayRingtoneOptions {
  onAutoStop?: () => void;
  maxDurationMs?: number;
  isPreview?: boolean;
}

export declare class AlarmAudioEngine {
  audioCtx: AudioContext | null;
  alarmIntervalId: ReturnType<typeof setInterval> | null;
  autoStopTimeoutId: ReturnType<typeof setTimeout> | null;
  customAudioEl: HTMLAudioElement | null;
  customObjectUrl: string | null;
  isRinging: boolean;
  volume: number;
  constructor();
  setVolume(volume: number): void;
  unlock(): void;
  startLoudAlarm(onAutoStop?: () => void, maxDurationMs?: number): void;
  playGentleChime(onAutoStop?: () => void, repeat?: boolean, maxDurationMs?: number): void;
  startClassicBell(onAutoStop?: () => void, maxDurationMs?: number): void;
  startUrgentSiren(onAutoStop?: () => void, maxDurationMs?: number): void;
  startMorningMelody(onAutoStop?: () => void, maxDurationMs?: number): void;
  startRadarPing(onAutoStop?: () => void, maxDurationMs?: number): void;
  startRetroArcade(onAutoStop?: () => void, maxDurationMs?: number): void;
  startSoftZen(onAutoStop?: () => void, maxDurationMs?: number): void;
  startCustomRingtone(
    ringtoneId: string,
    onAutoStop?: () => void,
    maxDurationMs?: number
  ): Promise<void>;
  playRingtone(ringtoneId?: string, options?: PlayRingtoneOptions): Promise<void>;
  stop(): void;
}
