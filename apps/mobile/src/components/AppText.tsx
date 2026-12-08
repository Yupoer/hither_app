import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import {
  Dimensions,
  PixelRatio,
  StyleSheet,
  Text as NativeText,
  TextInput as NativeTextInput,
  type TextLayoutLine,
  type TextProps,
  type TextStyle,
  type TextInputProps,
} from 'react-native';
import { useMountEffect } from '../hooks/useMountEffect';
import { GLOBAL_FONT_SCALE_CAP } from '../theme/typeScale';
import { logError } from '../utils/activityLog';
import { detectTextClip, type Box, type Margins, type TextClip } from './textClipGuard';

function fontLimit(requested: number | null | undefined) {
  return requested && requested > 0 ? Math.min(requested, GLOBAL_FONT_SCALE_CAP) : GLOBAL_FONT_SCALE_CAP;
}

const CLIP_SETTLE_MS = 600;
const reportedClips = new Set<string>();

function layoutStyle(props: TextProps): { fontSize: number; margins: Margins; absolute: boolean } {
  const flat = (StyleSheet.flatten(props.style) ?? {}) as TextStyle;
  const pick = (...values: unknown[]) => { const value = values.find(v => typeof v === 'number'); return typeof value === 'number' ? value : 0; };
  const scale = props.allowFontScaling === false ? 1 : Math.min(PixelRatio.getFontScale(), fontLimit(props.maxFontSizeMultiplier));
  return {
    fontSize: (typeof flat.fontSize === 'number' ? flat.fontSize : 14) * scale,
    absolute: flat.position === 'absolute',
    margins: {
      top: pick(flat.marginTop, flat.marginVertical, flat.margin),
      bottom: pick(flat.marginBottom, flat.marginVertical, flat.margin),
      left: pick(flat.marginLeft, flat.marginStart, flat.marginHorizontal, flat.margin),
      right: pick(flat.marginRight, flat.marginEnd, flat.marginHorizontal, flat.margin),
    },
  };
}

function reportTextClip(clip: TextClip, lines: readonly TextLayoutLine[], testID: string | undefined, layout: { frame: Box; parent: unknown }) {
  const fontScale = Math.round(PixelRatio.getFontScale() * 100) / 100;
  const width = Math.round(Dimensions.get('window').width);
  const signature = `${clip.kind}|${testID ?? lines.map(line => line.text).join('\n')}|${fontScale}|${width}`;
  if (reportedClips.has(signature)) return;
  reportedClips.add(signature);
  const where = `kind=${clip.kind} overflow=${clip.overflow.toFixed(1)} id=${testID ?? 'none'} fontScale=${fontScale} width=${width}`;
  if (__DEV__) {
    const metrics = lines.map(({ y, height, ascender, descender, capHeight }) => ({ y, height, ascender, descender, capHeight }));
    console.error(`[text_clip] ${where} text=${JSON.stringify(lines.map(line => line.text).join(''))} lines=${JSON.stringify(metrics)} layout=${JSON.stringify(layout)}`);
  }
  logError('ui.text_clip', new Error(`text_clip ${where}`), { reason: clip.kind });
}

type HostText = AppTextRef & { parentElement?: { offsetWidth?: number; offsetHeight?: number } | null };

/**
 * Reports text whose rendered ink is cut off by its own view, or whose layout box no longer
 * fits its parent, once per signature. A clip must persist across two settled checks so
 * mid-animation frames are not reported.
 */
class TextClipWatch {
  node: HostText | null = null;
  private frame: Box | null = null;
  private lines: readonly TextLayoutLine[] | null = null;
  private props: TextProps = {};
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: TextClip['kind'] | null = null;

  layout(frame: Box, props: TextProps) { this.frame = frame; this.schedule(props); }
  textLayout(lines: readonly TextLayoutLine[], props: TextProps) { this.lines = lines; this.schedule(props); }
  dispose() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private schedule(props: TextProps) {
    this.props = props;
    this.pending = null;
    this.dispose();
    if (this.frame && this.lines) this.timer = setTimeout(() => this.check(), CLIP_SETTLE_MS);
  }

  private check() {
    this.timer = null;
    const { frame, lines, props } = this;
    if (!frame || !lines) return;
    const { fontSize, margins, absolute } = layoutStyle(props);
    const host = absolute ? null : this.node?.parentElement;
    const parent = host && typeof host.offsetWidth === 'number' && typeof host.offsetHeight === 'number'
      ? { width: host.offsetWidth, height: host.offsetHeight } : null;
    const clip = detectTextClip({ lines, fontSize, margins, frame, parent, truncates: (props.numberOfLines ?? 0) > 0 });
    if (clip && this.pending === clip.kind) reportTextClip(clip, lines, props.testID, { frame, parent });
    this.pending = clip && this.pending !== clip.kind ? clip.kind : null;
    if (this.pending) this.timer = setTimeout(() => this.check(), CLIP_SETTLE_MS);
  }
}

export type AppTextRef = React.ComponentRef<typeof NativeText>;
export const AppText = forwardRef<AppTextRef, TextProps>(function AppText(props, forwardedRef) {
  const watch = useRef<TextClipWatch | null>(null);
  const watcher = () => (watch.current ??= new TextClipWatch());
  useImperativeHandle(forwardedRef, () => watcher().node as AppTextRef, []);
  useMountEffect(() => () => watch.current?.dispose());
  return (
    <NativeText
      {...props}
      ref={element => { watcher().node = element as HostText | null; }}
      onLayout={event => { watcher().layout(event.nativeEvent.layout, props); props.onLayout?.(event); }}
      onTextLayout={event => { watcher().textLayout(event.nativeEvent.lines, props); props.onTextLayout?.(event); }}
      maxFontSizeMultiplier={fontLimit(props.maxFontSizeMultiplier)}
    />
  );
});

export type AppTextInputRef = React.ComponentRef<typeof NativeTextInput>;
export const AppTextInput = forwardRef<AppTextInputRef, TextInputProps>(function AppTextInput(props, ref) {
  return <NativeTextInput {...props} ref={ref} maxFontSizeMultiplier={fontLimit(props.maxFontSizeMultiplier)} />;
});
