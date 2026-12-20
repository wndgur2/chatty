export const SCHEDULE_REPEATS = [
  'none',
  'daily',
  'weekdays',
  'weekly',
] as const;
export type ScheduleRepeat = (typeof SCHEDULE_REPEATS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Minutes the zone is ahead of UTC at that instant. */
function offsetMinutes(date: Date, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

function weekdayIn(date: Date, zone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday: 'short',
  }).format(date);
}

/** Same wall-clock time `days` later in the zone (keeps 9:00 across DST). */
function addLocalDays(date: Date, days: number, zone: string): Date {
  const next = new Date(date.getTime() + days * DAY_MS);
  const drift = offsetMinutes(date, zone) - offsetMinutes(next, zone);
  return new Date(next.getTime() + drift * 60000);
}

/** A weekday schedule picked for Sat/Sun starts on the next weekday. */
export function firstSendAt(sendAt: Date, repeat: string, zone: string): Date {
  let first = sendAt;
  while (
    repeat === 'weekdays' &&
    ['Sat', 'Sun'].includes(weekdayIn(first, zone))
  )
    first = addLocalDays(first, 1, zone);
  return first;
}

/**
 * The next send time after `now` for a repeating schedule, or null when it
 * does not repeat. Skips missed runs (e.g. the server was down) so a
 * repeating message is sent once, not once per missed day.
 */
export function nextSendAt(
  sendAt: Date,
  repeat: string,
  zone: string,
  now: Date,
): Date | null {
  if (repeat !== 'daily' && repeat !== 'weekdays' && repeat !== 'weekly')
    return null;
  const step = repeat === 'weekly' ? 7 : 1;
  let next = addLocalDays(sendAt, step, zone);
  for (let i = 0; i < 3700; i++) {
    const weekend = ['Sat', 'Sun'].includes(weekdayIn(next, zone));
    if (next > now && !(repeat === 'weekdays' && weekend)) return next;
    next = addLocalDays(next, step, zone);
  }
  return null;
}
