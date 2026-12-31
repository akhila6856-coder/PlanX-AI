import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from './server.js';
import { createGeminiService } from './services/geminiService.js';
import { createNotificationStore, hashEndpoint } from './services/notificationStore.js';
import { createPushService } from './services/pushService.js';
import {
  buildRemindersForPlan,
  createReminderScheduler,
  localDateTimeToUtcMs
} from './services/reminderEngine.js';
import {
  extractJsonObject,
  validateTaskList,
  validatePlanResponse,
  validateReplanResponse
} from './utils/aiResponseValidator.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(`  -> ${err.message}`);
  }
}

const createMockClient = (respond) => ({
  models: {
    generateContent: async (args) => respond(args)
  }
});

const startTestServer = async (app) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
};

async function runTests() {
  console.log('=== PlanX AI Backend Test Suite ===\n');

  // --- 1. Validator Tests ---
  await test('Validator: extractJsonObject handles raw JSON and markdown fences, rejects bad JSON', async () => {
    assert.deepEqual(extractJsonObject('{"tasks":[]}'), { tasks: [] });
    assert.deepEqual(extractJsonObject('```json\n{"tasks":[]}\n```'), { tasks: [] });
    assert.throws(() => extractJsonObject('not json at all'), /valid JSON/i);
    assert.throws(() => extractJsonObject(''), /empty response/i);
    assert.throws(() => extractJsonObject('[1,2,3]'), /JSON object/i);
  });

  await test('Validator: strips AI-generated dates/times/priorities/statuses from tasks', async () => {
    const clean = validateTaskList([
      {
        id: 't1',
        title: 'Study linear regression',
        description: 'Core theory',
        duration: 60,
        difficulty: 'Hard',
        isCore: true,
        dependency: null,
        date: '2099-01-01',
        startTime: '03:00',
        endTime: '04:00',
        priority: 'Low',
        status: 'completed'
      }
    ]);
    assert.equal(clean.length, 1);
    assert.equal(clean[0].date, undefined);
    assert.equal(clean[0].startTime, undefined);
    assert.equal(clean[0].endTime, undefined);
    assert.equal(clean[0].priority, undefined);
    assert.equal(clean[0].status, undefined);
  });

  await test('Validator: rejects invalid durations, bad difficulty, missing title, duplicate IDs, bad deps, and cycles', async () => {
    assert.throws(() => validateTaskList([]), /zero tasks/i);
    assert.throws(() => validateTaskList([{ id: 't1', title: '', duration: 30, difficulty: 'Easy', isCore: false }]), /title/i);
    assert.throws(() => validateTaskList([{ id: 't1', title: 'A', duration: 999, difficulty: 'Easy', isCore: false }]), /duration/i);
    assert.throws(() => validateTaskList([{ id: 't1', title: 'A', duration: 30, difficulty: 'Extreme', isCore: false }]), /difficulty/i);
    assert.throws(() => validateTaskList([
      { id: 't1', title: 'A', duration: 30, difficulty: 'Easy', isCore: false },
      { id: 't1', title: 'B', duration: 30, difficulty: 'Easy', isCore: false }
    ]), /duplicate/i);
    assert.throws(() => validateTaskList([
      { id: 't1', title: 'A', duration: 30, difficulty: 'Easy', isCore: false, dependency: 'missing' }
    ]), /unknown dependency/i);
    assert.throws(() => validateTaskList([
      { id: 't1', title: 'A', duration: 30, difficulty: 'Easy', isCore: false, dependency: 't3' },
      { id: 't2', title: 'B', duration: 30, difficulty: 'Easy', isCore: false, dependency: 't1' },
      { id: 't3', title: 'C', duration: 30, difficulty: 'Easy', isCore: false, dependency: 't2' }
    ]), /circular/i);
  });

  await test('Validator: replan protects locked (completed/skipped) task IDs', async () => {
    const lockedIds = new Set(['t1']);
    const pendingIds = new Set(['t2']);
    assert.throws(() => validateReplanResponse({
      reasoning: 'test',
      decisionLog: ['test'],
      tasks: [{ id: 't1', title: 'Hacked completed', duration: 30, difficulty: 'Easy', isCore: false }]
    }, { lockedIds, pendingIds }), /locked task/i);

    assert.throws(() => validateReplanResponse({
      reasoning: 'test',
      decisionLog: ['test'],
      skipTaskIds: ['t1'],
      tasks: [{ id: 't2', title: 'Pending', duration: 30, difficulty: 'Easy', isCore: false }]
    }, { lockedIds, pendingIds }), /locked task/i);

    const ok = validateReplanResponse({
      reasoning: 'Adjusted pending work',
      decisionLog: ['Shrunk t2'],
      skipTaskIds: [],
      deadlineAdjustmentMinutes: -60,
      tasks: [{ id: 't2', title: 'Pending', duration: 45, difficulty: 'Medium', isCore: true, dependency: 't1' }]
    }, { lockedIds, pendingIds });
    assert.equal(ok.tasks[0].dependency, 't1');
    assert.equal(ok.deadlineAdjustmentMinutes, -60);
  });

  // --- 2. Gemini Service Tests (Mocked & Missing Key) ---
  await test('GeminiService: missing API key throws 503 AI_UNAVAILABLE without leaking secrets', async () => {
    const svc = createGeminiService({ apiKey: '' });
    assert.equal(svc.isConfigured(), false);
    await assert.rejects(
      () => svc.generateGoalPlan({ goal: 'Test', deadline: '2027-01-05', prefs: {} }),
      (err) => err.status === 503 && err.code === 'AI_UNAVAILABLE'
    );
  });

  await test('GeminiService: valid mocked JSON returns structured tasks without timestamps', async () => {
    const mockClient = createMockClient(async () => ({
      text: JSON.stringify({
        intent: 'exam_preparation',
        reasoning: 'Structured exam plan',
        decisionLog: ['Identified exam goal'],
        tasks: [
          { id: 't1', title: 'Review linear algebra', description: 'Vectors & matrices', duration: 60, difficulty: 'Medium', isCore: true, dependency: null, date: '2099-05-05', startTime: '10:00' },
          { id: 't2', title: 'Solve past papers', description: 'Timed practice', duration: 90, difficulty: 'Hard', isCore: true, dependency: 't1' }
        ]
      })
    }));
    const svc = createGeminiService({ client: mockClient });
    const plan = await svc.generateGoalPlan({ goal: 'Prepare for machine learning exam', deadline: '2027-01-05', prefs: {}, availableMinutes: 200, dailyCap: 180 });
    assert.equal(plan.intent, 'exam_preparation');
    assert.equal(plan.tasks.length, 2);
    assert.equal(plan.tasks[0].date, undefined);
    assert.equal(plan.tasks[0].startTime, undefined);
  });

  await test('GeminiService: malformed JSON from Gemini throws 502 INVALID_AI_RESPONSE', async () => {
    const mockClient = createMockClient(async () => ({ text: 'Sorry, I cannot help with that.' }));
    const svc = createGeminiService({ client: mockClient });
    await assert.rejects(
      () => svc.generateGoalPlan({ goal: 'Build app', deadline: '2027-01-05', prefs: {} }),
      (err) => err.status === 502 && err.code === 'INVALID_AI_RESPONSE'
    );
  });

  await test('GeminiService: upstream timeout throws 504 AI_TIMEOUT', async () => {
    const slowClient = createMockClient(async () => new Promise(() => {}));
    const svc = createGeminiService({ client: slowClient, timeoutMs: 40 });
    await assert.rejects(
      () => svc.generateGoalPlan({ goal: 'Build app', deadline: '2027-01-05', prefs: {} }),
      (err) => err.status === 504 && err.code === 'AI_TIMEOUT'
    );
  });

  await test('GeminiService: maps 404/429 upstream errors accurately and scrubs API key', async () => {
    const secret = 'SUPER_SECRET_TEST_KEY_123';
    const err404Client = createMockClient(async () => {
      const e = new Error(JSON.stringify({ error: { code: 404, message: `Model missing for ${secret}` } }));
      e.status = 404;
      throw e;
    });
    const svc404 = createGeminiService({ apiKey: secret, model: 'bad-model', client: err404Client });
    await assert.rejects(
      () => svc404.generateGoalPlan({ goal: 'Test', deadline: '2027-01-05', prefs: {} }),
      (err) => err.status === 404 && err.code === 'AI_MODEL_NOT_FOUND' && !err.message.includes(secret)
    );

    const err429Client = createMockClient(async () => {
      const e = new Error('Quota exceeded');
      e.status = 429;
      throw e;
    });
    const svc429 = createGeminiService({ apiKey: secret, client: err429Client });
    await assert.rejects(
      () => svc429.generateGoalPlan({ goal: 'Test', deadline: '2027-01-05', prefs: {} }),
      (err) => err.status === 429 && err.code === 'AI_RATE_LIMITED'
    );
  });

  await test('GeminiService: retries transient 503 and returns 503 AI_OVERLOADED if persistent', async () => {
    let calls = 0;
    const flakyClient = createMockClient(async () => {
      calls++;
      if (calls === 1) {
        const e = new Error('High demand spike');
        e.status = 503;
        throw e;
      }
      return {
        text: JSON.stringify({
          intent: 'exam_preparation',
          reasoning: 'Recovered on retry',
          decisionLog: ['Retried after 503'],
          tasks: [{ id: 't1', title: 'Review basics', description: 'Notes', duration: 60, difficulty: 'Medium', isCore: true, dependency: null }]
        })
      };
    });
    const svcFlaky = createGeminiService({ client: flakyClient, timeoutMs: 10000, maxRetries: 2, retryBaseDelayMs: 20 });
    const recovered = await svcFlaky.generateGoalPlan({ goal: 'ML exam', deadline: '2027-01-05', prefs: {} });
    assert.equal(calls, 2);
    assert.equal(recovered.intent, 'exam_preparation');

    let persistentCalls = 0;
    const downClient = createMockClient(async () => {
      persistentCalls++;
      const e = new Error('Still overloaded');
      e.status = 503;
      throw e;
    });
    const svcDown = createGeminiService({ client: downClient, timeoutMs: 10000, maxRetries: 1, retryBaseDelayMs: 20 });
    await assert.rejects(
      () => svcDown.generateGoalPlan({ goal: 'ML exam', deadline: '2027-01-05', prefs: {} }),
      (err) => err.status === 503 && err.code === 'AI_OVERLOADED'
    );
    assert.equal(persistentCalls, 2);
  });

  await test('GeminiService: sends enum constraint on intent schema', async () => {
    let capturedArgs = null;
    const mockClient = createMockClient(async (args) => {
      capturedArgs = args;
      return {
        text: JSON.stringify({
          intent: 'exam_preparation',
          reasoning: 'Exam prep',
          decisionLog: ['Exam intent'],
          tasks: [{ id: 't1', title: 'Study basics', description: 'Notes', duration: 60, difficulty: 'Medium', isCore: true, dependency: null }]
        })
      };
    });
    const svc = createGeminiService({ client: mockClient });
    await svc.generateGoalPlan({ goal: 'Prepare for ML exam', deadline: '2027-01-05', prefs: {} });
    assert.deepEqual(capturedArgs.config.responseSchema.properties.intent.enum, [
      'exam_preparation',
      'interview_preparation',
      'project_build',
      'presentation',
      'general_learning',
      'generic_goal'
    ]);
  });

  // --- 3. Express Endpoint Tests ---
  await test('API: /api/health reports status & aiConfigured without exposing API key', async () => {
    const svc = createGeminiService({ apiKey: 'secret-should-never-appear' });
    const { server, baseUrl } = await startTestServer(createApp({ geminiService: svc }));
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(!text.includes('secret-should-never-appear'), 'API key leaked!');
      const data = JSON.parse(text);
      assert.equal(data.status, 'ok');
      assert.equal(data.aiConfigured, true);
    } finally {
      server.close();
    }
  });

  await test('API: POST /api/plan/goal returns 400 on bad input and 200 on valid mocked Gemini response', async () => {
    const mockClient = createMockClient(async () => ({
      text: JSON.stringify({
        intent: 'project_build',
        reasoning: 'MVP plan',
        decisionLog: ['Decomposed project'],
        tasks: [
          { id: 't1', title: 'Scope MVP', description: 'Define features', duration: 45, difficulty: 'Medium', isCore: true, dependency: null }
        ]
      })
    }));
    const { server, baseUrl } = await startTestServer(createApp({ geminiService: createGeminiService({ client: mockClient }) }));
    try {
      const bad = await fetch(`${baseUrl}/api/plan/goal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: '', deadline: '2027-01-05' })
      });
      assert.equal(bad.status, 400);

      const ok = await fetch(`${baseUrl}/api/plan/goal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: 'Build a web app', deadline: '2027-01-05T18:00', prefs: {}, availableMinutes: 120, dailyCap: 180 })
      });
      assert.equal(ok.status, 200);
      const data = await ok.json();
      assert.equal(data.source, 'gemini');
      assert.equal(data.tasks.length, 1);
      assert.equal(data.tasks[0].date, undefined);
    } finally {
      server.close();
    }
  });

  await test('API: rate limiting returns 429 after limit exceeded', async () => {
    const { server, baseUrl } = await startTestServer(createApp({
      geminiService: createGeminiService({ apiKey: '' }),
      rateLimitMax: 2
    }));
    try {
      const req = () => fetch(`${baseUrl}/api/plan/goal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: 'Test', deadline: '2027-01-05T18:00' })
      });
      assert.equal((await req()).status, 503);
      assert.equal((await req()).status, 503);
      assert.equal((await req()).status, 429);
    } finally {
      server.close();
    }
  });

  // --- 4. Smart Reminder & Background Push Notification Tests ---
  const SAMPLE_SUB = {
    endpoint: 'https://push.example.test/subscriptions/abc123',
    keys: {
      p256dh: 'BOr7fakePublicKeyForTestingPurposesOnly1234567890',
      auth: 'fakeAuthSecret1234'
    }
  };

  const makeTempStorePath = () =>
    path.join(os.tmpdir(), `planx-notif-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);

  const SAMPLE_PLAN = {
    id: 'plan_push_1',
    goal: 'Master Python',
    deadline: '2027-01-02T18:00',
    prefs: { shortBreakMinutes: 10 },
    tasks: [
      { id: 't1', title: 'Python', duration: 50, status: 'pending', date: '2026-12-30', startTime: '10:00', endTime: '10:50' },
      { id: 't2', title: 'Functions', duration: 40, status: 'pending', date: '2026-12-31', startTime: '11:00', endTime: '11:40' },
      { id: 't3', title: 'Already Done', duration: 30, status: 'completed', date: '2026-12-29', startTime: '09:00', endTime: '09:30' },
      { id: 't4', title: 'Skipped Item', duration: 20, status: 'skipped', date: '2026-12-29', startTime: '10:00', endTime: '10:20' }
    ]
  };

  await test('Notifications: study, break, custom lead timing, deadline & daily summary with local timezone', async () => {
    // 2026-12-30 09:00 IST (Asia/Kolkata = UTC+5:30 => 03:30 UTC)
    const nowMs = localDateTimeToUtcMs('2026-12-30', '09:00', { timezone: 'Asia/Kolkata' });
    assert.equal(new Date(nowMs).toISOString(), '2026-12-30T03:30:00.000Z');

    const reminders = buildRemindersForPlan({
      subscriptionId: 'sub_1',
      plan: SAMPLE_PLAN,
      settings: {
        enabled: true,
        studyReminders: true,
        studyLeadMinutes: 22, // custom timing
        breakReminders: true,
        deadlineReminders: true,
        deadlineLeadMinutes: 120,
        dailySummary: true,
        dailySummaryTime: '20:00'
      },
      timezone: 'Asia/Kolkata',
      nowMs
    });

    const studyT1 = reminders.find(r => r.type === 'study' && r.taskId === 't1');
    assert.ok(studyT1, 'Expected study reminder for t1');
    assert.equal(studyT1.scheduledForIso, '2026-12-30T04:08:00.000Z'); // 09:38 IST (22m before 10:00 IST)
    assert.ok(studyT1.payload.body.includes('22 minutes'));

    const breakT1 = reminders.find(r => r.type === 'break' && r.taskId === 't1');
    assert.ok(breakT1, 'Expected break reminder for t1');
    assert.equal(breakT1.scheduledForIso, '2026-12-30T05:20:00.000Z'); // 10:50 IST
    assert.ok(breakT1.payload.body.includes('50 minutes') && breakT1.payload.body.includes('10-minute break'));

    // Completed & skipped tasks must NOT generate reminders
    assert.equal(reminders.some(r => r.taskId === 't3'), false);
    assert.equal(reminders.some(r => r.taskId === 't4'), false);

    // Deadline & daily summary checks
    const deadlineR = reminders.find(r => r.type === 'deadline');
    assert.ok(deadlineR, 'Expected deadline reminder');
    const summaryR = reminders.find(r => r.type === 'daily_summary');
    assert.ok(summaryR, 'Expected daily summary');
    assert.ok(summaryR.payload.body.includes('Completed: 1, Pending: 2'));
    assert.ok(summaryR.payload.body.includes('Functions')); // tomorrow's task
  });

  await test('Notifications: duplicate prevention and completed-task cancellation', async () => {
    const filePath = makeTempStorePath();
    try {
      const store = createNotificationStore({ filePath });
      const sentPayloads = [];
      const pushService = createPushService({
        store,
        sender: async (_sub, body) => { sentPayloads.push(JSON.parse(body)); }
      });
      const scheduler = createReminderScheduler({ store, pushService, intervalMs: 60000 });

      const baseMs = localDateTimeToUtcMs('2026-12-30', '09:45', { timezone: 'Asia/Kolkata' });
      const sub = store.upsertSubscription({
        subscription: SAMPLE_SUB,
        settings: { enabled: true, studyReminders: true, studyLeadMinutes: 10, breakReminders: true, deadlineReminders: true, dailySummary: false },
        timezone: 'Asia/Kolkata',
        plan: SAMPLE_PLAN
      });

      scheduler.rescheduleSubscription(sub, baseMs);
      // Rescheduling twice with same plan must NOT create duplicate reminders
      scheduler.rescheduleSubscription(sub, baseMs);
      const t1StudyReminders = store.listReminders({ subscriptionId: sub.id, type: 'study', status: 'scheduled' }).filter(r => r.taskId === 't1');
      assert.equal(t1StudyReminders.length, 1);

      // Fire t1 study reminder (scheduled at 09:50 IST)
      const fireMs = localDateTimeToUtcMs('2026-12-30', '09:51', { timezone: 'Asia/Kolkata' });
      const firstRun = await scheduler.runDueReminders(fireMs);
      assert.equal(firstRun.sent, 1);

      // Running again (or rescheduling) must NEVER re-send the same reminder
      scheduler.rescheduleSubscription(sub, baseMs);
      const secondRun = await scheduler.runDueReminders(fireMs);
      assert.equal(secondRun.sent, 0);
      assert.equal(sentPayloads.length, 1);

      // Completing t1 cancels its remaining break reminder
      const updatedPlan = {
        ...SAMPLE_PLAN,
        tasks: SAMPLE_PLAN.tasks.map(t => (t.id === 't1' ? { ...t, status: 'completed' } : t))
      };
      const updatedSub = store.updateSubscriptionPlan(sub.id, updatedPlan);
      scheduler.rescheduleSubscription(updatedSub, fireMs);
      const activeBreakT1 = store.listReminders({ subscriptionId: sub.id, type: 'break', status: 'scheduled' }).filter(r => r.taskId === 't1');
      assert.equal(activeBreakT1.length, 0);
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  });

  await test('Notifications: plan updates reschedule reminders and deadline reminder skips all-completed plan', async () => {
    const filePath = makeTempStorePath();
    try {
      const store = createNotificationStore({ filePath });
      const pushService = createPushService({ store, sender: async () => {} });
      const scheduler = createReminderScheduler({ store, pushService });
      const nowMs = localDateTimeToUtcMs('2026-12-30', '08:00', { timezone: 'UTC' });

      const sub = store.upsertSubscription({
        subscription: SAMPLE_SUB,
        settings: { enabled: true, studyReminders: true, studyLeadMinutes: 10, breakReminders: false, deadlineReminders: true, dailySummary: false },
        timezone: 'UTC',
        plan: {
          ...SAMPLE_PLAN,
          tasks: [{ id: 't1', title: 'Python', duration: 60, status: 'pending', date: '2026-12-30', startTime: '12:00', endTime: '13:00' }]
        }
      });
      scheduler.rescheduleSubscription(sub, nowMs);
      assert.equal(store.listReminders({ subscriptionId: sub.id, type: 'study', status: 'scheduled' })[0].scheduledForIso, '2026-12-30T11:50:00.000Z');

      // Reschedule t1 to 15:00 UTC
      const movedPlan = {
        ...SAMPLE_PLAN,
        tasks: [{ id: 't1', title: 'Python', duration: 60, status: 'pending', date: '2026-12-30', startTime: '15:00', endTime: '16:00' }]
      };
      const updated = store.updateSubscriptionPlan(sub.id, movedPlan);
      scheduler.rescheduleSubscription(updated, nowMs);
      const activeStudy = store.listReminders({ subscriptionId: sub.id, type: 'study', status: 'scheduled' });
      assert.equal(activeStudy.length, 1);
      assert.equal(activeStudy[0].scheduledForIso, '2026-12-30T14:50:00.000Z');

      // Complete all tasks -> deadline reminder must be cancelled too
      const allDone = {
        ...movedPlan,
        tasks: [{ ...movedPlan.tasks[0], status: 'completed' }]
      };
      const doneSub = store.updateSubscriptionPlan(sub.id, allDone);
      scheduler.rescheduleSubscription(doneSub, nowMs);
      assert.equal(store.listReminders({ subscriptionId: sub.id, type: 'deadline', status: 'scheduled' }).length, 0);
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  });

  await test('Notifications: backend restart persistence retains VAPID keys, subscription, reminders & sentKeys', async () => {
    const filePath = makeTempStorePath();
    try {
      const store1 = createNotificationStore({ filePath });
      const push1 = createPushService({ store: store1, sender: async () => {} });
      const pubKey = push1.getPublicKey();
      const scheduler1 = createReminderScheduler({ store: store1, pushService: push1 });
      const nowMs = localDateTimeToUtcMs('2026-12-30', '08:00', { timezone: 'UTC' });

      const sub = store1.upsertSubscription({
        subscription: SAMPLE_SUB,
        settings: { enabled: true, studyReminders: true, studyLeadMinutes: 10, breakReminders: true, deadlineReminders: false, dailySummary: false },
        timezone: 'UTC',
        plan: {
          id: 'p_restart',
          tasks: [{ id: 't1', title: 'Restart Task', duration: 30, status: 'pending', date: '2026-12-30', startTime: '09:00', endTime: '09:30' }]
        }
      });
      scheduler1.rescheduleSubscription(sub, nowMs);

      // Simulate fresh backend restart reading same file
      const store2 = createNotificationStore({ filePath });
      let delivered = 0;
      const push2 = createPushService({ store: store2, sender: async () => { delivered++; } });
      assert.equal(push2.getPublicKey(), pubKey, 'VAPID public key must persist across restart');
      assert.equal(store2.listSubscriptions().length, 1);

      const scheduler2 = createReminderScheduler({ store: store2, pushService: push2 });
      const res = await scheduler2.runDueReminders(localDateTimeToUtcMs('2026-12-30', '08:55', { timezone: 'UTC' }));
      assert.equal(res.sent, 1);
      assert.equal(delivered, 1);

      // Third restart must NOT re-send delivered reminder
      const store3 = createNotificationStore({ filePath });
      const scheduler3 = createReminderScheduler({ store: store3, pushService: createPushService({ store: store3, sender: async () => { delivered++; } }) });
      const res3 = await scheduler3.runDueReminders(localDateTimeToUtcMs('2026-12-30', '08:55', { timezone: 'UTC' }));
      assert.equal(res3.sent, 0);
      assert.equal(delivered, 1);
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  });

  await test('Notifications: expired push subscription (410 Gone) is auto-removed and reminders cancelled', async () => {
    const filePath = makeTempStorePath();
    try {
      const store = createNotificationStore({ filePath });
      const pushService = createPushService({
        store,
        sender: async () => {
          const e = new Error('Subscription expired');
          e.statusCode = 410;
          throw e;
        }
      });
      const scheduler = createReminderScheduler({ store, pushService });
      const nowMs = localDateTimeToUtcMs('2026-12-30', '08:00', { timezone: 'UTC' });

      const sub = store.upsertSubscription({
        subscription: SAMPLE_SUB,
        settings: { enabled: true, studyReminders: true, studyLeadMinutes: 10, breakReminders: true, deadlineReminders: false, dailySummary: false },
        timezone: 'UTC',
        plan: {
          id: 'p_expired',
          tasks: [{ id: 't1', title: 'Expired Task', duration: 30, status: 'pending', date: '2026-12-30', startTime: '09:00', endTime: '09:30' }]
        }
      });
      scheduler.rescheduleSubscription(sub, nowMs);

      const res = await scheduler.runDueReminders(localDateTimeToUtcMs('2026-12-30', '08:55', { timezone: 'UTC' }));
      assert.equal(res.removedSubscriptions, 1);
      assert.equal(store.listSubscriptions().length, 0);
      assert.equal(store.listReminders({ status: 'scheduled' }).length, 0);
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  });

  await test('Notifications API: subscribe, status, test, reject invalid sub, and unsubscribe (no private key leaked)', async () => {
    const filePath = makeTempStorePath();
    try {
      const store = createNotificationStore({ filePath });
      let testSent = 0;
      const pushService = createPushService({
        store,
        sender: async () => { testSent++; }
      });
      const scheduler = createReminderScheduler({ store, pushService });
      const app = createApp({ notificationStore: store, pushService, reminderScheduler: scheduler });
      const { server, baseUrl } = await startTestServer(app);

      try {
        const keyRes = await fetch(`${baseUrl}/api/notifications/vapid-public-key`);
        assert.equal(keyRes.status, 200);
        const keyBody = await keyRes.text();
        assert.ok(JSON.parse(keyBody).publicKey);
        assert.ok(!keyBody.toLowerCase().includes('privatekey'));

        // Reject invalid subscription
        const badSub = await fetch(`${baseUrl}/api/notifications/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: { endpoint: 'not-a-url' } })
        });
        assert.equal(badSub.status, 400);

        // Subscribe validly
        const subRes = await fetch(`${baseUrl}/api/notifications/subscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subscription: SAMPLE_SUB,
            settings: { enabled: true, studyReminders: true, studyLeadMinutes: 10, breakReminders: true },
            timezone: 'Asia/Kolkata',
            plan: SAMPLE_PLAN
          })
        });
        assert.equal(subRes.status, 200);
        const subData = await subRes.json();
        assert.equal(subData.subscriptionId, hashEndpoint(SAMPLE_SUB.endpoint));

        // Status
        const statusRes = await fetch(`${baseUrl}/api/notifications/status?subscriptionId=${subData.subscriptionId}`);
        const statusData = await statusRes.json();
        assert.equal(statusData.subscribed, true);

        // Test push
        const testRes = await fetch(`${baseUrl}/api/notifications/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscriptionId: subData.subscriptionId })
        });
        assert.equal(testRes.status, 200);
        assert.equal(testSent, 1);

        // Unsubscribe
        const unsubRes = await fetch(`${baseUrl}/api/notifications/unsubscribe`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscriptionId: subData.subscriptionId })
        });
        assert.equal(unsubRes.status, 200);
        assert.equal((await unsubRes.json()).removed, true);

        const afterStatus = await (await fetch(`${baseUrl}/api/notifications/status?subscriptionId=${subData.subscriptionId}`)).json();
        assert.equal(afterStatus.subscribed, false);
      } finally {
        server.close();
      }
    } finally {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
  });

  await test('Deployment: trust proxy, multi-origin CORS allowlist, and NOTIFICATION_STORE_PATH env var', async () => {
    const customPath = makeTempStorePath();
    const prevPath = process.env.NOTIFICATION_STORE_PATH;
    process.env.NOTIFICATION_STORE_PATH = customPath;
    try {
      const store = createNotificationStore();
      assert.equal(store.filePath, customPath);

      const app = createApp({
        notificationStore: store,
        pushService: createPushService({ store, sender: async () => {} }),
        frontendOrigin: 'https://planx-ai.vercel.app/, http://localhost:5173'
      });
      assert.equal(app.get('trust proxy'), 1);

      const { server, baseUrl } = await startTestServer(app);
      try {
        const okVercel = await fetch(`${baseUrl}/api/health`, {
          headers: { Origin: 'https://planx-ai.vercel.app' }
        });
        assert.equal(okVercel.headers.get('access-control-allow-origin'), 'https://planx-ai.vercel.app');

        const okLocal = await fetch(`${baseUrl}/api/health`, {
          headers: { Origin: 'http://localhost:5173' }
        });
        assert.equal(okLocal.headers.get('access-control-allow-origin'), 'http://localhost:5173');

        const blocked = await fetch(`${baseUrl}/api/health`, {
          headers: { Origin: 'https://evil.example.com' }
        });
        assert.equal(blocked.headers.get('access-control-allow-origin'), null);
      } finally {
        server.close();
      }
    } finally {
      if (prevPath === undefined) delete process.env.NOTIFICATION_STORE_PATH;
      else process.env.NOTIFICATION_STORE_PATH = prevPath;
      if (fs.existsSync(customPath)) fs.unlinkSync(customPath);
    }
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

runTests();
