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
      '*.supabase.co',
      '*.supabase.in',
      '*.onrender.com',
      'kings.qzz.io',
      '*.kings.qzz.io',
    ],
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_kronotask',
      iconColor: '#2563eb',
    },
    GoogleAuth: {
      scopes: ['profile', 'email'],
      serverClientId: '538842635367-fa6080shvmnsa74hq23jg8ljoait6i1l.apps.googleusercontent.com',
      clientId: '538842635367-fa6080shvmnsa74hq23jg8ljoait6i1l.apps.googleusercontent.com',
      androidClientId: '538842635367-fa6080shvmnsa74hq23jg8ljoait6i1l.apps.googleusercontent.com',
      forceCodeForRefreshToken: false,
    },
  },
};

export default config;
