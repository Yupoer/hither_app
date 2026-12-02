import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MotionFill, MotionView } from '../components/MotionView';

jest.unmock('../components/MotionView');

type Recorded = { preset: string; calls: [string, unknown][] };
const mockTiming = jest.fn((value: unknown, _config: unknown) => value);
jest.mock('react-native-reanimated', () => {
  const builder = (preset: string) => {
    const record = (recorded: Recorded): unknown => new Proxy(recorded, {
      get: (target, key) => key in target ? target[key as keyof Recorded]
        : (value: unknown) => record({ preset, calls: [...target.calls, [String(key), value]] }),
    });
    return record({ preset, calls: [] });
  };
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    Easing: { bezier: (...points: number[]) => ({ bezier: points }) },
    ReduceMotion: { System: 'system' },
    FadeIn: builder('FadeIn'),
    FadeOut: builder('FadeOut'),
    FadeInUp: builder('FadeInUp'),
    FadeInDown: builder('FadeInDown'),
    FadeInLeft: builder('FadeInLeft'),
    FadeInRight: builder('FadeInRight'),
    LinearTransition: builder('LinearTransition'),
    LayoutAnimationConfig: ({ children }: { children: React.ReactNode }) => children,
    useAnimatedStyle: (callback: () => unknown) => callback(),
    withTiming: (value: unknown, config: unknown) => mockTiming(value, config),
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(element: React.ReactElement) {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(element); });
  return tree.root.find(node => String(node.type) === 'AnimatedView').props;
}

function calls(animation: unknown) {
  return Object.fromEntries((animation as Recorded).calls);
}

it('maps each named motion to a timed, system reduce-motion preset', async () => {
  const props = await render(React.createElement(MotionView, { enter: 'rise', exit: 'fade', layout: true, testID: 'row' }));
  expect(props.testID).toBe('row');
  expect((props.entering as Recorded).preset).toBe('FadeInUp');
  expect(calls(props.entering)).toMatchObject({ duration: 220, reduceMotion: 'system', withInitialValues: { transform: [{ translateY: 8 }] } });
  expect((props.exiting as Recorded).preset).toBe('FadeOut');
  expect(calls(props.exiting)).toMatchObject({ duration: 160, reduceMotion: 'system' });
  expect((props.layout as Recorded).preset).toBe('LinearTransition');
  expect(calls(props.layout)).toMatchObject({ duration: 220, reduceMotion: 'system' });
  for (const animation of [props.entering, props.exiting, props.layout]) expect(calls(animation)).not.toHaveProperty('springify');
});

it('slides steps in from the side they were navigated toward', async () => {
  const forward = await render(React.createElement(MotionView, { enter: 'forward' }));
  const back = await render(React.createElement(MotionView, { enter: 'back' }));
  expect(calls(forward.entering).withInitialValues).toEqual({ transform: [{ translateX: 16 }] });
  expect(calls(back.entering).withInitialValues).toEqual({ transform: [{ translateX: -16 }] });
});

it('drops banners in from above and pops badges from slightly smaller without overshoot', async () => {
  const drop = await render(React.createElement(MotionView, { enter: 'drop' }));
  expect((drop.entering as Recorded).preset).toBe('FadeInDown');
  expect(calls(drop.entering)).toMatchObject({ duration: 220, reduceMotion: 'system', withInitialValues: { transform: [{ translateY: -8 }] } });
  mockTiming.mockClear();
  const pop = await render(React.createElement(MotionView, { enter: 'pop' }));
  const frame = (pop.entering as () => { initialValues: unknown; animations: unknown })();
  expect(frame.initialValues).toEqual({ opacity: 0, transform: [{ scale: 0.85 }] });
  expect(frame.animations).toEqual({ opacity: 1, transform: [{ scale: 1 }] });
  expect(mockTiming).toHaveBeenCalledWith(1, expect.objectContaining({ duration: 180, reduceMotion: 'system' }));
});

it('leaves mount, unmount and layout changes instant unless asked', async () => {
  const props = await render(React.createElement(MotionView, {}));
  expect(props.entering).toBeUndefined();
  expect(props.exiting).toBeUndefined();
  expect(props.layout).toBeUndefined();
});

it('eases progress fills to a clamped percentage', async () => {
  mockTiming.mockClear();
  const props = await render(React.createElement(MotionFill, { fraction: 1.4 }));
  expect(props.style[1]).toEqual({ width: '100%' });
  expect(mockTiming).toHaveBeenCalledWith('100%', expect.objectContaining({ duration: 220, reduceMotion: 'system' }));
});
