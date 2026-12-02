import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const mockLogError = jest.fn();
jest.mock('react-native', () => ({
  Pressable: 'Pressable', Text: 'Text', View: 'View',
  StyleSheet: { create: (styles: object) => styles },
}));
jest.mock('../components/AppText', () => ({ AppText: 'Text' }));
jest.mock('../utils/activityLog', () => ({ logError: (...args: unknown[]) => mockLogError(...args) }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../components/SheetPresentation', () => ({ __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
    visible ? require('react').createElement('sheet', null, children) : null }));

// eslint-disable-next-line import/first
import SectionErrorBoundary from '../components/SectionErrorBoundary';
// eslint-disable-next-line import/first
import SheetErrorBoundary from '../components/SheetErrorBoundary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let broken = false;
function Team() {
  if (broken) throw new TypeError("Cannot read properties of undefined (reading 'userId')");
  return React.createElement('View', { testID: 'team-body' });
}

/** createElement without `children` in props (react/no-children-prop) while the boundaries still require it by type. */
function boundary<P extends { children: React.ReactNode }>(type: React.ComponentType<P>, props: Omit<P, 'children'>, child: React.ReactNode) {
  return React.createElement(type, props as P, child);
}

function Screen() {
  return React.createElement('View', null,
    React.createElement('View', { testID: 'map' }),
    boundary(SectionErrorBoundary, { source: 'd6_team_pane' }, React.createElement(Team)));
}

describe('SectionErrorBoundary', () => {
  let renderer: ReactTestRenderer;
  let consoleError: jest.SpyInstance;
  beforeEach(() => {
    mockLogError.mockClear();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    act(() => renderer.unmount());
    consoleError.mockRestore();
  });
  const find = (testID: string) => renderer.root.findAll(node => node.props.testID === testID);

  it('keeps the rest of the screen mounted, reports the surface and remounts it on Retry', () => {
    broken = true;
    act(() => { renderer = create(React.createElement(Screen)); });
    expect(find('map')).toHaveLength(1);
    expect(find('section-error-d6_team_pane')).toHaveLength(1);
    expect(mockLogError).toHaveBeenCalledWith('react_render', expect.any(TypeError),
      expect.objectContaining({ source: 'd6_team_pane', isFatal: false }));

    broken = false;
    act(() => find('section-error-retry-d6_team_pane')[0].props.onPress());
    expect(find('team-body')).toHaveLength(1);
    expect(find('section-error-d6_team_pane')).toHaveLength(0);
  });

  it('stops offering Retry after a retried surface fails again', () => {
    broken = true;
    act(() => { renderer = create(React.createElement(Screen)); });
    act(() => find('section-error-retry-d6_team_pane')[0].props.onPress());
    expect(find('map')).toHaveLength(1);
    expect(find('section-error-d6_team_pane')).toHaveLength(1);
    expect(find('section-error-retry-d6_team_pane')).toHaveLength(0);
  });

  it('offers Close for a surface whose own close control failed and can stay invisible', () => {
    broken = true;
    const onClose = jest.fn();
    act(() => {
      renderer = create(React.createElement('View', null,
        boundary(SectionErrorBoundary, { source: 'sheet', onClose }, React.createElement(Team)),
        boundary(SectionErrorBoundary, { source: 'runtime', presentFallback: () => null }, React.createElement(Team))));
    });
    act(() => find('section-error-close-sheet')[0].props.onPress());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(find('section-error-runtime')).toHaveLength(0);
    expect(mockLogError).toHaveBeenCalledWith('react_render', expect.any(TypeError), expect.objectContaining({ source: 'runtime' }));
  });
});

describe('SheetErrorBoundary', () => {
  let renderer: ReactTestRenderer;
  let consoleError: jest.SpyInstance;
  beforeEach(() => { consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => {
    act(() => renderer.unmount());
    consoleError.mockRestore();
  });
  const sheet = (visible: boolean, onClose = jest.fn()) =>
    boundary(SheetErrorBoundary, { source: 'account_sheet', visible, onClose }, React.createElement(Team));
  const find = (testID: string) => renderer.root.findAll(node => node.props.testID === testID);

  it('presents the fallback only while open and tries the surface again when it reopens', () => {
    broken = true;
    act(() => { renderer = create(sheet(false)); });
    expect(find('section-error-account_sheet')).toHaveLength(0);

    act(() => renderer.update(sheet(true)));
    expect(find('section-error-account_sheet')).toHaveLength(1);
    act(() => find('section-error-retry-account_sheet')[0].props.onPress());
    expect(find('section-error-retry-account_sheet')).toHaveLength(0);

    act(() => renderer.update(sheet(false)));
    broken = false;
    act(() => renderer.update(sheet(true)));
    expect(find('team-body')).toHaveLength(1);
  });
});
