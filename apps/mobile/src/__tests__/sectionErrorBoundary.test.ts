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

// eslint-disable-next-line import/first
import SectionErrorBoundary from '../components/SectionErrorBoundary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let broken = false;
function Team() {
  if (broken) throw new TypeError("Cannot read properties of undefined (reading 'userId')");
  return React.createElement('View', { testID: 'team-body' });
}

function Screen() {
  return React.createElement('View', null,
    React.createElement('View', { testID: 'map' }),
    React.createElement(SectionErrorBoundary, { source: 'd6_team_pane', children: React.createElement(Team) }));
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
});
