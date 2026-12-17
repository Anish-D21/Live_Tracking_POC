export interface AdaptiveState {
  lastSentTs: number | null;
  lastSentHeading: number | null;
}

export interface AdaptiveSample {
  ts: number;
  speed_kmh: number;
  heading: number;
  accuracy_m: number;
}

export type AdaptiveReason =
  | 'initial'
  | 'jitter_filtered'
  | 'heading_turn'
  | 'fast_5s'
  | 'cruise_15s'
  | 'interval_wait';

export interface AdaptiveDecision {
  shouldSend: boolean;
  reason: AdaptiveReason;
  targetIntervalSec: number;
  headingDelta: number;
}

export function computeHeadingDelta(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export function getTargetIntervalSeconds(speedKmh: number): number {
  if (speedKmh > 15) return 5;
  if (speedKmh >= 3) return 15;
  return 15;
}

export function evaluateAdaptiveTelemetry(
  state: AdaptiveState,
  sample: AdaptiveSample,
): AdaptiveDecision {
  const targetIntervalSec = getTargetIntervalSeconds(sample.speed_kmh);
  const headingDelta =
    state.lastSentHeading === null
      ? 0
      : computeHeadingDelta(sample.heading, state.lastSentHeading);

  // Stationary anti-drift filter: ignore jitter if speed < 5 km/h or accuracy_m > 25
  if (sample.speed_kmh < 5 || sample.accuracy_m > 25) {
    return {
      shouldSend: false,
      reason: 'jitter_filtered',
      targetIntervalSec,
      headingDelta,
    };
  }

  if (state.lastSentTs === null) {
    return {
      shouldSend: true,
      reason: 'initial',
      targetIntervalSec,
      headingDelta,
    };
  }

  // Heading change > 15° while speed > 10 km/h -> immediate send
  if (sample.speed_kmh > 10 && headingDelta > 15) {
    return {
      shouldSend: true,
      reason: 'heading_turn',
      targetIntervalSec,
      headingDelta,
    };
  }

  const elapsedSec = sample.ts - state.lastSentTs;
  if (elapsedSec >= targetIntervalSec) {
    return {
      shouldSend: true,
      reason: sample.speed_kmh > 15 ? 'fast_5s' : 'cruise_15s',
      targetIntervalSec,
      headingDelta,
    };
  }

  return {
    shouldSend: false,
    reason: 'interval_wait',
    targetIntervalSec,
    headingDelta,
  };
}
