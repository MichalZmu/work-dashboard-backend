import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DailyGoal } from '../models/DailyGoal.js';
import { User } from '../models/User.js';
import { query, response } from '../testing/unit-fixtures.js';
import { dailyGoalsRouter } from './daily-goals.routes.js';

const owner = '507f1f77bcf86cd799439011';
const account = 'e98ef1ab-8f68-4d30-83c5-a0c325a6f843';
const taskId = 'd105e108-11f5-4e40-9934-b8d4f9001254';
const other = 'd105e108-11f5-4e40-9934-b8d4f9001255';
const body = { habiticaUserId: account, minimum: 3 };
const daily = { id: taskId, type: 'daily', userId: account, group: { assignedUsers: [] } };

function invoke(method: string, path: string, values: any = {}) {
    const route = dailyGoalsRouter.stack.find((layer: any) => layer.route?.path === path && layer.route.methods[method])!.route!;
    const res = response();
    const req = { user: { userId: owner }, params: { taskId }, body: {}, ...values };
    return Promise.resolve(route.stack.at(-1)!.handle(req as any, res, () => {})).then(() => res);
}
const connected = { habiticaUserId: account, habiticaApiKey: 'key' };
function users(t: TestContext, ...values: any[]) {
    let index = 0;
    t.mock.method(User, 'findById', () => query(values[Math.min(index++, values.length - 1)]));
}
function upstream(t: TestContext, values: { profile?: unknown; dailies?: unknown; task?: unknown; status?: number }) {
    return t.mock.method(globalThis, 'fetch', async (input: any) => {
        const url = String(input);
        if (values.status) return new Response('{}', { status: values.status });
        const data = url.includes('/user?userFields') ? values.profile ?? { preferences: {}, history: { exp: [] } }
            : url.includes('type=dailys') ? values.dailies : values.task;
        return Response.json({ success: true, data });
    });
}
const goals = (t: TestContext, ...ids: string[]) =>
    t.mock.method(DailyGoal, 'find', () => query(ids.map(id => ({ taskId: id, minimum: 3 }))));

test('progress lists goals of existing dailies without exposing history', async t => {
    users(t, connected);
    const find = goals(t, taskId, other, 'deleted');
    const now = Date.now();
    upstream(t, {
        profile: { preferences: { dayStart: 0, timezoneOffset: 0 }, history: { exp: [{ date: new Date(now - 1).toISOString() }, null, { date: 'bad' }] } },
        dailies: [{ ...daily, history: [{ date: now, completed: true }] }, { ...daily, id: other, group: { id: 'team' }, history: [] }],
    });
    const result = await invoke('get', '/');
    assert.equal(result.statusCode, 200);
    assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.deepEqual(result.body.goals, [{ taskId, minimum: 3, done: 1 }, { taskId: other, minimum: 3, done: null }]);
    assert.deepEqual(Object.keys(result.body.week), ['startsAt', 'endsAt']);
    assert.deepEqual(find.mock.calls[0]!.arguments, [{ owner, habiticaUserId: account }]);
});

test('accounts without goals do not call Habitica', async t => {
    users(t, connected);
    goals(t);
    const fetch = upstream(t, {});
    assert.deepEqual((await invoke('get', '/')).body, { habiticaUserId: account, week: null, goals: [] });
    assert.equal(fetch.mock.callCount(), 0);
});

test('unavailable or malformed Habitica data keeps goals with unknown progress', async t => {
    users(t, connected);
    goals(t, taskId);
    for (const values of [{ status: 503 }, { dailies: null }, { dailies: [null] }, { profile: { preferences: {} }, dailies: [] }]) {
        const mock = upstream(t, values);
        assert.deepEqual((await invoke('get', '/')).body, { habiticaUserId: account, week: null, goals: [{ taskId, minimum: 3, done: null }] });
        mock.mock.restore();
    }
});

test('a changed or missing account is a conflict', async t => {
    goals(t);
    const changes = [
        [{ ...connected, habiticaUserId: null }], [connected, { ...connected, habiticaUserId: 'other' }],
        [connected, { ...connected, habiticaApiKey: 'other' }], [connected, { ...connected, habiticaUserId: null }],
    ];
    for (const [index, values] of changes.entries()) {
        const mock = (() => { let i = 0; return t.mock.method(User, 'findById', () => query(values[Math.min(i++, values.length - 1)])); })();
        const result = await invoke('get', '/');
        assert.equal(result.statusCode, 409);
        assert.equal(result.body.code, index === 0 ? 'INTEGRATION_MISSING' : 'CONTEXT_CHANGED');
        mock.mock.restore();
    }
});

test('saving validates the range, account and task', async t => {
    users(t, connected);
    const update = t.mock.method(DailyGoal, 'updateOne', async () => ({}));
    let mock = upstream(t, { task: daily });
    for (const minimum of [0, 8, 2.5, '3', null]) {
        assert.equal((await invoke('put', '/:taskId', { body: { ...body, minimum } })).statusCode, 400);
    }
    assert.equal((await invoke('put', '/:taskId', { body, params: { taskId: 'bad' } })).statusCode, 400);
    assert.equal((await invoke('put', '/:taskId', { body: { ...body, habiticaUserId: 'other' } })).body.code, 'CONTEXT_CHANGED');
    assert.equal(update.mock.callCount(), 0);
    assert.deepEqual((await invoke('put', '/:taskId', { body })).body, { taskId, minimum: 3 });
    assert.deepEqual(update.mock.calls[0]!.arguments, [{ owner, habiticaUserId: account, taskId },
        { $set: { minimum: 3 } }, { upsert: true, runValidators: true }]);
    mock.mock.restore();
    for (const task of [null, { ...daily, type: 'todo' }, { ...daily, userId: 'other' }, { ...daily, group: { id: 'team' } }]) {
        mock = upstream(t, { task });
        assert.equal((await invoke('put', '/:taskId', { body })).body.code, 'DAILY_INELIGIBLE');
        mock.mock.restore();
    }
    upstream(t, { status: 503 });
    assert.equal((await invoke('put', '/:taskId', { body })).statusCode, 502);
    assert.equal(update.mock.callCount(), 1);
});

test('a simultaneous first save is retried and other storage errors are reported', async t => {
    users(t, connected);
    upstream(t, { task: daily });
    let calls = 0;
    const update = t.mock.method(DailyGoal, 'updateOne', async () => { if (calls++ === 0) throw Object.assign(new Error('duplicate'), { code: 11000 }); return {}; });
    assert.equal((await invoke('put', '/:taskId', { body })).statusCode, 200);
    assert.equal(calls, 2);
    update.mock.restore();
    t.mock.method(DailyGoal, 'updateOne', async () => { throw new Error('storage'); });
    const failed = await invoke('put', '/:taskId', { body });
    assert.equal(failed.statusCode, 500);
    assert.doesNotMatch(JSON.stringify(failed.body), /storage/);
});

test('deleting is scoped to the account and every endpoint requires a user', async t => {
    users(t, connected);
    const remove = t.mock.method(DailyGoal, 'deleteOne', async () => ({ deletedCount: 0 }));
    assert.deepEqual((await invoke('delete', '/:taskId', { body: { habiticaUserId: account } })).body, { deleted: true });
    assert.deepEqual(remove.mock.calls[0]!.arguments, [{ owner, habiticaUserId: account, taskId }]);
    assert.equal((await invoke('get', '/', { user: undefined })).statusCode, 401);
});

test('schedule asks Habitica about Monday and tolerates an unknown daily', async t => {
    users(t, connected);
    const fetch = upstream(t, { dailies: [{ ...daily, isDue: true, nextDue: [] }] });
    assert.deepEqual((await invoke('get', '/:taskId/schedule')).body, { dueDays: 1 });
    assert.match(String(fetch.mock.calls.at(-1)!.arguments[0]), /type=dailys&history=false&dueDate=\d{4}-\d\d-\d\d$/);
    assert.deepEqual((await invoke('get', '/:taskId/schedule', { params: { taskId: other } })).body, { dueDays: null });
});
