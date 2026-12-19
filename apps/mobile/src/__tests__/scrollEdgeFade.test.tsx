import React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { ScrollEdgeFade } from '../components/ScrollEdgeFade';

jest.mock('@expo/ui/community/masked-view', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    MaskedView: ({ maskElement, children }: { maskElement: React.ReactNode; children: React.ReactNode }) =>
      createElement('MaskedView', null, createElement('Mask', null, maskElement), children),
  };
});
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));

const shared = (value: number) => ({ get: () => value }) as never;

function edgeHeights(offset: number, content: number, viewport: number) {
  const view = render(<ScrollEdgeFade scrollOffset={shared(offset)} contentHeight={shared(content)} viewportHeight={shared(viewport)}>
    {null}
  </ScrollEdgeFade>);
  const fades = view.UNSAFE_root.findAll(node => String(node.type) === 'View' && StyleSheet.flatten(node.props.style)?.flexShrink === 1)
    .map(node => StyleSheet.flatten(node.props.style).height);
  view.unmount();
  return fades;
}

describe('scroll edge fade', () => {
  it('fades nothing while the content fits', () => {
    expect(edgeHeights(0, 200, 300)).toEqual([0, 0]);
  });

  it('fades the bottom edge while more content remains and the top edge once scrolled', () => {
    expect(edgeHeights(0, 600, 300)).toEqual([0, 48]);
    expect(edgeHeights(48, 600, 300)).toEqual([64, 48]);
  });

  it('clears the bottom fade at the end of the content', () => {
    expect(edgeHeights(300, 600, 300)).toEqual([64, 0]);
  });
});
