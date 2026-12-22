import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import AddPlaceChoice, { AddPlaceChoiceMenu } from '../screens/MapScreen/components/D6AddPlaceChoice';

jest.mock('react-native', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    Keyboard: { dismiss: jest.fn() },
    ScrollView: 'ScrollView',
    View: 'View',
    Pressable: (props: Record<string, unknown>) => createElement('Pressable', props),
    processColor: (value: unknown) => value,
    StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1, absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
  };
});

jest.mock('@expo/vector-icons', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { Ionicons: (props: Record<string, unknown>) => createElement('Icon', props) };
});

jest.mock('../components/HitherText', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { HitherText: (props: Record<string, unknown>) => createElement('Text', props) };
});

jest.mock('../components/MotionPressable', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { __esModule: true, default: (props: Record<string, unknown>) => createElement('Pressable', props) };
});

jest.mock('../components/MotionView', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { MotionView: (props: Record<string, unknown>) => createElement('MotionView', props) };
});

jest.mock('../components/SwiftUIGlassSurface', () => ({
  __esModule: true,
  default: 'SwiftUIGlassSurface',
}));

jest.mock('../native/d6Pane', () => ({
  NativeD6SurfaceView: 'NativeD6SurfaceView',
}));

jest.mock('../state/PreferencesContext', () => {
  const { themes } = jest.requireActual<typeof import('../theme')>('../theme');
  return { useTheme: () => ({ colors: themes.night, themeName: 'night' }) };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function flatStyle(node: ReactTestInstance): Record<string, unknown> {
  return Object.assign({}, ...[node.props.style].flat(Infinity).filter(Boolean));
}

function findHost(root: ReactTestInstance, testID: string): ReactTestInstance {
  return root.find(node => typeof node.type === 'string' && node.props.testID === testID);
}

describe('D6AddPlaceChoice', () => {
  it('renders a right-aligned Liquid Glass menu with trailing checkmarks and no row dividers', async () => {
    const onSelect = jest.fn();
    const onClose = jest.fn();
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(React.createElement(AddPlaceChoiceMenu, {
        testID: 'd6-place-day',
        onClose,
        anchor: 'top',
        insetRight: 16,
        offset: 180,
        options: [
          { testID: 'd6-place-day-1', label: '12/13 週日', description: '第 1 天', selected: true, onPress: onSelect },
          { testID: 'd6-place-day-2', label: '12/14 週一', description: '第 2 天', selected: false, onPress: onSelect },
        ],
      }));
    });
    try {
      const wrap = findHost(tree.root, 'd6-place-day-menu');
      expect(flatStyle(wrap)).toMatchObject({ position: 'absolute', right: 16, top: 180 });
      expect(flatStyle(wrap).left).toBeUndefined();

      // Liquid Glass surface must sit outside any opacity-0 MotionView ancestor so iOS 26 keeps blur active.
      const surface = tree.root.findByType('NativeD6SurfaceView' as never);
      expect(surface.parent?.type).toBe('View');

      const selectedRow = findHost(tree.root, 'd6-place-day-1');
      const rowChildren = selectedRow.children as ReactTestInstance[];
      expect(rowChildren).toHaveLength(2);
      const [textColumn, markColumn] = rowChildren;
      expect(textColumn.findAllByType('Icon' as never)).toHaveLength(0);
      const checkmark = markColumn.findByType('Icon' as never);
      expect(checkmark.props.name).toBe('checkmark');
      expect(flatStyle(markColumn).alignItems).toBe('flex-end');

      const unselectedRow = findHost(tree.root, 'd6-place-day-2');
      expect(unselectedRow.findAllByType('Icon' as never)).toHaveLength(0);
      expect(flatStyle(unselectedRow).borderTopWidth).toBeUndefined();

      await act(async () => { selectedRow.props.onPress(); });
      expect(onSelect).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });

  it('toggles when pressing the choice trigger row', async () => {
    const onToggle = jest.fn();
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(React.createElement(AddPlaceChoice, {
        label: '行程日期',
        value: '12/13 週日',
        testID: 'd6-place-day',
        expanded: false,
        onToggle,
        options: [{ testID: 'd6-place-day-1', label: '12/13 週日', selected: true, onPress: jest.fn() }],
      }));
    });
    try {
      const trigger = findHost(tree.root, 'd6-place-day');
      await act(async () => { trigger.props.onPress(); });
      expect(onToggle).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { tree.unmount(); });
    }
  });
});
