/** When a repeating to-do comes round again. */
export const REPEATS = ['daily', 'weekdays', 'weekly'] as const;
export type Repeat = (typeof REPEATS)[number];

function parts(date: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(date)
      .map((x) => [x.type, x.value]),
  );
  return { weekday: p.weekday as string, wall: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) };
}

/** The next time after both `from` and `now`, at the same clock time where the person is (a clock change does not move it). */
export function nextOccurrence(from: Date, repeat: Repeat, now: Date, timeZone: string): Date {
  const start = parts(from, timeZone);
  const offset = start.wall - Math.floor(from.getTime() / 60_000) * 60_000;
  for (let days = repeat === 'weekly' ? 7 : 1; days < 4000; days += repeat === 'weekly' ? 7 : 1) {
    const wall = start.wall + days * 86_400_000;
    let at = new Date(wall - offset);
    at = new Date(at.getTime() - (parts(at, timeZone).wall - wall));
    const day = parts(at, timeZone).weekday;
    if (repeat === 'weekdays' && (day === 'Sat' || day === 'Sun')) continue;
    if (at > now) return at;
  }
  return new Date(now.getTime() + 86_400_000);
}
