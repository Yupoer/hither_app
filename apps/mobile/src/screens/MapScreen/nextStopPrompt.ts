import { Alert } from 'react-native';
import { setDestinationMeetTime } from '../../api/client';
import type { TranslationKey } from '../../i18n';
import { claimOnce } from '../../state/onceKeys';
import type { DailyAccommodation, Destination } from '../../types';
import { NEXT_STOP_TIME_OFFSETS_MIN, departureTimeFromNow, nextStopAfter, stayDestinationIds } from '../../utils/departureFlow';
import { getOperationErrorMessage } from '../../utils/operationError';

export interface NextStopPromptInput {
  completed: Destination;
  destinations: readonly Destination[];
  dailyAccommodations: readonly DailyAccommodation[];
  groupId: string;
  redMinutes: number;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
}

/**
 * After the leader completes a stop, asks once when the group leaves for the
 * next stop if that stop has no departure time yet.
 * @returns whether the question was shown
 */
export async function promptNextStopTime({
  completed, destinations, dailyAccommodations, groupId, redMinutes, t,
}: NextStopPromptInput): Promise<boolean> {
  const next = nextStopAfter(completed, destinations, stayDestinationIds(dailyAccommodations));
  if (!next || next.meetAt) return false;
  if (!(await claimOnce('next_stop_prompt', completed.id))) return false;
  const save = (minutes: number) => () => {
    setDestinationMeetTime(next.id, departureTimeFromNow(Date.now(), minutes).toISOString(), next.meetRedMinutes ?? redMinutes, groupId)
      .catch(error => Alert.alert(t('map.setFailedTitle'), getOperationErrorMessage(error)));
  };
  Alert.alert(t('departure.nextStopTitle', { from: completed.title, to: next.title }), undefined, [
    ...NEXT_STOP_TIME_OFFSETS_MIN.map(minutes => ({ text: t('departure.nextStopIn', { minutes }), onPress: save(minutes) })),
    { text: t('departure.nextStopSkip'), style: 'cancel' as const },
  ]);
  return true;
}
