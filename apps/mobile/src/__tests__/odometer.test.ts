import React from 'react';
import { buildOdometerColumns } from '../utils/odometer';

let mockPendingCallback: ((finished: boolean) => void) | null = null;

jest.mock('../components/HitherText', () => {
  const React = require('react');
  const MockText = ({ children, ...props }: any) => React.createElement('Text', props, children);
  return { __esModule: true, HitherText: MockText, default: MockText };
});

jest.mock('react-native', () => ({
  StyleSheet: {
    absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
    create: <T,>(styles: T) => styles,
    flatten: (style: unknown) => {
      if (!style) return {};
      if (Array.isArray(style)) return Object.assign({}, ...style.filter(Boolean));
      return style;
    },
  },
  Text: 'Text',
  View: 'View',
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: { out: (fn: unknown) => fn, cubic: 'cubic' },
  cancelAnimation: jest.fn(),
  runOnJS: (fn: (...args: unknown[]) => void) => (...args: unknown[]) => fn(...args),
  useAnimatedStyle: (fn: () => unknown) => fn(),
  useSharedValue: (initial: unknown) => {
    const ref = require('react').useRef(null);
    if (!ref.current) ref.current = { value: initial, set(next: unknown) { this.value = next; } };
    return ref.current;
  },
  withTiming: (toValue: unknown, _config: unknown, callback?: (finished: boolean) => void) => {
    mockPendingCallback = callback ?? null;
    return toValue;
  },
}));

import { OdometerText } from '../components/OdometerText';

const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('buildOdometerColumns', () => {
  it('rolls downward on countdown and aligns digits by place value', () => {
    const cols = buildOdometerColumns('30', '26');
    expect(cols).toEqual([
      { key: 'p1', reel: ['3', '2'], direction: -1 },
      { key: 'p0', reel: ['0', '9', '8', '7', '6'], direction: -1 },
    ]);
  });

  it('rolls upward on count-up and slides in a new higher-order digit', () => {
    const cols = buildOdometerColumns('9', '12');
    expect(cols).toEqual([
      { key: 'p1', reel: [' ', '1'], direction: 1 },
      { key: 'p0', reel: ['9', '0', '1', '2'], direction: 1 },
    ]);
  });

  it('caps large digit jumps to a crisp bounded reel ending on the target', () => {
    const cols = buildOdometerColumns('26', '9');
    expect(cols).toHaveLength(1);
    expect(cols[0].direction).toBe(-1);
    expect(cols[0].reel[0]).toBe('6');
    expect(cols[0].reel[cols[0].reel.length - 1]).toBe('9');
    expect(cols[0].reel.length).toBeLessThanOrEqual(5);
  });

  it('keeps static separators in clock strings while rolling changed digits', () => {
    const cols = buildOdometerColumns('15:17', '15:18');
    expect(cols.map(c => c.reel)).toEqual([['1'], ['5'], [':'], ['1'], ['7', '8']]);
  });

  it('returns empty array for empty target', () => {
    expect(buildOdometerColumns('5', '')).toEqual([]);
  });
});

describe('OdometerText', () => {
  beforeEach(() => {
    mockPendingCallback = null;
  });

  const findHost = (tree: any) =>
    tree.root.find((node: any) => typeof node.type === 'string' && node.props.testID === 'eta');

  it('renders plain text on mount, rolls on change, and settles back to plain text', async () => {
    let tree: any;
    await act(async () => {
      tree = create(React.createElement(OdometerText, {
        value: '30', testID: 'eta', style: { fontSize: 70, lineHeight: 91, marginVertical: -17.5 },
      }));
    });
    expect(findHost(tree).type).toBe('Text');

    await act(async () => {
      tree.update(React.createElement(OdometerText, {
        value: '26', testID: 'eta', style: { fontSize: 70, lineHeight: 91, marginVertical: -17.5 },
      }));
    });
    expect(findHost(tree).type).toBe('View');
    expect(tree.root.findAllByType('AnimatedView').length).toBe(2);

    await act(async () => {
      mockPendingCallback?.(true);
    });
    const settled = findHost(tree);
    expect(settled.type).toBe('Text');
    expect(settled.props.children).toBe('26');
    await act(async () => { tree.unmount(); });
  });

  it('skips rolling animation under Reduce Motion', async () => {
    let tree: any;
    await act(async () => {
      tree = create(React.createElement(OdometerText, { value: '30', testID: 'eta', reduceMotion: true }));
    });
    await act(async () => {
      tree.update(React.createElement(OdometerText, { value: '26', testID: 'eta', reduceMotion: true }));
    });
    expect(findHost(tree).type).toBe('Text');
    expect(findHost(tree).props.children).toBe('26');
    await act(async () => { tree.unmount(); });
  });
});
