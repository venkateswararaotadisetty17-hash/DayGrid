import { AlarmAudioEngine } from './alarm-audio.js';

export type AlertSoundMode = 'LOUD_ALARM' | 'GENTLE_CHIME';

export interface NotificationTaskInput {
  id: string;
  dateKey: string;
  startTime: string;
  title: string;
  reason: string;
  completed: boolean;
}

export interface TriggeredTaskAlert {
  id: string;
  dateKey: string;
  startTime: string;
  title: string;
  reason: string;
  leadMinutes: number;
  stage?: 'pre_alarm' | 'exact_start';
  soundMode: AlertSoundMode;
  ringtoneId?: string;
  completed?: boolean;
  isTest?: boolean;
  fromPush?: boolean;
}

export interface NotificationManagerOptions {
  onAlertTriggered?: (alert: TriggeredTaskAlert) => void;
  onAlarmStopped?: () => void;
  onMarkDoneFromNotification?: (taskId: string, dateKey?: string) => void;
  onFocusTask?: (taskId: string, dateKey?: string) => void;
  onAudioBlockedChange?: (blocked: boolean) => void;
}

export declare function computeTriggerTimestamp(
  dateKey: string,
  startTime: string,
  leadMinutes?: number
): number | null;

export declare class NotificationManager {
  audio: AlarmAudioEngine;
  swRegistration: ServiceWorkerRegistration | null;
  enabled: boolean;
  nativeManaged: boolean;
  leadMinutes: number;
  ringAtExactStart: boolean;
  ringtoneId: string;
  soundMode: AlertSoundMode;
  tasks: NotificationTaskInput[];
  constructor(options?: NotificationManagerOptions);
  init(): Promise<void>;
  destroy(): void;
  requestPermissionAndEnable(): Promise<NotificationPermission | 'in-app-only'>;
  setConfig(config: {
    enabled?: boolean;
    leadMinutes?: number;
    ringAtExactStart?: boolean;
    soundMode?: AlertSoundMode;
    ringtoneId?: string;
    volume?: number;
  }): Promise<void>;
  previewRingtone(ringtoneId: string, onAutoStop?: () => void): Promise<boolean>;
  stopPreview(): void;
  syncTasks(rawTasks: NotificationTaskInput[]): Promise<void>;
  triggerTestAlarm(): void;
  triggerIncomingPushRing(incoming?: Partial<TriggeredTaskAlert>): void;
  stopAlarm(): void;
}
