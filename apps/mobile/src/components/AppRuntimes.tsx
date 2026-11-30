import React from 'react';
import SectionErrorBoundary from './SectionErrorBoundary';
import PremiumPurchaseRecovery from './PremiumPurchaseRecovery';
import OtaUpdateToast from './OtaUpdateToast';
import { SessionNotifications } from '../state/SessionNotifications';

const renderNothing = () => null;

/**
 * Session-wide runtimes mounted beside navigation. Each draws nothing a user acts on, so a render failure in one is
 * reported and otherwise invisible instead of replacing the app with the root error screen.
 */
export default function AppRuntimes() {
  return (
    <>
      <SectionErrorBoundary source="premium_purchase_recovery" presentFallback={renderNothing}>
        <PremiumPurchaseRecovery />
      </SectionErrorBoundary>
      <SectionErrorBoundary source="session_notifications" presentFallback={renderNothing}>
        <SessionNotifications />
      </SectionErrorBoundary>
      <SectionErrorBoundary source="ota_update_toast" presentFallback={renderNothing}>
        <OtaUpdateToast />
      </SectionErrorBoundary>
    </>
  );
}
