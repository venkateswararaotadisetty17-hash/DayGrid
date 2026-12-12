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

export interface StartAlarmOptions {
  toneId?: LoudAlarmToneId;
  ringtoneId?: string;
  volume?: number;
  loop?: boolean;
  maxDurationMs?: number;
  onEnded?: () => void;
}

export interface AlarmEngineApi {
  isAudioUnlocked(): boolean;
  unlockAudio(): Promise<boolean>;
  unlockAudioWithChime(): Promise<boolean>;
  attachGlobalUnlock(): () => void;
  startAlarm(
    taskTitle?: string,
    taskTime?: string,
    options?: StartAlarmOptions
  ): Promise<boolean>;
  previewAlarm(
    toneOrRingtoneId?: LoudAlarmToneId | string,
    volume?: number
  ): Promise<boolean>;
  playPreviewBeep(
    toneOrRingtoneId?: LoudAlarmToneId | string,
    volume?: number
  ): Promise<boolean>;
  stopAlarm(): void;
  isAlarmRinging(): boolean;
  isRinging(): boolean;
  getCurrentAlarmInfo(): { taskTitle: string; taskTime: string };
}

import * as rawEngine from './alarmAudio.js';

export const BROWSER_ALARM_TONE_STORAGE_KEY: string =
  rawEngine.BROWSER_ALARM_TONE_STORAGE_KEY;
export const ALARM_TONE_STORAGE_KEY: string = rawEngine.ALARM_TONE_STORAGE_KEY;
export const LOUD_ALARM_TONE_STORAGE_KEY: string =
  rawEngine.LOUD_ALARM_TONE_STORAGE_KEY;
export const LOUD_ALARM_TONES: readonly LoudAlarmToneMeta[] =
  rawEngine.LOUD_ALARM_TONES as readonly LoudAlarmToneMeta[];

export const getSelectedLoudTone = (): LoudAlarmToneId =>
  rawEngine.getSelectedLoudTone() as LoudAlarmToneId;

export const setSelectedLoudTone = (toneId: LoudAlarmToneId): void =>
  rawEngine.setSelectedLoudTone(toneId);

export const mapRingtoneIdToLoudTone = (ringtoneId?: string): LoudAlarmToneId =>
  rawEngine.mapRingtoneIdToLoudTone(ringtoneId) as LoudAlarmToneId;

export const mapLoudToneToRingtoneId = (toneId: LoudAlarmToneId): string =>
  rawEngine.mapLoudToneToRingtoneId(toneId);

export const BrowserAlarmEngine: AlarmEngineApi =
  rawEngine.BrowserAlarmEngine as AlarmEngineApi;
export const AlarmEngine: AlarmEngineApi = BrowserAlarmEngine;

export const unlockAlarmAudio = (): Promise<boolean> =>
  rawEngine.unlockAlarmAudio();

export const unlockAudio = (): Promise<boolean> => rawEngine.unlockAudio();

export const unlockAudioWithChime = (): Promise<boolean> =>
  rawEngine.unlockAudioWithChime();

export const playConfirmationTone = (): Promise<boolean> =>
  rawEngine.playConfirmationTone();

export const startLoudSiren = (
  taskTitle?: string,
  taskTime?: string,
  options?: StartAlarmOptions
): Promise<boolean> => rawEngine.startLoudSiren(taskTitle, taskTime, options);

export const stopLoudSiren = (): void => rawEngine.stopLoudSiren();

export const isAlarmRinging = (): boolean => rawEngine.isAlarmRinging();
