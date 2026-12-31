import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'hk.personal.buseta',
  appName: '巴士到站',
  webDir: 'dist',
  android: {
    backgroundColor: '#090d16',
    allowMixedContent: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#090d16',
    },
  },
};

export default config;
