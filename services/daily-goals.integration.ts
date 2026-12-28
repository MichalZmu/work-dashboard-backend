import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { DailyGoal } from '../models/DailyGoal.js';
import { User } from '../models/User.js';
import { deleteDailyGoal, getDailyGoals, saveDailyGoal } from './daily-goals.js';

test('daily goals persist per owner and Habitica account', async t => {
    const mongo = await MongoMemoryServer.create({ instance: { ip: '127.0.0.1' } });
    t.after(async () => { await mongoose.disconnect(); await mongo.stop(); });
    await mongoose.connect(mongo.getUri());
    await DailyGoal.init();
    const [first, second] = [randomUUID(), randomUUID()];
    const [owner, other] = await User.create([
        { email: 'goal@example.test', password: 'hash', habiticaUserId: first, habiticaApiKey: 'key' },
        { email: 'other-goal@example.test', password: 'hash', habiticaUserId: first, habiticaApiKey: 'key' },
    ]);
    const ownerId = String(owner!._id);
    const taskId = randomUUID();
    t.mock.method(globalThis, 'fetch', async (url: any, init: any) => {
        const task = { id: taskId, type: 'daily', userId: init.headers['x-api-user'], history: [{ date: Date.now(), completed: true }] };
        return Response.json({ success: true, data: String(url).includes('/user?userFields')
            ? { preferences: {}, history: { exp: [] } } : String(url).includes('type=dailys') ? [task] : task });
    });
    const read = async (id = ownerId) => (await getDailyGoals(id)).goals;

    await Promise.all([4, 4, 4].map(minimum => saveDailyGoal(ownerId, taskId, { habiticaUserId: first, minimum })));
    assert.equal(await DailyGoal.countDocuments(), 1);
    await saveDailyGoal(ownerId, taskId, { habiticaUserId: first, minimum: 2 });
    assert.deepEqual(await read(), [{ taskId, minimum: 2, done: 1 }]);
    assert.deepEqual(await read(String(other!._id)), []);

    await User.updateOne({ _id: ownerId }, { habiticaUserId: second });
    assert.deepEqual(await read(), []);
    await assert.rejects(deleteDailyGoal(ownerId, taskId, first));
    await User.updateOne({ _id: ownerId }, { habiticaUserId: first });
    assert.deepEqual(await read(), [{ taskId, minimum: 2, done: 1 }]);
    await deleteDailyGoal(ownerId, taskId, first);
    await deleteDailyGoal(ownerId, taskId, first);
    assert.deepEqual(await read(), []);
});
