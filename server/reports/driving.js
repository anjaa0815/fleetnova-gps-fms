// Driving behaviour from a vehicle's time-ordered GPS points: speeding, harsh braking, harsh acceleration, and a
// 0-100 score built from them.
//
// GPS trackers report speed, not acceleration, so harsh events are read from the speed change between two
// consecutive reports that are close in time. Trackers that report only every 30 s or more cannot show a harsh
// event at all (the change is averaged away), so such pairs are ignored rather than guessed.
export const HARSH_BRAKE_KMH_PER_S = 9; // about 2.5 m/s2
export const HARSH_ACCEL_KMH_PER_S = 8; // about 2.2 m/s2
export const MIN_PAIR_MS = 1000;
export const MAX_PAIR_MS = 15 * 1000;
export const MIN_BRAKE_FROM_KMH = 20; // from walking pace the numbers are noise
export const SPEEDING_CONFIRM_REPORTS = 2; // one speed spike is not speeding (same rule as the live alert)
export const MAX_SPEEDING_STEP_MS = 2 * 60 * 1000; // a silent tracker does not count as speeding for the whole silence
export const MIN_SCORE_KM = 5; // a score over less driving than this says nothing

const round = (n, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

// Incremental, like the trip analyzer: push() points in time order, then finish().
// speedLimit: km/h, 0 = speeding is not measured
export function createBehaviorTracker({ speedLimit = 0 } = {}) {
  let prev = null;
  let overStreak = 0;
  let speedingEvents = 0;
  let speedingMs = 0;
  let harshBrake = 0;
  let harshAccel = 0;
  let braking = false; // inside one continuous braking / accelerating action: counted once
  let accelerating = false;

  const push = (p) => {
    if (prev) {
      const dt = p.timestamp - prev.timestamp;
      if (dt >= MIN_PAIR_MS && dt <= MAX_PAIR_MS) {
        const rate = (p.speed - prev.speed) / (dt / 1000); // km/h per second, negative while braking
        const hardBrake = prev.speed >= MIN_BRAKE_FROM_KMH && -rate >= HARSH_BRAKE_KMH_PER_S;
        const hardAccel = rate >= HARSH_ACCEL_KMH_PER_S;
        if (hardBrake && !braking) harshBrake += 1;
        if (hardAccel && !accelerating) harshAccel += 1;
        braking = hardBrake;
        accelerating = hardAccel;
      } else {
        braking = false;
        accelerating = false;
      }
    }

    if (speedLimit > 0 && p.speed > speedLimit) {
      overStreak += 1;
      if (overStreak === SPEEDING_CONFIRM_REPORTS) speedingEvents += 1;
      // the time since the previous report counts once speeding is confirmed
      if (prev && overStreak >= SPEEDING_CONFIRM_REPORTS) speedingMs += Math.min(p.timestamp - prev.timestamp, MAX_SPEEDING_STEP_MS);
    } else {
      overStreak = 0;
    }
    prev = p;
  };

  const finish = () => ({
    speedingEvents,
    speedingMin: round(speedingMs / 60000, 1),
    harshBrake,
    harshAccel
  });

  return { push, finish };
}

export const gradeOf = (score) => (score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 60 ? 'C' : 'D');

// 100 minus three penalties, each capped so that one bad habit cannot hide the others:
//   speeding   up to 40   (20 % of the driving time over the limit = the full 40)
//   harsh      up to 35   (14 harsh events per 100 km = the full 35)
//   idling     up to 15   (30 % of the engine-on time standing still = the full 15)
// Returns null when there is too little driving to judge.
export function scoreDriving({ distanceKm, drivingMin, idleMin, speedingMin, harshBrake, harshAccel }) {
  if (!(distanceKm >= MIN_SCORE_KM)) return null;
  const speedingPct = drivingMin > 0 ? Math.min(100, (speedingMin / drivingMin) * 100) : 0;
  const harshPer100 = ((harshBrake + harshAccel) / distanceKm) * 100;
  const engineOn = drivingMin + idleMin;
  const idlePct = engineOn > 0 ? (idleMin / engineOn) * 100 : 0;

  const penalty = Math.min(40, speedingPct * 2) + Math.min(35, harshPer100 * 2.5) + Math.min(15, idlePct * 0.5);
  const score = Math.max(0, Math.round(100 - penalty));
  return { score, grade: gradeOf(score) };
}

// share of the engine-on time spent standing still, in percent
export const idlePercent = (drivingMin, idleMin) => {
  const engineOn = drivingMin + idleMin;
  return engineOn > 0 ? round((idleMin / engineOn) * 100, 1) : 0;
};
