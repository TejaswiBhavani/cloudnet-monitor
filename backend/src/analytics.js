/** Pure calculations: no database, network or clock access, so they are easy to test. */

/**
 * Per-second rate between two SNMP counter readings.
 * Returns null when it cannot be known, for example after the device restarted.
 */
function counterRate(previous, current, seconds, bits = 64) {
  if (previous === undefined || current === undefined || previous === null || current === null || seconds <= 0) return null;
  let delta = BigInt(current) - BigInt(previous);
  if (delta < 0n) {
    // A 32-bit counter rolls over every 34 seconds at 1 Gbit/s; a 64-bit one never does in practice.
    if (bits !== 32) return null;
    delta += 1n << 32n;
  }
  return Number(delta) / seconds;
}

/**
 * Learns what is normal for one metric with an exponentially weighted mean and variance,
 * and reports how many standard deviations a new value is away from it.
 */
class Baseline {
  constructor({ alpha = 0.05, warmup = 30, threshold = 4, strikes = 3, floor = 1 } = {}) {
    Object.assign(this, { alpha, warmup, threshold, strikes, floor });
    this.count = 0;
    this.mean = 0;
    this.variance = 0;
    this.streak = 0;
    this.anomalous = false;
  }

  add(value) {
    const deviation = Math.max(Math.sqrt(this.variance), this.floor);
    const score = this.count >= this.warmup ? (value - this.mean) / deviation : 0;
    const unusual = Math.abs(score) > (this.anomalous ? this.threshold / 2 : this.threshold);
    // Several readings in a row are needed to raise or clear, so one odd reading is ignored.
    this.streak = unusual === this.anomalous ? 0 : this.streak + 1;
    if (this.streak >= this.strikes) {
      this.anomalous = unusual;
      this.streak = 0;
    }
    // Learn slowly from unusual values, so a long fault does not quickly become "normal".
    const alpha = this.count < this.warmup ? 1 / (this.count + 1) : unusual ? this.alpha / 20 : this.alpha;
    const difference = value - this.mean;
    this.mean += alpha * difference;
    this.variance = (1 - alpha) * (this.variance + alpha * difference * difference);
    this.count += 1;
    return { score, anomalous: this.anomalous, expected: this.mean };
  }
}

/**
 * Fits a straight line through [{ t: ms, value }] and works out when it reaches the limit.
 * Returns null unless the metric is clearly climbing, because a forecast from noise is worse than none.
 */
function forecast(points, limit, { minPoints = 24, minFit = 0.7 } = {}) {
  if (points.length < minPoints) return null;
  const start = points[0].t;
  const hours = points.map((p) => (p.t - start) / 3600000);
  const n = points.length;
  const meanX = hours.reduce((a, b) => a + b, 0) / n;
  const meanY = points.reduce((a, p) => a + p.value, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  points.forEach((p, i) => {
    sxx += (hours[i] - meanX) ** 2;
    sxy += (hours[i] - meanX) * (p.value - meanY);
    syy += (p.value - meanY) ** 2;
  });
  if (!sxx || !syy) return null;
  const slope = sxy / sxx;
  const fit = (sxy * sxy) / (sxx * syy);
  if (slope <= 0 || fit < minFit) return null;
  const now = meanY + slope * (hours[n - 1] - meanX);
  if (now >= limit) return null;
  return { current: now, perHour: slope, fit, hoursToLimit: (limit - now) / slope, limit };
}

/** The highest device above this one that is down, or null when the fault is its own. */
function rootCause(deviceId, parents, isDown) {
  let cause = null;
  const seen = new Set([deviceId]);
  for (let id = parents.get(deviceId); id && !seen.has(id); id = parents.get(id)) {
    seen.add(id);
    if (isDown(id)) cause = id;
  }
  return cause;
}

module.exports = { counterRate, Baseline, forecast, rootCause };
