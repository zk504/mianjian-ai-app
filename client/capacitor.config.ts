import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.mianjian.ai',
  appName: '面见 AI',
  webDir: 'dist',
  server: {
    androidScheme: 'http'
  }
};

export default config;
