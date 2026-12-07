import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.chronotask.app',
  appName: 'KronoTask',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      '*.firebaseapp.com',
      '*.googleapis.com',
      '*.google.com',
      'accounts.google.com',
      '*.googleusercontent.com',
    ],
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_kronotask',
      iconColor: '#2563eb',
    },
    GoogleAuth: {
      scopes: ['profile', 'email'],
      forceCodeForRefreshToken: false,
    },
  },
};

export default config;
