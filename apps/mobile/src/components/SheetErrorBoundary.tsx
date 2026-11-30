import React, { useState, type ReactNode } from 'react';
import SectionErrorBoundary from './SectionErrorBoundary';
import SheetPresentation, { type SheetDetent } from './SheetPresentation';

const FALLBACK_DETENTS: readonly SheetDetent[] = [{ height: 220 }];

/**
 * Contains a render error in a presented sheet. While the surface is open the fallback is presented as a sheet with
 * Retry and Close, and it forwards onDismiss so callers that finish closing on dismissal still do. Reopening the
 * surface tries it again; the failure is kept through closing so the fallback sheet can animate out.
 */
export default function SheetErrorBoundary({ source, visible, onClose, onDismiss, children }: {
  source: string;
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  children: ReactNode;
}) {
  const [opening, setOpening] = useState({ visible, count: 0 });
  if (opening.visible !== visible) setOpening({ visible, count: visible ? opening.count + 1 : opening.count });
  return (
    <SectionErrorBoundary source={source} onClose={onClose} resetKey={opening.count} presentFallback={fallback => (
      <SheetPresentation visible={visible} onClose={onClose} onDismiss={onDismiss} detents={FALLBACK_DETENTS}>
        {fallback}
      </SheetPresentation>
    )}>
      {children}
    </SectionErrorBoundary>
  );
}
