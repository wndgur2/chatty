import { isValidTimeZone, nextSendAt } from '../services/schedule-time';

describe('nextSendAt', () => {
  const at = (iso: string) => new Date(iso);

  it('does not repeat a one-off message', () => {
    expect(
      nextSendAt(
        at('2026-12-21T00:00:00Z'),
        'none',
        'Asia/Seoul',
        at('2026-12-21T00:00:01Z'),
      ),
    ).toBeNull();
  });

  it('moves a daily message to the next day', () => {
    expect(
      nextSendAt(
        at('2026-12-21T00:00:00Z'),
        'daily',
        'Asia/Seoul',
        at('2026-12-21T00:00:01Z'),
      ),
    ).toEqual(at('2026-12-22T00:00:00Z'));
  });

  it('sends a missed daily message once, then keeps the time of day', () => {
    // Server was down for three days.
    expect(
      nextSendAt(
        at('2026-12-18T00:00:00Z'),
        'daily',
        'Asia/Seoul',
        at('2026-12-21T05:00:00Z'),
      ),
    ).toEqual(at('2026-12-22T00:00:00Z'));
  });

  it('skips the weekend in the user zone for weekday repeats', () => {
    // Fri 2026-12-25 09:00 in Seoul → next is Mon 2026-12-28 09:00 Seoul.
    expect(
      nextSendAt(
        at('2026-12-25T00:00:00Z'),
        'weekdays',
        'Asia/Seoul',
        at('2026-12-25T00:00:01Z'),
      ),
    ).toEqual(at('2026-12-28T00:00:00Z'));
  });

  it('moves a weekly message seven days on', () => {
    expect(
      nextSendAt(
        at('2026-12-21T00:00:00Z'),
        'weekly',
        'UTC',
        at('2026-12-21T00:00:01Z'),
      ),
    ).toEqual(at('2026-12-28T00:00:00Z'));
  });

  it('keeps 9:00 local across a daylight saving change', () => {
    // 2027-03-13 09:00 New York (EST, UTC-5) → 03-14 09:00 EDT (UTC-4).
    expect(
      nextSendAt(
        at('2027-03-13T14:00:00Z'),
        'daily',
        'America/New_York',
        at('2027-03-13T14:00:01Z'),
      ),
    ).toEqual(at('2027-03-14T13:00:00Z'));
  });

  it('checks time zone names', () => {
    expect(isValidTimeZone('Asia/Seoul')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
  });
});
