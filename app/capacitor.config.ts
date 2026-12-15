import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.gediag.scanner',
  appName: 'GE Diagnostic Scanner',
  webDir: 'dist',
  plugins: {
    BluetoothLe: {
      displayStrings: {
        scanning: 'Scanning for GE-Scanner...',
        cancel: 'Cancel',
        availableDevices: 'Available GE Scanners',
        noDeviceFound: 'No GE-Scanner found',
      },
    },
  },
};

export default config;
