import { alarmAudio } from '../utils/alarmAudio';

/**
 * Compatibility wrapper delegating to the singleton `alarmAudio` controller.
 */
export class AlarmAudioEngine {
  get isRinging() {
    return alarmAudio.isRinging;
  }

  get isUnlocked() {
    return alarmAudio.isUnlocked;
  }

  get isAudioBlocked() {
    return alarmAudio.isAudioBlocked;
  }

  get volume() {
    return alarmAudio.volume;
  }

  setVolume(volume) {
    alarmAudio.setVolume(volume);
  }

  unlock() {
    return alarmAudio.unlock();
  }

  subscribeBlockedState(listener) {
    return alarmAudio.subscribeBlockedState(listener);
  }

  startCrystalBellChime(onAutoStop = () => {}, maxDurationMs = 180_000) {
    return alarmAudio.startCrystalBellChime(onAutoStop, maxDurationMs);
  }

  startLoudAlarm(onAutoStop = () => {}, maxDurationMs = 180_000) {
    return alarmAudio.startLoudAlarm(onAutoStop, maxDurationMs);
  }

  playGentleChime(onAutoStop = () => {}, repeat = false, maxDurationMs = 120_000) {
    return alarmAudio.playGentleChime(onAutoStop, repeat, maxDurationMs);
  }

  startClassicBell(onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startClassicBell(onAutoStop, maxDurationMs);
  }

  startUrgentSiren(onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startUrgentSiren(onAutoStop, maxDurationMs);
  }

  startMorningMelody(onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startMorningMelody(onAutoStop, maxDurationMs);
  }

  startRadarPing(onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startRadarPing(onAutoStop, maxDurationMs);
  }

  startRetroArcade(onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startRetroArcade(onAutoStop, maxDurationMs);
  }

  startSoftZen(onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startSoftZen(onAutoStop, maxDurationMs);
  }

  startCustomRingtone(ringtoneId, onAutoStop = () => {}, maxDurationMs = 120_000) {
    return alarmAudio.startCustomRingtone(ringtoneId, onAutoStop, maxDurationMs);
  }

  playRingtone(ringtoneId = 'CRYSTAL_BELL', options = {}) {
    return alarmAudio.playRingtone(ringtoneId, options);
  }

  stop() {
    alarmAudio.stop();
  }
}

export { alarmAudio };
