import { createElement, useState, useRef, type RefObject, type ReactElement } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import type { Coordinates } from '../types';
import { memberMotionDuration, type MemberMotionOptions, type MemberMotionSample } from '../utils/memberMotion';

interface MarkerMotionHandle {
  animateMarkerToCoordinate: (coordinates: Coordinates, duration: number) => void;
}
interface MarkerMotionInput {
  latitude: number;
  longitude: number;
  sampledAt: number;
  valid: boolean;
  canAnimate: boolean;
  minAnimateMeters?: number;
  allowSmooth?: boolean;
  markerRef: RefObject<MarkerMotionHandle | null>;
}
interface MarkerMotionOwner {
  lastSample: MemberMotionSample | null;
  wasAnimating: boolean;
}

const markerRefIds = new WeakMap<object, number>();
let nextMarkerRefId = 1;
function getMarkerRefId(ref: object): number {
  let id = markerRefIds.get(ref);
  if (id === undefined) {
    id = nextMarkerRefId++;
    markerRefIds.set(ref, id);
  }
  return id;
}

/** Only commands own subsequent coordinates: React props never preempt native interpolation. */
export function useMemberMarkerMotion(
  markerRef: RefObject<MarkerMotionHandle | null>,
  sample: MemberMotionSample,
  canAnimate: boolean,
  options?: MemberMotionOptions,
): { coordinate: Coordinates | null; lifecycle: ReactElement } {
  const { latitude, longitude } = sample.coordinates;
  const sampledAt = sample.sampledAt;
  const valid = Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
  const initialCoordinate = useRef<Coordinates | null>(null);
  if (valid && !initialCoordinate.current) initialCoordinate.current = sample.coordinates;
  const [owner] = useState<MarkerMotionOwner>(() => ({ lastSample: null, wasAnimating: false }));
  const attachKey = getMarkerRefId(markerRef);
  const commandKey = `${latitude}:${longitude}:${sampledAt}:${valid ? 1 : 0}:${canAnimate ? 1 : 0}`;
  return {
    coordinate: initialCoordinate.current,
    lifecycle: createElement(MemberMarkerAttachment, {
      key: attachKey,
      owner,
      commandKey,
      input: {
        latitude,
        longitude,
        sampledAt,
        valid,
        canAnimate,
        minAnimateMeters: options?.minAnimateMeters,
        allowSmooth: options?.allowSmooth,
        markerRef,
      },
    }),
  };
}

function MemberMarkerAttachment({ owner, input, commandKey }: {
  owner: MarkerMotionOwner; input: MarkerMotionInput; commandKey: string;
}): ReactElement {
  const markerRef = input.markerRef;
  useMountEffect(() => () => {
    if (owner.lastSample) markerRef.current?.animateMarkerToCoordinate(owner.lastSample.coordinates, 0);
  });
  return createElement(MemberMarkerCommand, { key: commandKey, owner, input });
}

function MemberMarkerCommand({ owner, input }: {
  owner: MarkerMotionOwner; input: MarkerMotionInput;
}): null {
  useMountEffect(() => {
    const { latitude, longitude, sampledAt, valid, canAnimate, minAnimateMeters, allowSmooth, markerRef } = input;
    const previous = owner.lastSample;
    let next = { coordinates: { latitude, longitude }, sampledAt };
    const monotonic = !previous || !Number.isFinite(previous.sampledAt)
      || (Number.isFinite(sampledAt) && sampledAt > previous.sampledAt);
    if (!valid || !monotonic) {
      // A policy transition snaps to the last accepted endpoint without accepting a late fix.
      if (!previous || owner.wasAnimating === canAnimate) return;
      next = previous;
    }
    const duration = memberMotionDuration(
      previous,
      next,
      Date.now(),
      canAnimate && owner.wasAnimating,
      minAnimateMeters != null || allowSmooth != null ? { minAnimateMeters, allowSmooth } : undefined,
    );
    owner.wasAnimating = canAnimate;
    owner.lastSample = next;
    markerRef.current?.animateMarkerToCoordinate(next.coordinates, duration);
  });
  return null;
}
