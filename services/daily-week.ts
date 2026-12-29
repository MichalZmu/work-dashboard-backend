import { habiticaDay } from './routines-habitica.js';

const DAY = 86_400_000;

export interface HabiticaWeek {
    startsAt: string;
    endsAt: string;
    /** Calendar date of Monday in the Habitica account's timezone. */
    monday: string;
}

function localDate(time: number, timezoneOffset: number): string {
    return new Date(time - timezoneOffset * 60_000).toISOString().slice(0, 10);
}

export function habiticaWeek(now: Date, timezoneOffset: number, dayStart: number): HabiticaWeek {
    const today = Date.parse(habiticaDay(now, timezoneOffset, dayStart).startsAt);
    const weekday = new Date(today - timezoneOffset * 60_000).getUTCDay();
    const start = today - ((weekday + 6) % 7) * DAY;
    return {
        startsAt: new Date(start).toISOString(),
        endsAt: new Date(start + 7 * DAY).toISOString(),
        monday: localDate(start, timezoneOffset),
    };
}

/**
 * Counts distinct completed days, or returns null when the history cannot be trusted.
 * Habitica dates a Daily ticked for yesterday with the click time and only then starts the new
 * day, so a completion followed by a day start on the same day belongs to the previous day.
 */
export function countCompletedDays(history: unknown, dayStarts: number[], week: HabiticaWeek): number | null {
    if (!Array.isArray(history)) return null;
    const start = Date.parse(week.startsAt);
    const dayOf = (time: number) => Math.floor((time - start) / DAY);
    const days = new Set<number>();
    for (const entry of history) {
        // Habitica keeps occasional null entries and compresses old ones without `completed`.
        if (entry?.completed !== true) continue;
        if (typeof entry.date !== 'number' || !Number.isFinite(entry.date)) return null;
        const clicked = dayOf(entry.date);
        const forYesterday = dayStarts.some(time => time > entry.date && dayOf(time) === clicked);
        const day = forYesterday ? clicked - 1 : clicked;
        if (day >= 0 && day < 7) days.add(day);
    }
    return days.size;
}

/** Counts this week's due days from a Daily that Habitica evaluated for Monday. */
export function countDueDays(
    task: { isDue?: unknown; nextDue?: unknown; startDate?: unknown }, week: HabiticaWeek, timezoneOffset: number,
): number | null {
    if (typeof task.isDue !== 'boolean' || !Array.isArray(task.nextDue)) return null;
    const times = task.nextDue.map(value => Date.parse(String(value)));
    if (times.some(time => !Number.isFinite(time))) return null;
    const sunday = new Date(Date.parse(week.monday) + 6 * DAY).toISOString().slice(0, 10);
    // Habitica may list weekdays from the starting week that precede the start date.
    const startTime = Date.parse(String(task.startDate));
    const firstDate = Number.isFinite(startTime) ? localDate(startTime, timezoneOffset) : week.monday;
    const dates = new Set(times.map(time => localDate(time, timezoneOffset))
        .filter(date => date > week.monday && date <= sunday && date >= firstDate));
    return dates.size + (task.isDue ? 1 : 0);
}
