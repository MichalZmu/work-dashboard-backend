import { z } from 'zod';
import { DailyGoal } from '../models/DailyGoal.js';
import { countCompletedDays, countDueDays, habiticaWeek, type HabiticaWeek } from './daily-week.js';
import { isUnsupportedGroupDaily, type HabiticaTask } from './habitica.js';
import {
    credentials, getData, headersFor, RoutinesContextChangedError, RoutinesIntegrationMissingError,
    RoutinesUpstreamError, validProfile,
} from './routines-habitica.js';

export const dailyGoalInputSchema = z.object({
    habiticaUserId: z.string().min(1), minimum: z.number().int().min(1).max(7),
}).strict();
export const dailyGoalAccountSchema = z.object({ habiticaUserId: z.string().min(1) }).strict();

export class DailyGoalIneligibleError extends Error {}

type Account = NonNullable<Awaited<ReturnType<typeof credentials>>>;
type RawDaily = HabiticaTask & { history?: unknown; nextDue?: unknown; startDate?: unknown };
export interface DailyGoalsRead {
    habiticaUserId: string;
    week: Pick<HabiticaWeek, 'startsAt' | 'endsAt'> | null;
    goals: { taskId: string; minimum: number; done: number | null }[];
}

const PROFILE = '/user?userFields=preferences.dayStart,preferences.timezoneOffset';

async function connectedAccount(owner: string, expectedId?: string): Promise<Account> {
    const account = await credentials(owner);
    if (!account) throw new RoutinesIntegrationMissingError('Połącz konto Habitica w Ustawieniach.');
    if (expectedId !== undefined && account.id !== expectedId) {
        throw new RoutinesContextChangedError('Połączone konto Habitica zmieniło się. Odśwież dane.');
    }
    return account;
}

async function assertUnchanged(owner: string, account: Account): Promise<void> {
    const current = await credentials(owner);
    if (current?.id !== account.id || current.key !== account.key) {
        throw new RoutinesContextChangedError('Połączone konto Habitica zmieniło się. Odśwież dane.');
    }
}

function validDailies(data: unknown): RawDaily[] {
    if (!Array.isArray(data) || data.some(task => typeof task?.id !== 'string')) {
        throw new RoutinesUpstreamError('Habitica dailies are invalid.');
    }
    return data;
}

function dayStartTimes(profile: unknown): number[] {
    const entries = (profile as { history?: { exp?: unknown } }).history?.exp;
    if (!Array.isArray(entries)) throw new RoutinesUpstreamError('Habitica day history is missing.');
    return entries.map(entry => new Date(entry?.date).getTime()).filter(Number.isFinite);
}

async function readProgress(account: Account, now: Date) {
    const headers = headersFor(account.id, account.key);
    const [profile, dailies] = await Promise.all([
        getData<unknown>(headers, `${PROFILE},history.exp`),
        getData<unknown>(headers, '/tasks/user?type=dailys'),
    ]);
    const { timezoneOffset, dayStart } = validProfile(profile).preferences;
    const week = habiticaWeek(now, timezoneOffset, dayStart);
    const dayStarts = dayStartTimes(profile);
    return {
        week: { startsAt: week.startsAt, endsAt: week.endsAt },
        done: new Map(validDailies(dailies).map(task => [task.id,
            isUnsupportedGroupDaily(task) ? null : countCompletedDays(task.history, dayStarts, week)])),
    };
}

export async function getDailyGoals(owner: string, now = new Date()): Promise<DailyGoalsRead> {
    const account = await connectedAccount(owner);
    const goals = await DailyGoal.find({ owner, habiticaUserId: account.id }).lean();
    // Without goals there is nothing to count, so Habitica's request limit is left untouched.
    const progress = goals.length ? await readProgress(account, now).catch(() => null) : null;
    await assertUnchanged(owner, account);
    return {
        habiticaUserId: account.id,
        week: progress?.week ?? null,
        goals: goals.filter(goal => !progress || progress.done.has(goal.taskId)).map(({ taskId, minimum }) => ({
            taskId, minimum, done: progress?.done.get(taskId) ?? null,
        })),
    };
}

export async function saveDailyGoal(owner: string, taskId: string, input: z.infer<typeof dailyGoalInputSchema>) {
    const account = await connectedAccount(owner, input.habiticaUserId);
    const task = await getData<HabiticaTask | null>(headersFor(account.id, account.key), `/tasks/${encodeURIComponent(taskId)}`);
    if (task?.type !== 'daily' || task.userId !== account.id || isUnsupportedGroupDaily(task)) {
        throw new DailyGoalIneligibleError('Dla tego zadania nie można ustawić tygodniowego minimum.');
    }
    await assertUnchanged(owner, account);
    const save = () => DailyGoal.updateOne({ owner, habiticaUserId: account.id, taskId },
        { $set: { minimum: input.minimum } }, { upsert: true, runValidators: true });
    try { await save(); }
    catch (error) {
        // Two simultaneous first saves can race on the unique index; the retry updates the winner.
        if ((error as { code?: number }).code !== 11000) throw error;
        await save();
    }
    return { taskId, minimum: input.minimum };
}

export async function deleteDailyGoal(owner: string, taskId: string, habiticaUserId: string) {
    await connectedAccount(owner, habiticaUserId);
    await DailyGoal.deleteOne({ owner, habiticaUserId, taskId });
    return { deleted: true };
}

export async function getDailySchedule(owner: string, taskId: string, now = new Date()): Promise<{ dueDays: number | null }> {
    const account = await connectedAccount(owner);
    const headers = headersFor(account.id, account.key);
    const { timezoneOffset, dayStart } = validProfile(await getData<unknown>(headers, PROFILE)).preferences;
    const week = habiticaWeek(now, timezoneOffset, dayStart);
    const dailies = validDailies(await getData<unknown>(headers, `/tasks/user?type=dailys&history=false&dueDate=${week.monday}`));
    await assertUnchanged(owner, account);
    const task = dailies.find(item => item.id === taskId);
    return { dueDays: task ? countDueDays(task, week, timezoneOffset) : null };
}
