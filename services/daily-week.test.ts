import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countCompletedDays, countDueDays, habiticaWeek } from './daily-week.js';

const at = (value: string) => Date.parse(value);
const done = (value: string) => ({ date: at(value), value: 1, isDue: true, completed: true });
// Warsaw winter time; the Habitica day starts at 03:00.
const week = habiticaWeek(new Date('2026-12-30T12:00:00Z'), -60, 3);

test('week runs from Monday to Sunday in the Habitica timezone and custom day start', () => {
    assert.deepEqual(week, { startsAt: '2026-12-28T02:00:00.000Z', endsAt: '2027-01-04T02:00:00.000Z', monday: '2026-12-28' });
    assert.equal(habiticaWeek(new Date('2026-12-28T01:59:59Z'), -60, 3).monday, '2026-12-21');
    assert.equal(habiticaWeek(new Date('2026-12-28T02:00:00Z'), -60, 3).monday, '2026-12-28');
    assert.equal(habiticaWeek(new Date('2027-01-03T23:00:00Z'), 0, 0).monday, '2026-12-28');
    assert.equal(habiticaWeek(new Date('2027-01-04T04:59:59Z'), 300, 0).monday, '2026-12-28');
    assert.equal(habiticaWeek(new Date('2027-01-04T05:00:00Z'), 300, 0).monday, '2027-01-04');
});

test('completed days are counted once and only inside the week', () => {
    assert.equal(countCompletedDays([
        null, { date: at('2026-12-29T12:00:00Z'), completed: false }, { date: at('2026-12-29T12:00:00Z'), value: 2 },
        done('2026-12-28T01:59:59Z'), done('2026-12-28T02:00:00Z'), done('2026-12-28T20:00:00Z'),
        done('2027-01-04T01:59:59Z'), done('2027-01-04T02:00:00Z'),
    ], [], week), 2);
    assert.equal(countCompletedDays([], [], week), 0);
});

test('a completion followed by a day start belongs to yesterday', () => {
    const tuesdayStart = at('2026-12-29T07:00:00Z');
    const yesterdayAndToday = [done('2026-12-29T06:59:00Z'), done('2026-12-29T18:00:00Z')];
    assert.equal(countCompletedDays(yesterdayAndToday, [tuesdayStart], week), 2);
    assert.equal(countCompletedDays(yesterdayAndToday, [], week), 1);
    // A later day's start does not move the completion.
    assert.equal(countCompletedDays([done('2026-12-28T06:00:00Z')], [tuesdayStart], week), 1);
    // Sunday's Daily ticked on Monday belongs to the previous week, and next Monday's to this one.
    assert.equal(countCompletedDays([done('2026-12-28T06:00:00Z')], [at('2026-12-28T06:01:00Z')], week), 0);
    assert.equal(countCompletedDays([done('2027-01-04T06:00:00Z')], [at('2027-01-04T06:01:00Z')], week), 1);
});

test('unreliable history has no count', () => {
    for (const history of [undefined, null, {}, [{ completed: true, date: '2026-12-29' }], [{ completed: true, date: NaN }]]) {
        assert.equal(countCompletedDays(history, [], week), null);
    }
});

test('due days cover Monday and the remaining scheduled dates of the week', () => {
    const task = { isDue: true, startDate: '2026-12-01T23:00:00.000Z', nextDue: [
        '2026-12-29T23:00:00.000Z', '2026-12-31T23:00:00.000Z', '2027-01-03T23:00:00.000Z', '2027-01-05T23:00:00.000Z',
    ] };
    assert.equal(countDueDays(task, week, -60), 3);
    assert.equal(countDueDays({ ...task, isDue: false }, week, -60), 2);
    assert.equal(countDueDays({ ...task, isDue: false, startDate: '2026-12-30T23:00:00.000Z' }, week, -60), 1);
    assert.equal(countDueDays({ ...task, startDate: undefined }, week, -60), 3);
    assert.equal(countDueDays({ nextDue: [] }, week, -60), null);
    assert.equal(countDueDays({ isDue: true }, week, -60), null);
    assert.equal(countDueDays({ isDue: true, nextDue: ['bad'] }, week, -60), null);
});
