import React, { Component, type ErrorInfo, type ReactElement, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { logError } from '../utils/activityLog';
import { useTranslation } from '../i18n';
import { APP_TEXT_SIZE } from '../theme/typeScale';

interface Props {
  /** Telemetry name of the contained surface. */
  source: string;
  children: ReactNode;
  /** Adds Close to the fallback, for a surface whose own close control is part of what failed. */
  onClose?: () => void;
  /** Shows the fallback the way the surface was presented, such as in a sheet; returning null keeps it invisible. */
  presentFallback?: (fallback: ReactElement) => ReactNode;
  /** A change clears a failure, so a surface the user closes and reopens gets a fresh attempt. */
  resetKey?: unknown;
}

interface State {
  failed: boolean;
  remountKey: number;
  retried: boolean;
  resetKey: unknown;
}

/**
 * Keeps a render error inside one surface so the rest of the app stays usable. Offers one Retry that remounts
 * only this surface; a failure after that Retry keeps the fallback.
 */
export default class SectionErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, remountKey: 0, retried: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (Object.is(props.resetKey, state.resetKey)) return null;
    return state.failed
      ? { resetKey: props.resetKey, failed: false, retried: false, remountKey: state.remountKey + 1 }
      : { resetKey: props.resetKey, retried: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logError('react_render', error, {
      componentStack: info.componentStack,
      isFatal: false,
      retryCount: this.state.remountKey,
      subsystem: 'react_render',
      source: this.props.source,
    });
  }

  private retry = (): void => {
    this.setState(previous => ({ failed: false, remountKey: previous.remountKey + 1, retried: true }));
  };

  render(): ReactNode {
    if (!this.state.failed) {
      return <React.Fragment key={this.state.remountKey}>{this.props.children}</React.Fragment>;
    }
    const { source, onClose, presentFallback } = this.props;
    const fallback = <SectionErrorFallback source={source} onRetry={this.state.retried ? undefined : this.retry} onClose={onClose} />;
    return presentFallback ? presentFallback(fallback) : fallback;
  }
}

function SectionErrorFallback({ source, onRetry, onClose }: { source: string; onRetry?: () => void; onClose?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.container} accessibilityRole="alert" testID={`section-error-${source}`}>
      <Text style={styles.title}>{t('errorBoundary.title')}</Text>
      <View style={styles.actions}>
        {onRetry ? (
          <Pressable onPress={onRetry} style={styles.button} accessibilityRole="button" testID={`section-error-retry-${source}`}>
            <Text style={styles.buttonText}>{t('errorBoundary.retry')}</Text>
          </Pressable>
        ) : null}
        {onClose ? (
          <Pressable onPress={onClose} style={styles.button} accessibilityRole="button" testID={`section-error-close-${source}`}>
            <Text style={styles.buttonText}>{t('common.close')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 24, paddingHorizontal: 16 },
  actions: { flexDirection: 'row', gap: 12 },
  title: { fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#F5F7FB', textAlign: 'center' },
  button: { minWidth: 120, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center' },
  buttonText: { fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#FFFFFF' },
});
