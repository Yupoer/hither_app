import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from './AppText';
import { logError } from '../utils/activityLog';
import { useTranslation } from '../i18n';
import { APP_TEXT_SIZE } from '../theme/typeScale';

interface Props {
  /** Telemetry name of the contained surface. */
  source: string;
  children: ReactNode;
}

interface State {
  failed: boolean;
  remountKey: number;
  retried: boolean;
}

/**
 * Keeps a render error inside one map surface so the rest of the app stays usable. Offers one Retry that remounts
 * only this surface; a failure after that Retry keeps the fallback.
 */
export default class SectionErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, remountKey: 0, retried: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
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
    return <SectionErrorFallback source={this.props.source} onRetry={this.state.retried ? undefined : this.retry} />;
  }
}

function SectionErrorFallback({ source, onRetry }: { source: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.container} accessibilityRole="alert" testID={`section-error-${source}`}>
      <Text style={styles.title}>{t('errorBoundary.title')}</Text>
      {onRetry ? (
        <Pressable onPress={onRetry} style={styles.button} accessibilityRole="button" testID={`section-error-retry-${source}`}>
          <Text style={styles.buttonText}>{t('errorBoundary.retry')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', justifyContent: 'center', gap: 12, paddingVertical: 24, paddingHorizontal: 16 },
  title: { fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#F5F7FB', textAlign: 'center' },
  button: { minWidth: 120, paddingVertical: 10, paddingHorizontal: 20, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center' },
  buttonText: { fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#FFFFFF' },
});
