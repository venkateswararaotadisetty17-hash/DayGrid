export interface PlayRingtoneOptions {
  onAutoStop?: () => void;
  onBlockedChange?: (blocked: boolean) => void;
  maxDurationMs?: number;
  isPreview?: boolean;
}

export declare class AlarmAudioEngine {
  readonly isRinging: boolean;
  readonly isUnlocked: boolean;
  readonly isAudioBlocked: boolean;
  readonly volume: number;
  constructor();
  setVolume(volume: number): void;
  unlock(): Promise<boolean>;
  subscribeBlockedState(listener: (blocked: boolean) => void): () => void;
  startLoudAlarm(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  playGentleChime(onAutoStop?: () => void, repeat?: boolean, maxDurationMs?: number): Promise<boolean>;
  startClassicBell(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  startUrgentSiren(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  startMorningMelody(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  startRadarPing(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  startRetroArcade(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  startSoftZen(onAutoStop?: () => void, maxDurationMs?: number): Promise<boolean>;
  startCustomRingtone(
    ringtoneId: string,
    onAutoStop?: () => void,
    maxDurationMs?: number
  ): Promise<boolean>;
  playRingtone(ringtoneId?: string, options?: PlayRingtoneOptions): Promise<boolean>;
  stop(): void;
}
