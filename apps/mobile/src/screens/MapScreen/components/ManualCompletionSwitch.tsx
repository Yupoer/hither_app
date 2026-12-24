import React, { useState } from 'react';
import { Alert } from 'react-native';
import { setManualCompletion } from '../../../api/services/GroupService';
import SystemToggle from '../../../components/SystemToggle';
import { useTranslation } from '../../../i18n';
import type { Group } from '../../../types';
import { getOperationErrorMessage } from '../../../utils/operationError';

export function ManualCompletionSwitch({ group, isLeader }: { group: Group; isLeader: boolean }) {
  const { t } = useTranslation();
  const [requested, setRequested] = useState<{ from: boolean; value: boolean } | null>(null);
  const serverValue = group.manualCompletion ?? false;
  const value = requested?.from === serverValue ? requested.value : serverValue;

  async function change(next: boolean) {
    setRequested({ from: serverValue, value: next });
    try {
      await setManualCompletion(group.id, next);
    } catch (error) {
      setRequested(null);
      Alert.alert(t('map.setFailedTitle'), getOperationErrorMessage(error));
    }
  }

  return (
    <SystemToggle
      value={value}
      disabled={!isLeader}
      onValueChange={next => { void change(next); }}
      accessibilityLabel={t('settings.manualCompletion')}
      testID="settings-manual-completion"
    />
  );
}
