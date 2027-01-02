import { execFileSync } from 'node:child_process';
import path from 'node:path';

const fixtures = [
  { name: 'a direct linkIdentity call', file: 'src/state/Fixture.ts', rejected: true,
    code: "supabase.auth.linkIdentity({ provider: 'google', token });" },
  { name: 'a direct signInWithIdToken call', file: 'src/state/Fixture.ts', rejected: true,
    code: "supabase.auth.signInWithIdToken({ provider: 'google', token });" },
  { name: 'a computed provider call', file: 'src/state/Fixture.ts', rejected: true,
    code: "supabase.auth['linkIdentity']({ provider: 'google', token });" },
  { name: 'a destructured provider call', file: 'src/state/Fixture.ts', rejected: true,
    code: 'const { linkIdentity } = supabase.auth;' },
  { name: 'an Apple request outside the provider module', file: 'src/screens/Fixture.tsx', rejected: true,
    code: 'AppleAuthentication.signInAsync({});' },
  { name: 'a named Apple signInAsync import outside the provider module', file: 'src/screens/Fixture.tsx', rejected: true,
    code: "import { signInAsync } from 'expo-apple-authentication'; void signInAsync;" },
  { name: 'an Apple availability check outside the provider module', file: 'src/screens/Fixture.tsx', rejected: false,
    code: "import * as AppleAuthentication from 'expo-apple-authentication'; void AppleAuthentication.isAvailableAsync();" },
  { name: 'a Google Sign-In import outside the iOS adapter', file: 'src/screens/Fixture.tsx', rejected: true, rule: 'no-restricted-imports',
    code: "import { GoogleSignin } from '@react-native-google-signin/google-signin'; void GoogleSignin;" },
  { name: 'a Google Sign-In require outside the iOS adapter', file: 'src/screens/Fixture.tsx', rejected: true,
    code: "const mod = require('@react-native-google-signin/google-signin'); void mod;" },
  { name: 'a Google Sign-In require inside the iOS adapter', file: 'src/state/googleSignIn.ios.ts', rejected: false,
    code: "const mod = require('@react-native-google-signin/google-signin'); void mod;" },
  { name: 'a provider call in a glass owner', file: 'src/components/SwiftUIGlassSurface.tsx', rejected: true,
    code: 'supabase.auth.linkIdentity({});' },
  { name: 'the provider module', file: 'src/auth/identityProviders.ts', rejected: false,
    code: 'supabase.auth.linkIdentity(request); AppleAuthentication.signInAsync({});' },
  { name: 'glass in the provider module', file: 'src/auth/identityProviders.ts', rejected: true,
    code: "glassEffect({ glass: { variant: 'regular' } });" },
  { name: 'the generic auth message in a screen', file: 'src/screens/Fixture.tsx', rejected: true,
    code: "setError(t('login.authUnavailable'));" },
  { name: 'the generic auth message in the error table', file: 'src/auth/errorCodes.ts', rejected: false,
    code: "const UNAVAILABLE = 'login.authUnavailable';" },
  { name: 'a key cast to TranslationKey', file: 'src/screens/Fixture.tsx', rejected: true,
    code: 'const key = `tour.${id}` as TranslationKey;' },
  { name: 'a key cast to never', file: 'src/screens/Fixture.tsx', rejected: true,
    code: 't(mascot.nameKey as never);' },
  { name: 'a cast interpolation value', file: 'src/screens/Fixture.tsx', rejected: false,
    code: "t('coordination.outcome', params as Params);" },
  { name: 'a const-narrowed template key', file: 'src/screens/Fixture.tsx', rejected: false,
    code: 't(`command.${type}` as const);' },
  { name: 'a checked key', file: 'src/screens/Fixture.tsx', rejected: false,
    code: 't(isTranslationKey(key) ? key : fallback);' },
];

describe('auth and translation lint', () => {
  let results: { ruleId: string; fatal?: boolean }[][];

  beforeAll(() => {
    const script = `
      const { ESLint } = require('eslint');
      (async () => {
        const eslint = new ESLint();
        const results = [];
        for (const { code, file } of JSON.parse(require('node:fs').readFileSync(0, 'utf8'))) {
          results.push((await eslint.lintText(code, { filePath: file }))[0].messages);
        }
        process.stdout.write(JSON.stringify(results));
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    results = JSON.parse(execFileSync(process.execPath, ['-e', script], {
      cwd: path.resolve(__dirname, '../..'), input: JSON.stringify(fixtures), encoding: 'utf8',
    }));
  }, 30000);

  it.each(fixtures.map((fixture, index) => ({ ...fixture, index })))('$name', ({ rejected, rule = 'no-restricted-syntax', index }) => {
    expect(results[index].some(message => message.fatal)).toBe(false);
    expect(results[index].some(message => message.ruleId === rule)).toBe(rejected);
  });
});
