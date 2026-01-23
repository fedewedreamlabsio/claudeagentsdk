const UNIT_MS = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  y: 365 * 24 * 60 * 60 * 1000,
};

export const DEFAULT_SANDBOX_TIMEOUT_MS = 3 * UNIT_MS.h + 5 * UNIT_MS.m;

export function parseDurationMs(value, fallback = DEFAULT_SANDBOX_TIMEOUT_MS) {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
  if (value == null) {
    return fallback;
  }
  const text = String(value).trim();
  if (!text) {
    return fallback;
  }
  if (/^\d+(\.\d+)?$/.test(text)) {
    const numeric = Number(text);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
  }
  let total = 0;
  const regex = /(\d+(?:\.\d+)?)(ms|s|m|h|d|w|y)/gi;
  let match = regex.exec(text);
  while (match) {
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const factor = UNIT_MS[unit];
    if (Number.isFinite(amount) && factor) {
      total += amount * factor;
    }
    match = regex.exec(text);
  }
  return total > 0 ? Math.round(total) : fallback;
}
