import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import {
  Dimensions,
  PixelRatio,
  StyleSheet,
  Text as NativeText,
  TextInput as NativeTextInput,
  type LayoutChangeEvent,
  type TextLayoutEventData,
  type NativeSyntheticEvent,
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

function sameBox(a: Box | null, b: Box): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function sameLines(a: readonly TextLayoutLine[] | null, b: readonly TextLayoutLine[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const la = a[i]!;
    const lb = b[i]!;
    if (la.text !== lb.text || la.width !== lb.width || la.height !== lb.height || la.y !== lb.y) return false;
  }
  return true;
}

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
  private checked = false;

  layout(frame: Box, props: TextProps) {
    if (this.checked && sameBox(this.frame, frame)) {
      this.props = props;
      return;
    }
    this.frame = frame;
    this.checked = false;
    this.schedule(props);
  }

  textLayout(lines: readonly TextLayoutLine[], props: TextProps) {
    if (this.checked && sameLines(this.lines, lines)) {
      this.props = props;
      return;
    }
    this.lines = lines;
    this.checked = false;
    this.schedule(props);
  }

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
    if (clip && this.pending === clip.kind) {
      reportTextClip(clip, lines, props.testID, { frame, parent });
      this.checked = true;
      this.pending = null;
      return;
    }
    this.pending = clip && this.pending !== clip.kind ? clip.kind : null;
    if (this.pending) {
      this.timer = setTimeout(() => this.check(), CLIP_SETTLE_MS);
    } else {
      this.checked = true;
    }
  }
}

export type AppTextRef = React.ComponentRef<typeof NativeText>;
export const AppText = forwardRef<AppTextRef, TextProps>(function AppText(props, forwardedRef) {
  const watchRef = useRef<TextClipWatch | null>(null);
  const nodeRef = useRef<HostText | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useImperativeHandle(forwardedRef, () => nodeRef.current as AppTextRef, []);
  useMountEffect(() => () => watchRef.current?.dispose());

  const handleRef = useCallback((element: AppTextRef | null) => {
    const host = element as HostText | null;
    nodeRef.current = host;
    if (watchRef.current) watchRef.current.node = host;
  }, []);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const watch = (watchRef.current ??= new TextClipWatch());
    watch.node = nodeRef.current;
    watch.layout(event.nativeEvent.layout, propsRef.current);
    propsRef.current.onLayout?.(event);
  }, []);

  const handleTextLayout = useCallback((event: NativeSyntheticEvent<TextLayoutEventData>) => {
    const watch = (watchRef.current ??= new TextClipWatch());
    watch.node = nodeRef.current;
    watch.textLayout(event.nativeEvent.lines, propsRef.current);
    propsRef.current.onTextLayout?.(event);
  }, []);

  return (
    <NativeText
      {...props}
      ref={handleRef}
      onLayout={handleLayout}
      onTextLayout={handleTextLayout}
      maxFontSizeMultiplier={fontLimit(props.maxFontSizeMultiplier)}
    />
  );
});

export type AppTextInputRef = React.ComponentRef<typeof NativeTextInput>;
export const AppTextInput = forwardRef<AppTextInputRef, TextInputProps>(function AppTextInput(props, ref) {
  return <NativeTextInput {...props} ref={ref} maxFontSizeMultiplier={fontLimit(props.maxFontSizeMultiplier)} />;
});
