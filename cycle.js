const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const RESET_HOUR = 5;

function getResetCycleKey(nowMs = Date.now()) {
  const shifted = new Date(nowMs + DHAKA_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const date = shifted.getUTCDate();
  const hour = shifted.getUTCHours();

  const cycleDate = new Date(Date.UTC(year, month, hour < RESET_HOUR ? date - 1 : date));
  const y = cycleDate.getUTCFullYear();
  const m = String(cycleDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(cycleDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}-05AM`;
}

function getNextResetInfo(nowMs = Date.now()) {
  const shifted = new Date(nowMs + DHAKA_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const date = shifted.getUTCDate();
  const hour = shifted.getUTCHours();

  const targetDay = hour < RESET_HOUR ? date : date + 1;
  const nextResetDhakaAsUtcMs = Date.UTC(year, month, targetDay, RESET_HOUR, 0, 0);
  const nextResetRealMs = nextResetDhakaAsUtcMs - DHAKA_OFFSET_MS;
  const diffMs = Math.max(0, nextResetRealMs - nowMs);

  const hoursLeft = Math.floor(diffMs / (60 * 60 * 1000));
  const minsLeft = Math.floor((diffMs % (60 * 60 * 1000)) / (60 * 1000));

  return {
    cycleKey: getResetCycleKey(nowMs),
    remainingText: `${hoursLeft} ঘণ্টা ${minsLeft} মিনিট`,
    label: "প্রতিদিন ভোর ৫:০০ AM (BD)",
  };
}

module.exports = { getResetCycleKey, getNextResetInfo };
