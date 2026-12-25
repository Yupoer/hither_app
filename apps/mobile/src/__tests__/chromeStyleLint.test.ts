import { execFileSync } from 'node:child_process';
import path from 'node:path';

const GLASS = 'hither/no-fading-glass';
const ONE_GLASS = 'no-restricted-syntax';
const SHADOW = 'hither/no-square-shadow';
const fixtures = [
  { name: 'glass inside an entering fade', rule: GLASS, rejected: true,
    code: 'const A = () => <Reanimated.View entering={FadeIn}><D6Surface /></Reanimated.View>;' },
  { name: 'glass inside a fading MotionView', rule: GLASS, rejected: true,
    code: 'const A = () => <MotionView enter="fade"><SheetHeaderAction /></MotionView>;' },
  { name: 'glass inside an animated opacity', rule: GLASS, rejected: true,
    code: 'const A = () => { const s = useAnimatedStyle(() => ({ opacity: p.get() })); return <V style={[x, s]}><SwiftUIGlassSurface /></V>; };' },
  { name: 'glass behind a same-file component', rule: GLASS, rejected: true,
    code: 'function Capsule() { return <MapRecenterControl />; } const A = () => <V entering={FadeIn}><Capsule /></V>;' },
  { name: 'glass behind an imported component', rule: GLASS, rejected: true,
    code: "import D6RouteMenu from './D6RouteMenu'; const A = () => <MotionView enter=\"fade\"><D6RouteMenu /></MotionView>;" },
  { name: 'glass inside a fading modal', rule: GLASS, rejected: true,
    code: 'const A = () => <Modal animationType="fade"><SwiftUIGlassSurface /></Modal>;' },
  { name: 'every screen inside an entering fade', rule: GLASS, rejected: true,
    code: 'const A = () => <MotionView enter="fade"><NavigationContainer><RootNavigator /></NavigationContainer></MotionView>;' },
  { name: 'glass that slides', rule: GLASS, rejected: false,
    code: 'const A = () => { const s = useAnimatedStyle(() => ({ transform: [{ translateX: p.get() }] })); return <V style={s}><D6Surface /></V>; };' },
  { name: 'content fading above glass', rule: GLASS, rejected: false,
    code: 'const A = () => <V><D6Surface /><V entering={FadeIn}><Icon /></V></V>;' },
  { name: 'a second glass background', rule: ONE_GLASS, rejected: true,
    code: 'const A = () => <liquidGlass.GlassView glassStyle="regular" />;' },
  { name: 'a pane surface with its own colours', rule: ONE_GLASS, rejected: true,
    code: 'const A = () => <NativeD6SurfaceView colors={colors} />;' },
  { name: 'tinted glass', rule: ONE_GLASS, rejected: true,
    code: "glassEffect({ glass: { variant: 'regular', interactive: true, tint: '#4B5362' } });" },
  { name: 'a hand-written glass background', rule: ONE_GLASS, rejected: true,
    code: "glassEffect({ glass: { variant: 'regular', interactive: false } });" },
  { name: 'a glass button', rule: ONE_GLASS, rejected: false,
    code: "glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' });" },
  { name: 'a shadow with square corners', rule: SHADOW, rejected: true,
    code: "const styles = StyleSheet.create({ a: { boxShadow: '0 5px 18px #000' } });" },
  { name: 'a shadow that follows its radius', rule: SHADOW, rejected: false,
    code: "const styles = StyleSheet.create({ a: { borderRadius: 28, boxShadow: '0 5px 18px #000' } });" },
];

describe('chrome style lint', () => {
  let results: { ruleId: string; fatal?: boolean }[][];

  beforeAll(() => {
    const script = `
      const { ESLint } = require('eslint');
      (async () => {
        const eslint = new ESLint();
        const results = [];
        for (const { code } of JSON.parse(require('node:fs').readFileSync(0, 'utf8'))) {
          results.push((await eslint.lintText(code, { filePath: 'src/components/ChromeFixture.tsx' }))[0].messages);
        }
        process.stdout.write(JSON.stringify(results));
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    results = JSON.parse(execFileSync(process.execPath, ['-e', script], {
      cwd: path.resolve(__dirname, '../..'), input: JSON.stringify(fixtures), encoding: 'utf8',
    }));
  }, 30000);

  it.each(fixtures.map((fixture, index) => ({ ...fixture, index })))('$name', ({ rule, rejected, index }) => {
    expect(results[index].some(message => message.fatal)).toBe(false);
    expect(results[index].some(message => message.ruleId === rule)).toBe(rejected);
  });
});
