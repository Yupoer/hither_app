/**
 * API client barrel ??re-exports every domain service so existing imports
 * (`import { createGroup, addDestination, ... } from '../api/client'`) continue
 * to work without changes. New code should import directly from the specific
 * service file for faster comprehension and smaller dependency surface.
 *
 * @example
 *   // Legacy (still works):
 *   import { createGroup, addDestination } from '../api/client';
 *
 *   // Preferred:
 *   import { createGroup } from '../api/services/GroupService';
 *   import { addDestination } from '../api/services/DestinationService';
 */

export {
  generateInviteCode,
  requireUserId,
  requireLocalActorId,
  requireAuthenticatedSession,
  runAuthenticatedOperation,
  orThrow,
  isNetworkRequestError,
  sleep,
} from './services/_helpers';

export {
  classifyOperationError,
  getOperationErrorMessage,
  mapOperationErrorToMessage,
  operationErrorMessage,
} from '../utils/operationError';
export type {
  OperationErrorKind,
  OperationErrorClassification,
  OperationErrorContext,
} from '../utils/operationError';

export {
  createAuthRecovery,
  configureDefaultAuthRecovery,
  getDefaultAuthRecovery,
} from './authRecovery';
export type {
  AuthAdapterResult,
  AuthRecoveryAdapter,
  AuthRecoveryController,
  AuthSessionLike,
  AuthenticatedOperationOptions,
} from './authRecovery';

export {
  withAuthenticatedTransport,
  DEFAULT_READ_ONLY_RPC_NAMES,
} from './authenticatedTransport';
export { installAuthLifecycle } from './authLifecycle';

export {
  mapGroup,
  mapMember,
  mapSubgroup,
  mapSubgroupInvite,
  createGroup,
  updateGroupAvatar,
  endGroup,
  joinGroup,
  getGroupState,
  getGroupRecoverySnapshot,
  setJourneyStatus,
  setJourneyTarget,
  setStragglerConfig,
  setManualCompletion,
  reportStraggler,
  updateGroupTripDetails,
  setSolo,
  selfSplit,
  selfMerge,
  getMyJoinedGroups,
  getCachedMyJoinedGroups,
  invalidateMyJoinedGroupsCache,
  leaveGroups,
  kickGroupMember,
} from './services/GroupService';

export type {
  JoinedGroupInfo,
  GetMyJoinedGroupsOptions,
  GroupRow,
  MembershipRow,
  SubgroupRow,
  SubgroupInviteRow,
  ProfileRow,
  LocationRow,
} from './services/GroupService';

export {
  mapDestination,
  addDestination,
  addDestinationsBatch,
  getKmlImportQuota,
  deleteDestination,
  completeGatheringStop,
  reorderDestinations,
  setDestinationMeetTime,
  updateDestinationEmojiColor,
} from './services/DestinationService';

export {
  getPremiumProjection,
  getPremiumAppAccountToken,
  applyVerifiedSubscription,
  applyVerifiedTripPass,
} from './services/EntitlementService';

export type { ItineraryRow } from './services/DestinationService';

export {
  mapDailyAccommodation,
  listDailyAccommodations,
  getDailyAccommodationForDate,
  setDailyAccommodation,
  clearDailyAccommodation,
  setAccommodationAutoAdd,
} from './services/DailyAccommodationService';
export type {
  DailyAccommodation as DailyAccommodationDto,
  SetDailyAccommodationInput,
  SetDailyAccommodationResult,
} from './services/DailyAccommodationService';

export {
  mapFavoritePlace,
  listFavoritePlaces,
  findFavoriteByExactMatch,
  saveFavoritePlace,
  unsaveFavoritePlace,
  unsaveFavoriteByExactMatch,
} from './services/FavoritePlacesService';
export type { FavoritePlace } from './services/FavoritePlacesService';

export {
  recordVisitedWaypoint,
  fetchVisitedWaypoints,
  deleteVisitedWaypoint,
} from './services/WaypointService';

export {
  submitGatherPointRequest,
  fetchPendingGatherPointRequests,
  resolveGatherPointRequest,
  resolveGatherPointRequestResilient,
  fetchDestinationArrivals,
  setDestinationArrival,
  setDestinationArrivalAt,
  correctDestinationArrival,
} from './services/GatheringWorkflowService';
export type { ResolveGatherPointResult } from './services/GatheringWorkflowService';

export {
  mapCoordinationRequest,
  mapCoordinationResponse,
  mapItineraryOperation,
  createCoordinationRequest,
  respondToCoordinationRequest,
  overrideCoordinationRequest,
  resolveCoordinationRequestDeadline,
  resolveDueCoordinationRequests,
  cancelCoordinationRequest,
  fetchCoordinationRequests,
  fetchCoordinationResponses,
  fetchItineraryOperations,
} from './services/CoordinationRequestService';
export type { CreateCoordinationRequestInput } from './services/CoordinationRequestService';

export {
  updateNickname,
  updateProfile,
  saveOnboardingProfile,
  redeemPromoCode,
} from './services/ProfileService';

export {
  getTripEntitlement,
  restoreEntitlements,
} from './services/EntitlementService';

export {
  getStoreSnapshot,
  createRewardSession,
  updateRewardSessionStatus,
  redeemStoreProduct,
  mapStoreSnapshot,
} from './services/StoreService';

export {
  applyCoreOperation,
  fetchCoreEntityVersions,
} from './services/CoreDataService';
export type { CoreEntityVersionRow } from './services/CoreDataService';

export {
  inviteToSubgroup,
  acceptSubgroupInvite,
  declineSubgroupInvite,
  fetchMyInvites,
  fetchSentInvites,
} from './services/SubgroupService';

export {
  mapNotificationPreferences,
  savePushToken,
  sendCommand,
  requestGatheringStart,
  fetchPendingStartRequests,
  resolveGatheringStart,
  getNotificationPreferences,
  setNotificationPreferences,
} from './services/NotificationService';

export {
  requestGroupLocationRefresh,
  getGroupLocationRefreshAcknowledgements,
  updateMyLocation,
} from './services/LocationService';

export {
  upsertLiveActivitySession,
  deleteLiveActivitySession,
  deleteMyLiveActivitySessions,
  deleteMyLiveActivitySessionsForGroups,
} from './services/LiveActivityService';
export type { LiveActivitySessionInput } from './services/LiveActivityService';
