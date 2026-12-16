import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'site.daygrid.app',
  appName: 'DayGrid',
  webDir: 'dist',
  plugins: {
    LocalNotifications: {
      iconColor: '#2563EB',
      sound: 'daygrid_bell_chime.wav',
    },
  },
};

export default config;
