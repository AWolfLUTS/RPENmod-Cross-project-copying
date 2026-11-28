// Beat math matching RPEN's core/beat.mjs: [whole, numerator, denominator]
// with a 19200 denominator and GCD reduction. Never depends on internals.
const DENOMINATOR = 19200;

function beatValue(beat) {
  if (!Array.isArray(beat) || beat.length !== 3 || !beat.every(Number.isSafeInteger) || beat[2] <= 0) {
    throw new Error('无效拍数');
  }
  return beat[0] + beat[1] / beat[2];
}

export function safeBeatValue(beat) {
  try { return beatValue(beat); }
  catch { return Number.NaN; }
}

export function fromNumber(value, denominator = DENOMINATOR) {
  if (!Number.isFinite(value) || !Number.isSafeInteger(denominator) || denominator <= 0) throw new Error('无效拍数');
  const total = Math.round(value * denominator);
  if (!Number.isSafeInteger(total)) throw new Error('拍数超出范围');
  const whole = Math.floor(total / denominator);
  const numerator = total - whole * denominator;
  let divisor = denominator;
  let remainder = numerator;
  while (remainder) {
    const next = divisor % remainder;
    divisor = remainder;
    remainder = next;
  }
  return [whole, numerator / divisor, denominator / divisor];
}

// Canonical text form: `3:3/8` (whole:numerator/denominator).
export function toBeatText(value) {
  if (!Number.isFinite(value)) return '';
  try {
    const [whole, numerator, denominator] = fromNumber(value);
    return whole + ':' + numerator + '/' + denominator;
  } catch {
    return String(value);
  }
}

// Clone an item and translate startTime/endTime by a beat delta.
export function shiftItem(item, delta) {
  const copy = structuredClone(item);
  if (!Number.isFinite(delta) || delta === 0) return copy;
  const start = safeBeatValue(copy.startTime);
  const end = safeBeatValue(copy.endTime);
  if (Number.isFinite(start)) copy.startTime = fromNumber(start + delta);
  if (Number.isFinite(end)) copy.endTime = fromNumber(end + delta);
  return copy;
}

// Clone a noise area and translate appear/disappear plus every track event.
export function shiftNoiseArea(area, delta) {
  const copy = structuredClone(area);
  if (!Number.isFinite(delta) || delta === 0) return copy;
  for (const key of ['appearTime', 'disappearTime']) {
    const value = safeBeatValue(copy[key]);
    if (Number.isFinite(value)) copy[key] = fromNumber(value + delta);
  }
  for (const type of ['activeIntervals', 'moveXEvents', 'moveYEvents', 'rotateEvents', 'scaleXEvents', 'scaleYEvents']) {
    if (!Array.isArray(copy[type])) continue;
    copy[type] = copy[type].map(event => {
      const next = structuredClone(event);
      const start = safeBeatValue(next.startTime);
      const end = safeBeatValue(next.endTime);
      if (Number.isFinite(start)) next.startTime = fromNumber(start + delta);
      if (Number.isFinite(end)) next.endTime = fromNumber(end + delta);
      return next;
    });
  }
  return copy;
}
