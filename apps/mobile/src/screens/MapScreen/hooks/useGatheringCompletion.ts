import React, { useCallback, useRef } from 'react';
import { Alert } from 'react-native';
import type { TranslationKey } from '../../../i18n';
import type { Destination, DestinationArrival, MemberLocation, User } from '../../../types';
import type { useNavigationSession } from '../../../state/useNavigationSession';
import type { useGroupState } from '../../../state/useGroupState';
import type { useRouteDraft } from './useRouteDraft';
import { enqueueJourneyCompletion } from '../../../state/journeyCompletion';
import { getOperationErrorMessage } from '../../../utils/operationError';
import { logError } from '../../../utils/activityLog';
import { applyLocalClosedAt, deriveScopedArrivalCounts, planCompleteGatheringApply, resolveCompletePrompt } from '../../../utils/gatherCommand';
import { resolveExitIndexAtStart } from '../../../utils/arrivalCardExit';

export interface UseGatheringCompletionInput {
  groupId: string | null;
  user: User | null;
  canEditItinerary: boolean;
  pendingLeaderTargetId: string | null;
  resolveCurrentNavigationSessionId: (destination: Destination) => string | null;
  arrivalContext: string;
  mapMountedRef: React.RefObject<boolean>;
  arrivalContextRef: React.RefObject<string>;
  allScopedDestinations: Destination[];
  completingDestIdsRef: React.RefObject<Set<string>>;
  sessionEligibleMembers: MemberLocation[];
  activeDestinationArrivals: DestinationArrival[];
  refreshLocalSnapshot: () => Promise<boolean>;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  routeDraft: Pick<ReturnType<typeof useRouteDraft>, 'latestDestinations' | 'setDestinations'>;
  prevVisibleDestOrderRef: React.RefObject<string[]>;
  startArrivalCardExit: (destination: Destination, indexAtStart?: number) => void;
  stopRemovedDestination: (destinationId: string, sessionId: string | null) => void;
  navigationSessionState: Pick<ReturnType<typeof useNavigationSession>, 'refresh'>;
  refresh: ReturnType<typeof useGroupState>['refresh'];
  loadGatheringWorkflow: () => Promise<void>;
  loadHistory: () => Promise<void>;
  members: MemberLocation[];
  /** Called after this device's leader closed a stop, not for a remote or repeated close. */
  onStopCompleted?: (destination: Destination) => void;
}

export function useGatheringCompletion({
  groupId,
  user,
  canEditItinerary,
  pendingLeaderTargetId,
  resolveCurrentNavigationSessionId,
  arrivalContext,
  mapMountedRef,
  arrivalContextRef,
  allScopedDestinations,
  completingDestIdsRef,
  sessionEligibleMembers,
  activeDestinationArrivals,
  refreshLocalSnapshot,
  t,
  routeDraft,
  prevVisibleDestOrderRef,
  startArrivalCardExit,
  stopRemovedDestination,
  navigationSessionState,
  refresh,
  loadGatheringWorkflow,
  loadHistory,
  members,
  onStopCompleted,
}: UseGatheringCompletionInput) {
  const latestAuthorityRef = useRef({ groupId, userId: user?.id, canEditItinerary,
    arrivalContext, allScopedDestinations, resolveCurrentNavigationSessionId });
  latestAuthorityRef.current = { groupId, userId: user?.id, canEditItinerary,
    arrivalContext, allScopedDestinations, resolveCurrentNavigationSessionId };
  /** @returns true after local completion is saved; transport never owns success. */
  const runCompleteGatheringStop = useCallback(async (destination: Destination, force = true): Promise<boolean> => {
    // Complete is separate from End navigation: only this path closes the stop
    // (closed_at → leaves carousel → history). End only pauses flock travel.
    // Server complete_gathering_stop also cancels any active nav for this stop.
    if (!groupId || !user?.id || !canEditItinerary) return false;
    const sessionId = resolveCurrentNavigationSessionId(destination);
    if (pendingLeaderTargetId === destination.id && !sessionId) return false;
    const completionContext = arrivalContext;
    const isCurrent = () => {
      const latest = latestAuthorityRef.current;
      const currentDestination = latest.allScopedDestinations.find(item => item.id === destination.id);
      const currentSessionId = latest.resolveCurrentNavigationSessionId(destination);
      return mapMountedRef.current && arrivalContextRef.current === completionContext
        && latest.arrivalContext === completionContext && latest.groupId === groupId
        && latest.userId === user.id && latest.canEditItinerary
        && (!currentSessionId || currentSessionId === sessionId) && !!currentDestination
        && (currentDestination.subgroupId ?? null) === (destination.subgroupId ?? null);
    };
    const isSessionCurrent = () => isCurrent()
      && latestAuthorityRef.current.resolveCurrentNavigationSessionId(destination) === sessionId;
    if (!isSessionCurrent()) return false;
    const alreadyClosed = !!destination.closedAt
      || allScopedDestinations.find((d) => d.id === destination.id)?.closedAt != null;
    const plan = planCompleteGatheringApply({
      alreadyClosed,
      rpcInFlight: completingDestIdsRef.current.has(destination.id),
    });
    if (!alreadyClosed && !sessionId) return false;
    const closedAt = destination.closedAt ?? new Date().toISOString();
    if (completingDestIdsRef.current.has(destination.id)) return false;
    if (plan.callRpc) {
      completingDestIdsRef.current.add(destination.id);
      try {
        const operation = await enqueueJourneyCompletion({
          groupId, destinationId: destination.id, navigationSessionId: sessionId,
          actorId: user.id, scopeSubgroupId: destination.subgroupId ?? null,
          leaderId: user.id,
          navigationMemberIds: sessionEligibleMembers.filter(member => !member.solo
            && (member.subgroupId ?? null) === (destination.subgroupId ?? null)).map(member => member.userId),
          arrivedMemberIds: activeDestinationArrivals.filter(arrival => arrival.destinationId === destination.id)
            .map(arrival => arrival.userId),
          force, isCurrent: isSessionCurrent,
        });
        if (!isCurrent() || !operation) {
          completingDestIdsRef.current.delete(destination.id);
          return false;
        }
        await refreshLocalSnapshot();
        if (!isCurrent()) return false;
      } catch (error) {
        logError('complete_gathering_failed', error, { groupId, destId: destination.id });
        Alert.alert(
          t('map.setFailedTitle'),
          getOperationErrorMessage(error),
        );
        return false;
      } finally {
        completingDestIdsRef.current.delete(destination.id);
      }
    }
    if (!isCurrent()) return false;
    // The durable completion already closed the stop in the local snapshot;
    // only an open route draft still holds its own copy of the list.
    const draft = routeDraft.latestDestinations();
    if (plan.applyLocalClosedAt && draft) {
      routeDraft.setDestinations(applyLocalClosedAt(draft, destination.id, closedAt));
    }
    if (plan.startCardExit) {
      const priorIdx = resolveExitIndexAtStart(
        prevVisibleDestOrderRef.current,
        destination.id,
        prevVisibleDestOrderRef.current.length,
      );
      startArrivalCardExit({ ...destination, closedAt }, priorIdx);
    }
    stopRemovedDestination(destination.id, sessionId);
    if (plan.refreshHistory) void Promise.all([
      navigationSessionState.refresh(), refresh(), loadGatheringWorkflow(), loadHistory(),
    ]).catch(() => undefined);
    if (plan.callRpc) onStopCompleted?.({ ...destination, closedAt });
    return true;
  }, [
    onStopCompleted,
    allScopedDestinations,
    activeDestinationArrivals,
    arrivalContext,
    sessionEligibleMembers,
    canEditItinerary,
    groupId,
    members,
    user?.id,
    loadGatheringWorkflow,
    loadHistory,
    navigationSessionState,
    resolveCurrentNavigationSessionId,
    pendingLeaderTargetId,
    refresh,
    refreshLocalSnapshot,
    startArrivalCardExit,
    stopRemovedDestination,
    t,
  ]);


  const promptCompleteAfterArrival = useCallback((destination: Destination, opts?: {
    /**
     * Only true after a successful local arrival write.
     * Manual Complete / remote path must not invent a self arrival (P1).
     */
    includeSelf?: boolean;
  }) => {
    const sessionId = resolveCurrentNavigationSessionId(destination);
    const stopAlreadyComplete = !!destination.closedAt
      || allScopedDestinations.find((d) => d.id === destination.id)?.closedAt != null;
    if (canEditItinerary && !stopAlreadyComplete && !sessionId) return;
    const promptContext = arrivalContext;
    const isPromptCurrent = () => {
      const latest = latestAuthorityRef.current;
      const currentDestination = latest.allScopedDestinations.find(item => item.id === destination.id);
      return mapMountedRef.current && arrivalContextRef.current === promptContext
        && latest.arrivalContext === promptContext && latest.groupId === groupId
        && latest.userId === user?.id && latest.canEditItinerary === canEditItinerary
        && !!currentDestination
        && (currentDestination.subgroupId ?? null) === (destination.subgroupId ?? null)
        && latest.resolveCurrentNavigationSessionId(destination) === sessionId;
    };
    if (!isPromptCurrent()) return;
    const arrivedIds = new Set(
      activeDestinationArrivals
        .filter((a) => a.destinationId === destination.id)
        .map((a) => a.userId),
    );
    const counts = deriveScopedArrivalCounts({
      members: sessionEligibleMembers,
      destinationSubgroupId: destination.subgroupId,
      arrivedUserIds: arrivedIds,
      // Opt-in only — default false so failed write cannot force auto-complete.
      includeUserId: opts?.includeSelf ? user?.id : null,
      travelerFallback: t('group.travelerFallback'),
    });
    const prompt = resolveCompletePrompt({
      isLeader: canEditItinerary,
      missingMemberNames: counts.missingMemberNames,
      allArrived: counts.allArrived,
      stopAlreadyComplete: !!stopAlreadyComplete,
      arrivedCount: counts.arrivedCount,
      totalCount: counts.totalCount,
    });
    if (prompt.kind === 'none') return;

    if (prompt.kind === 'auto_complete' && opts?.includeSelf) return;
    if (prompt.kind === 'auto_complete' || prompt.kind === 'already_complete') {
      void runCompleteGatheringStop(destination, false);
      return;
    }

    // Manual complete (someone missing) or member notice — i18n only (helper kind/counts).
    const isMissing = prompt.kind === 'leader_missing_members';
    const isMemberDone = prompt.kind === 'member_leader_already_done';
    const title = isMissing
      ? t('gathering.completeMissingTitle')
      : isMemberDone
        ? t('gathering.memberLeaderDoneTitle')
        : prompt.title;
    const message = isMissing
      ? t('gathering.completeMissingMessage', {
          arrived: String(prompt.arrivedCount ?? 0),
          total: String(prompt.totalCount ?? 0),
        })
      : isMemberDone
        ? t('gathering.memberLeaderDoneMessage')
        : prompt.message;
    const confirmLabel = isMissing
      ? t('gathering.completeConfirm')
      : isMemberDone
        ? t('common.confirm')
        : prompt.confirmLabel;
    const cancelLabel = isMissing
      ? t('common.cancel')
      : prompt.cancelLabel;

    const buttons: Array<{ text: string; onPress?: () => void; style?: 'cancel' | 'destructive' }> = [];
    if (cancelLabel) {
      buttons.push({
        text: cancelLabel,
        style: 'cancel',
      });
    }
    buttons.push({
      text: confirmLabel,
      style: isMissing ? 'destructive' : undefined,
      onPress: () => {
        if (!isPromptCurrent()) return;
        // Leader RPC only — members already have arrival/history; just refresh.
        if (isMemberDone) {
          void refresh();
          void loadGatheringWorkflow();
          return;
        }
        void runCompleteGatheringStop(destination);
      },
    });
    Alert.alert(title, message, buttons);
  }, [
    allScopedDestinations,
    activeDestinationArrivals,
    arrivalContext,
    groupId,
    resolveCurrentNavigationSessionId,
    canEditItinerary,
    loadGatheringWorkflow,
    members,
    refresh,
    runCompleteGatheringStop,
    sessionEligibleMembers,
    t,
    user?.id,
  ]);

  return { runCompleteGatheringStop, promptCompleteAfterArrival };
}
