import React from 'react';
import { Alert } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const mockSetManualCompletion = jest.fn<Promise<void>, [string, boolean]>();
jest.mock('react-native', () => ({ Alert: { alert: jest.fn() } }));
jest.mock('../api/services/GroupService', () => ({ setManualCompletion: (id: string, enabled: boolean) => mockSetManualCompletion(id, enabled) }));
jest.mock('../components/SystemToggle', () => ({ __esModule: true, default: () => null }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../utils/operationError', () => ({ getOperationErrorMessage: () => 'failed' }));

import SystemToggle from '../components/SystemToggle';
import { ManualCompletionSwitch } from '../screens/MapScreen/components/ManualCompletionSwitch';
import type { Group } from '../types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const group: Group = { id: 'team', name: 'Team', inviteCode: 'CODE', createdBy: 'leader',
  journeyStatus: 'paused', stragglerAlerts: false, stragglerThresholdM: 500 };

describe('ManualCompletionSwitch', () => {
  let tree: ReactTestRenderer;
  const toggle = () => tree.root.findByType(SystemToggle).props;
  const render = (patch: Partial<Group> = {}, isLeader = true) =>
    React.createElement(ManualCompletionSwitch, { group: { ...group, ...patch }, isLeader });
  beforeEach(() => { jest.clearAllMocks(); mockSetManualCompletion.mockResolvedValue(undefined); });
  afterEach(() => act(() => tree.unmount()));

  it('defaults to automatic completion, saves the leader change and then follows the server', async () => {
    act(() => { tree = create(render()); });
    expect(toggle()).toMatchObject({ value: false, disabled: false });
    await act(async () => { toggle().onValueChange(true); });
    expect(mockSetManualCompletion).toHaveBeenCalledWith('team', true);
    expect(toggle().value).toBe(true);
    act(() => tree.update(render({ manualCompletion: true })));
    expect(toggle().value).toBe(true);
  });

  it('returns to the server value when saving fails', async () => {
    mockSetManualCompletion.mockRejectedValueOnce(new Error('offline'));
    act(() => { tree = create(render()); });
    await act(async () => { toggle().onValueChange(true); });
    expect(toggle().value).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('map.setFailedTitle', 'failed');
  });

  it('is read-only for followers', () => {
    act(() => { tree = create(render({ manualCompletion: true }, false)); });
    expect(toggle()).toMatchObject({ value: true, disabled: true });
  });
});
