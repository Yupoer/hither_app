import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const appConfig = readFileSync(join(__dirname, '../../app.json'), 'utf8');

describe('Sign in with Apple capability', () => {
  it('enables the Expo Sign in with Apple capability', () => {
    const config = JSON.parse(appConfig);
    expect(config.expo.ios.usesAppleSignIn).toBe(true);
    expect(config.expo.plugins).toContain('expo-apple-authentication');
  });
});
