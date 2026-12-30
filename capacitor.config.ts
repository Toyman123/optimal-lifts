import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.troygoetz.optimallifts',
  appName: 'Optimal Lifts',
  webDir: 'dist',
  backgroundColor: '#e8dbc0',
  ios: { contentInset: 'never', scheme: 'OptimalLifts' },
  // Apple's on-device model needs iOS 26, and only newer Swift tools know that version.
  experimental: { ios: { spm: { swiftToolsVersion: '6.2' } } },
  plugins: { LocalNotifications: { presentationOptions: ['sound', 'banner'] } },
}
export default config
