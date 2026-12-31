import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fallbackProvider } from './src/services/fallbackProvider.js';
import { analysisPipeline } from './src/services/analysisPipeline.js';
import { taskService } from './src/services/taskService.js';
import { storageService } from './src/services/storageService.js';
import { aiService } from './src/services/aiService.js';
import { createLlmProvider } from './src/services/llmProvider.js';
import { timeUtils } from './src/utils/timeUtils.js';
import { urlBase64ToUint8Array, DEFAULT_NOTIFICATION_SETTINGS } from './src/services/notificationService.js';

const DEFAULT_PREFS = {
  workStart: '09:00',
  workEnd: '18:00',
  lunchStart: '13:00',
  lunchEnd: '14:00',
  preferredSessionMinutes: 60,
  shortBreakMinutes: 15,
  bufferPercentage: 15,
  maxDailyWorkMinutes: 360,
  excludeSundays: false,
  productivityPreference: 'Morning'
};

const toDateTime = (dateStr, timeStr) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm, 0, 0);
};

const groupMinutesByDate = (tasks) => {
  const totals = {};
  for (const t of tasks) {
    if (t.date === 'Unscheduled') continue;
    totals[t.date] = (totals[t.date] || 0) + t.duration;
  }
  return totals;
};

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

async function runTests() {
  console.log('=== PlanX AI Phase 2 & 3 Test Suite ===\n');

  // --- 1. Intent / Word-Boundary Keyword Matching ---
  await test('Intent: "Machine learning exam" -> exam_preparation (not general_learning)', async () => {
    const intent = fallbackProvider.classifyGoalIntent('Prepare for my machine learning exam in 3 days.');
    assert.equal(intent.name, 'exam_preparation');
  });

  await test('Intent: "Learn Python basics" -> general_learning', async () => {
    assert.equal(fallbackProvider.classifyGoalIntent('Learn Python basics in 5 days').name, 'general_learning');
  });

  await test('Intent: "study for my final exam" prioritizes exam_preparation over study', async () => {
    assert.equal(fallbackProvider.classifyGoalIntent('study for my final exam').name, 'exam_preparation');
  });

  await test('Intent: "Contest winner speech" avoids substring match on "test"', async () => {
    assert.equal(fallbackProvider.classifyGoalIntent('Contest winner speech').name, 'presentation');
  });

  await test('Intent: interview, project, and generic goals classify accurately', async () => {
    assert.equal(fallbackProvider.classifyGoalIntent('Prepare for technical interviews').name, 'interview_preparation');
    assert.equal(fallbackProvider.classifyGoalIntent('Build and deploy a portfolio website').name, 'project_build');
    assert.equal(fallbackProvider.classifyGoalIntent('Organize my garage').name, 'generic_goal');
  });

  // --- 2. Current Time & Deadline Respect ---
  await test('Scheduling: midday 4-hour demo deadline schedules strictly between now and deadline', async () => {
    const now = new Date(2026, 11, 29, 14, 0, 0, 0);
    const deadline = new Date(2026, 11, 29, 18, 0, 0, 0).toISOString();
    const plan = await fallbackProvider.generatePlan('Build and submit a working AI hackathon prototype.', deadline, DEFAULT_PREFS, now);
    assert.ok(plan.tasks.length > 0, 'Expected at least 1 task');
    for (const t of plan.tasks) {
      assert.notEqual(t.date, 'Unscheduled', `Task "${t.title}" should be scheduled`);
      const startDt = toDateTime(t.date, t.startTime);
      const endDt = toDateTime(t.date, t.endTime);
      assert.ok(startDt >= now, `Task "${t.title}" started in the past: ${startDt}`);
      assert.ok(endDt <= new Date(deadline), `Task "${t.title}" ended past deadline: ${endDt}`);
    }
  });

  await test('Scheduling: evening 4-hour deadline (after workEnd) uses extended hours without spilling to tomorrow', async () => {
    const now = new Date(2026, 11, 29, 18, 30, 0, 0);
    const deadline = new Date(2026, 11, 29, 22, 30, 0, 0).toISOString();
    const plan = await fallbackProvider.generatePlan('Build a quick prototype', deadline, DEFAULT_PREFS, now);
    assert.ok(plan.tasks.length > 0, 'Expected tasks to be scheduled before 22:30');
    for (const t of plan.tasks) {
      assert.equal(t.date, '2026-12-29', `Task "${t.title}" should stay on 2026-12-29`);
      assert.ok(toDateTime(t.date, t.startTime) >= now);
      assert.ok(toDateTime(t.date, t.endTime) <= new Date(deadline));
    }
  });

  await test('Scheduling: cross-midnight 4-hour deadline stays strictly between now and deadline', async () => {
    const now = new Date(2026, 11, 29, 22, 30, 0, 0);
    const deadline = new Date(2026, 11, 30, 2, 30, 0, 0).toISOString();
    const plan = await fallbackProvider.generatePlan('Finish urgent report presentation', deadline, DEFAULT_PREFS, now);
    assert.ok(plan.tasks.length > 0);
    for (const t of plan.tasks) {
      assert.notEqual(t.date, 'Unscheduled');
      assert.ok(toDateTime(t.date, t.startTime) >= now);
      assert.ok(toDateTime(t.date, t.endTime) <= new Date(deadline));
    }
  });

  await test('Scheduling: rounds seconds up so tasks never start in the past', async () => {
    const now = new Date(2026, 11, 29, 14, 2, 30, 0);
    const deadline = new Date(2026, 11, 29, 18, 0, 0, 0).toISOString();
    const tasks = [{ id: 't1', title: 'Quick task', duration: 30 }];
    const scheduled = analysisPipeline.generateSchedule(tasks, DEFAULT_PREFS, now, deadline);
    assert.equal(scheduled[0].startTime, '14:05');
  });

  await test('Scheduling: past deadline marks tasks Unscheduled with 0 available minutes', async () => {
    const now = new Date(2026, 11, 29, 14, 0, 0, 0);
    const pastDeadline = new Date(2026, 11, 28, 18, 0, 0, 0).toISOString();
    assert.equal(analysisPipeline.calculateTotalAvailableMinutes(pastDeadline, DEFAULT_PREFS, now), 0);
    const scheduled = analysisPipeline.generateSchedule([{ id: 't1', title: 'Late', duration: 30 }], DEFAULT_PREFS, now, pastDeadline);
    assert.equal(scheduled[0].date, 'Unscheduled');
  });

  await test('Scheduling: past and same-day examDate return 0 available minutes', async () => {
    const now = new Date(2026, 11, 29, 10, 0, 0, 0);
    assert.equal(analysisPipeline.calculateTotalAvailableMinutes('2026-12-28', DEFAULT_PREFS, now), 0);
    assert.equal(analysisPipeline.calculateTotalAvailableMinutes('2026-12-29', DEFAULT_PREFS, now), 0);
    assert.ok(analysisPipeline.calculateTotalAvailableMinutes('2026-12-30', DEFAULT_PREFS, now) > 0);
  });

  // --- 3. Consistency of maxDailyWorkMinutes & bufferPercentage ---
  await test('Capacity: generateSchedule enforces maxDailyWorkMinutes consistently with calculateDailyCapacity', async () => {
    const now = new Date(2026, 11, 29, 8, 0, 0, 0);
    const prefs = { ...DEFAULT_PREFS, maxDailyWorkMinutes: 120, bufferPercentage: 15 };
    const cap = analysisPipeline.calculateDailyCapacity(prefs);
    assert.equal(cap, 120);

    const tasks = Array.from({ length: 5 }, (_, i) => ({ id: `t${i + 1}`, title: `Task ${i + 1}`, duration: 60 }));
    const scheduled = analysisPipeline.generateSchedule(tasks, prefs, now, '2027-01-10');
    const byDate = groupMinutesByDate(scheduled);
    for (const [date, mins] of Object.entries(byDate)) {
      assert.ok(mins <= cap, `Day ${date} exceeded cap: ${mins} > ${cap}`);
    }
    assert.ok(Object.keys(byDate).length >= 3, 'Should spread 300m across at least 3 days at 120m/day');
  });

  await test('Capacity: default bufferPercentage (15%) cap is enforced on every day', async () => {
    const now = new Date(2026, 11, 29, 8, 0, 0, 0);
    const cap = analysisPipeline.calculateDailyCapacity(DEFAULT_PREFS);
    const tasks = Array.from({ length: 8 }, (_, i) => ({ id: `t${i + 1}`, title: `Task ${i + 1}`, duration: 60 }));
    const scheduled = analysisPipeline.generateSchedule(tasks, DEFAULT_PREFS, now, '2027-01-10');
    const byDate = groupMinutesByDate(scheduled);
    for (const [date, mins] of Object.entries(byDate)) {
      assert.ok(mins <= cap, `Day ${date} exceeded buffered cap: ${mins} > ${cap}`);
    }
  });

  await test('Capacity: oversized single task is trimmed to daily cap instead of overflowing', async () => {
    const now = new Date(2026, 11, 29, 8, 0, 0, 0);
    const prefs = { ...DEFAULT_PREFS, maxDailyWorkMinutes: 90 };
    const scheduled = analysisPipeline.generateSchedule([{ id: 't1', title: 'Huge', duration: 200 }], prefs, now, '2027-01-05');
    assert.equal(scheduled[0].duration, 90);
    assert.equal(scheduled[0].wasTrimmed, true);
    assert.equal(scheduled[0].originalDuration, 200);
  });

  await test('Capacity: excludeSundays skips Sunday in both total capacity and schedule', async () => {
    // 2026-12-26 is Saturday, 2026-12-27 is Sunday, 2026-12-28 is Monday
    const now = new Date(2026, 11, 26, 8, 0, 0, 0);
    const prefs = { ...DEFAULT_PREFS, excludeSundays: true, maxDailyWorkMinutes: 120 };
    const tasks = Array.from({ length: 4 }, (_, i) => ({ id: `t${i + 1}`, title: `Task ${i + 1}`, duration: 60 }));
    const scheduled = analysisPipeline.generateSchedule(tasks, prefs, now, '2026-12-30');
    assert.ok(scheduled.every(t => t.date !== '2026-12-27'), 'Must not schedule on Sunday');
    assert.ok(scheduled.some(t => t.date === '2026-12-28'), 'Should continue on Monday');
  });

  // --- 4. Replanning Preserves Completed & Skipped Tasks ---
  await test('Replan: preserves completed and skipped tasks with exact historical date/time', async () => {
    const now = new Date(2026, 11, 29, 10, 0, 0, 0);
    const plan = {
      type: 'goal',
      goal: 'Prepare for machine learning exam',
      deadline: '2027-01-02',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Audit syllabus', duration: 60, priority: 'Critical', status: 'completed', date: '2026-12-28', startTime: '09:00', endTime: '10:00', completedAt: '2026-12-28T10:05:00.000Z', dependency: null },
        { id: 't2', title: 'Old skipped item', duration: 45, priority: 'Low', status: 'skipped', date: '2026-12-28', startTime: '10:15', endTime: '11:00', dependency: 't1' },
        { id: 't3', title: 'Study core topics', duration: 90, priority: 'High', status: 'pending', date: '2026-12-29', startTime: '09:00', endTime: '10:30', dependency: 't1' },
        { id: 't4', title: 'Take mock test', duration: 60, priority: 'Medium', status: 'pending', date: '2026-12-29', startTime: '10:45', endTime: '11:45', dependency: 't3' }
      ]
    };

    const originalSnapshot = JSON.stringify(plan);
    const replanned = await fallbackProvider.replan(plan, 'I lost 45 minutes because of an unexpected meeting.', now);

    // Input plan must not be mutated
    assert.equal(JSON.stringify(plan), originalSnapshot, 'Original plan was mutated');

    const t1 = replanned.tasks.find(t => t.id === 't1');
    const t2 = replanned.tasks.find(t => t.id === 't2');
    const t3 = replanned.tasks.find(t => t.id === 't3');
    const t4 = replanned.tasks.find(t => t.id === 't4');

    assert.equal(t1.date, '2026-12-28');
    assert.equal(t1.startTime, '09:00');
    assert.equal(t1.endTime, '10:00');
    assert.equal(t1.completedAt, '2026-12-28T10:05:00.000Z');
    assert.equal(t2.date, '2026-12-28');
    assert.equal(t2.status, 'skipped');
    assert.equal(t3.dependency, 't1', 'Pending task should keep dependency on completed task');
    assert.ok(toDateTime(t3.date, t3.startTime) >= now, 'Pending task should reschedule from now');
    assert.equal(t3.duration + t4.duration, 105, 'Pending durations should decrease by 45m');
    assert.ok(replanned.diff.after[0].includes('@ '), 'Replan diff should display date/time slots');
  });

  await test('Replan: advancing deadline keeps preservedDeadline equal to original deadline', async () => {
    const now = new Date(2026, 11, 29, 10, 0, 0, 0);
    const originalDeadline = new Date(2026, 11, 30, 18, 0, 0, 0).toISOString();
    const plan = {
      type: 'goal',
      goal: 'Ship prototype',
      deadline: originalDeadline,
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Build MVP', duration: 90, priority: 'Critical', status: 'pending', dependency: null },
        { id: 't2', title: 'Write docs', duration: 60, priority: 'Low', status: 'pending', dependency: 't1' }
      ]
    };
    const replanned = await fallbackProvider.replan(plan, 'I need to submit this 2 hours earlier.', now);
    assert.equal(replanned.preservedDeadline, originalDeadline);
    assert.equal(plan.deadline, originalDeadline, 'Must not mutate original deadline');
    assert.ok(new Date(replanned.deadline) < new Date(originalDeadline));
  });

  await test('Replan: "done working late" does not falsely skip an unrelated task', async () => {
    const now = new Date(2026, 11, 29, 10, 0, 0, 0);
    const plan = {
      type: 'goal',
      goal: 'Work plan',
      deadline: '2027-01-03',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Finish working draft', duration: 60, priority: 'Medium', status: 'pending', dependency: null }
      ]
    };
    const replanned = await fallbackProvider.replan(plan, 'I am done working late today', now);
    assert.equal(replanned.tasks[0].status, 'pending');
  });

  // --- 5. Preference Validation & NaN Protection ---
  await test('Validation: rejects workStart >= workEnd and lunchStart >= lunchEnd', async () => {
    const badWork = analysisPipeline.validatePreferences({ ...DEFAULT_PREFS, workStart: '18:00', workEnd: '09:00' });
    assert.equal(badWork.valid, false);
    const equalWork = analysisPipeline.validatePreferences({ ...DEFAULT_PREFS, workStart: '09:00', workEnd: '09:00' });
    assert.equal(equalWork.valid, false);

    const badLunch = analysisPipeline.validatePreferences({ ...DEFAULT_PREFS, lunchStart: '15:00', lunchEnd: '14:00' });
    assert.equal(badLunch.valid, false);
    const equalLunch = analysisPipeline.validatePreferences({ ...DEFAULT_PREFS, lunchStart: '13:00', lunchEnd: '13:00' });
    assert.equal(equalLunch.valid, false);
  });

  await test('Validation: rejects empty/NaN numeric inputs and normalizePrefs avoids NaN', async () => {
    const badNums = analysisPipeline.validatePreferences({
      ...DEFAULT_PREFS,
      maxDailyWorkMinutes: '',
      preferredSessionMinutes: NaN,
      shortBreakMinutes: -5,
      bufferPercentage: 85
    });
    assert.equal(badNums.valid, false);
    assert.ok(badNums.errors.length >= 4);

    const normalized = analysisPipeline.normalizePrefs({
      ...DEFAULT_PREFS,
      maxDailyWorkMinutes: NaN,
      preferredSessionMinutes: '',
      bufferPercentage: NaN,
      lunchStart: '15:00',
      lunchEnd: '14:00'
    });
    assert.ok(Number.isFinite(normalized.maxDailyWorkMinutes));
    assert.ok(Number.isFinite(normalized.preferredSessionMinutes));
    assert.ok(Number.isFinite(analysisPipeline.calculateDailyCapacity(normalized)));
  });

  // --- 6. Complete Cycle Detection (No Recursion) ---
  await test('Dependencies: detects and breaks self-loop, 2-node, 3-node, and 5-node cycles', async () => {
    const selfLoop = [{ id: 'a', title: 'A', duration: 30, dependency: 'a' }];
    const rSelf = analysisPipeline.resolveDependenciesAndSort(selfLoop);
    assert.equal(rSelf.sortedTasks.length, 1);
    assert.equal(rSelf.sortedTasks[0].dependency, null);

    const twoCycle = [
      { id: 'a', title: 'A', duration: 30, dependency: 'b' },
      { id: 'b', title: 'B', duration: 30, dependency: 'a' }
    ];
    const r2 = analysisPipeline.resolveDependenciesAndSort(twoCycle);
    assert.equal(r2.sortedTasks.length, 2);
    assert.ok(r2.brokenCycles.length >= 1);

    const threeCycle = [
      { id: 'a', title: 'A', duration: 30, dependency: 'c' },
      { id: 'b', title: 'B', duration: 30, dependency: 'a' },
      { id: 'c', title: 'C', duration: 30, dependency: 'b' }
    ];
    const r3 = analysisPipeline.resolveDependenciesAndSort(threeCycle);
    assert.equal(r3.sortedTasks.length, 3);
    assert.ok(r3.brokenCycles.length >= 1);

    const fiveCycle = [
      { id: 'a', title: 'A', duration: 30, dependency: 'e' },
      { id: 'b', title: 'B', duration: 30, dependency: 'a' },
      { id: 'c', title: 'C', duration: 30, dependency: 'b' },
      { id: 'd', title: 'D', duration: 30, dependency: 'a' },
      { id: 'e', title: 'E', duration: 30, dependency: 'c' }
    ];
    const r5 = analysisPipeline.resolveDependenciesAndSort(fiveCycle);
    assert.equal(r5.sortedTasks.length, 5);
    assert.ok(r5.brokenCycles.length >= 1);
  });

  await test('Dependencies: handles 10,000-node linear chain without stack overflow', async () => {
    const chain = Array.from({ length: 10000 }, (_, i) => ({
      id: `n${i}`,
      title: `Node ${i}`,
      duration: 15,
      dependency: i > 0 ? `n${i - 1}` : null
    }));
    const res = analysisPipeline.resolveDependenciesAndSort(chain);
    assert.equal(res.sortedTasks.length, 10000);
    assert.equal(res.sortedTasks[0].id, 'n0');
    assert.equal(res.sortedTasks[9999].id, 'n9999');
    assert.equal(res.brokenCycles.length, 0);
  });

  // --- 7. Syllabus Study Plan ---
  await test('Syllabus: schedules topics + practice + revision strictly before exam date', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const syllabus = 'Unit 1\nLinear Regression\nLogistic Regression\nUnit 2\nDecision Trees\nNeural Networks';
    const plan = await fallbackProvider.generateSyllabusPlan(syllabus, '2027-01-03', DEFAULT_PREFS, 'ML', now);
    assert.equal(plan.type, 'syllabus');
    assert.ok(plan.tasks.length === 6);
    const cap = analysisPipeline.calculateDailyCapacity(DEFAULT_PREFS);
    const byDate = groupMinutesByDate(plan.tasks);
    for (const [date, mins] of Object.entries(byDate)) {
      assert.ok(date < '2027-01-03', `Task scheduled on/after exam date: ${date}`);
      assert.ok(mins <= cap, `Day ${date} exceeded daily cap: ${mins} > ${cap}`);
    }
  });

  // --- 8. Static Checks on App.jsx (Apply/Cancel & UI Preferences) ---
  await test('App.jsx & Landing.jsx: replan preview does not auto-save; Apply saves; UI has missing prefs', async () => {
    const appSource = fs.readFileSync(new URL('./src/App.jsx', import.meta.url), 'utf8');
    const landingSource = fs.readFileSync(new URL('./src/pages/Landing.jsx', import.meta.url), 'utf8');

    const replanSubmitBlock = appSource.match(/const handleReplanSubmit = async[\s\S]*?\n  \};/);
    assert.ok(replanSubmitBlock, 'handleReplanSubmit not found');
    assert.ok(!replanSubmitBlock[0].includes('storageService.savePlan'), 'handleReplanSubmit must NOT save before Apply');
    assert.ok(!replanSubmitBlock[0].includes('persistAndSetPlan'), 'handleReplanSubmit must NOT persist before Apply');

    const applyBlock = appSource.match(/const handleApplyReplan = \(\) => \{[\s\S]*?\n  \};/);
    assert.ok(applyBlock, 'handleApplyReplan not found');
    assert.ok(applyBlock[0].includes('persistAndSetPlan'), 'handleApplyReplan must save on Apply');

    assert.ok(landingSource.includes('prefs.lunchEnd'), 'Missing lunchEnd input');
    assert.ok(landingSource.includes('prefs.preferredSessionMinutes'), 'Missing preferredSessionMinutes input');
    assert.ok(landingSource.includes('prefs.shortBreakMinutes'), 'Missing shortBreakMinutes input');
    assert.ok(landingSource.includes('prefs.bufferPercentage'), 'Missing bufferPercentage input');
    assert.ok(landingSource.includes('prefs.excludeSundays'), 'Missing excludeSundays input');
    assert.ok(appSource.includes('Exam date cannot be in the past'), 'Missing past exam date validation');
  });

  // --- 9. Phase 3: Task Management (Add, Edit, Delete, Reorder, Reschedule) ---
  await test('TaskService: addTask adds pending task and preserves completed task history', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const plan = {
      type: 'goal',
      deadline: '2027-01-03',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Done task', duration: 60, status: 'completed', date: '2026-12-28', startTime: '09:00', endTime: '10:00', dependency: null },
        { id: 't2', title: 'Existing pending', duration: 60, status: 'pending', date: '2026-12-29', startTime: '09:00', endTime: '10:00', dependency: 't1' }
      ]
    };
    const res = taskService.addTask(plan, { title: 'New task', duration: 45, difficulty: 'Hard', isCore: true, dependency: 't2' }, now);
    assert.equal(res.ok, true);
    assert.equal(res.plan.tasks.length, 3);
    assert.equal(res.plan.tasks.find(t => t.id === 't1').date, '2026-12-28');
    assert.equal(res.task.duration, 45);
    assert.equal(res.task.dependency, 't2');

    // Invalid task fails
    assert.equal(taskService.addTask(plan, { title: '', duration: 30 }, now).ok, false);
    assert.equal(taskService.addTask(plan, { title: 'Bad dur', duration: 2 }, now).ok, false);
  });

  await test('TaskService: updateTask edits details/duration and blocks circular dependencies', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const plan = {
      type: 'goal',
      deadline: '2027-01-03',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Task 1', duration: 60, status: 'pending', dependency: null },
        { id: 't2', title: 'Task 2', duration: 60, status: 'pending', dependency: 't1' },
        { id: 't3', title: 'Task 3', duration: 60, status: 'pending', dependency: 't2' }
      ]
    };
    // 3-node cycle t1 -> t3 -> t2 -> t1 must be rejected
    const cyclic = taskService.updateTask(plan, 't1', { dependency: 't3' }, now);
    assert.equal(cyclic.ok, false);
    assert.ok(cyclic.error.toLowerCase().includes('cycle'));

    // Valid edit works and recalculates schedule
    const edited = taskService.updateTask(plan, 't2', { title: 'Task 2 Updated', duration: 90 }, now);
    assert.equal(edited.ok, true);
    assert.equal(edited.task.title, 'Task 2 Updated');
    assert.equal(edited.task.duration, 90);
  });

  await test('TaskService: deleteTask removes task and re-links downstream dependency chain', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const plan = {
      type: 'goal',
      deadline: '2027-01-03',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Step 1', duration: 45, status: 'pending', dependency: null },
        { id: 't2', title: 'Step 2', duration: 45, status: 'pending', dependency: 't1' },
        { id: 't3', title: 'Step 3', duration: 45, status: 'pending', dependency: 't2' }
      ]
    };
    const res = taskService.deleteTask(plan, 't2', now);
    assert.equal(res.ok, true);
    assert.equal(res.plan.tasks.length, 2);
    assert.equal(res.plan.tasks.find(t => t.id === 't3').dependency, 't1');
  });

  await test('TaskService: reorderTask allows independent swaps and blocks dependency violations', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const independentPlan = {
      type: 'goal',
      deadline: '2027-01-03',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'Alpha', duration: 60, status: 'pending', dependency: null },
        { id: 't2', title: 'Beta', duration: 60, status: 'pending', dependency: null }
      ]
    };
    const swapped = taskService.reorderTask(independentPlan, 't2', 'up', now);
    assert.equal(swapped.ok, true);
    assert.equal(swapped.plan.tasks[0].id, 't2');
    assert.equal(swapped.plan.tasks[0].startTime, '09:00');

    const dependentPlan = {
      type: 'goal',
      deadline: '2027-01-03',
      prefs: { ...DEFAULT_PREFS },
      tasks: [
        { id: 't1', title: 'First', duration: 60, status: 'pending', dependency: null },
        { id: 't2', title: 'Second', duration: 60, status: 'pending', dependency: 't1' }
      ]
    };
    assert.equal(taskService.reorderTask(dependentPlan, 't2', 'up', now).ok, false);
    assert.equal(taskService.reorderTask(dependentPlan, 't1', 'down', now).ok, false);
  });

  await test('TaskService: rescheduleTask enforces past, deadline, lunch, overlap, daily cap, Sunday, and dependency checks', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0); // Tuesday
    const plan = {
      type: 'goal',
      deadline: '2027-01-05',
      prefs: { ...DEFAULT_PREFS, excludeSundays: true, maxDailyWorkMinutes: 120 },
      tasks: [
        { id: 't1', title: 'First', duration: 60, status: 'pending', date: '2026-12-29', startTime: '09:00', endTime: '10:00', dependency: null },
        { id: 't2', title: 'Second', duration: 60, status: 'pending', date: '2026-12-29', startTime: '10:15', endTime: '11:15', dependency: 't1' }
      ]
    };
    // Past
    assert.equal(taskService.rescheduleTask(plan, 't2', '2026-12-28', '10:00', now).ok, false);
    // Past deadline
    assert.equal(taskService.rescheduleTask(plan, 't2', '2027-01-06', '10:00', now).ok, false);
    // Sunday excluded (2027-01-03 is Sunday)
    assert.equal(taskService.rescheduleTask(plan, 't2', '2027-01-03', '10:00', now).ok, false);
    // Lunch overlap (13:00-14:00)
    assert.equal(taskService.rescheduleTask(plan, 't2', '2026-12-30', '12:30', now).ok, false);
    // Overlap with t1
    assert.equal(taskService.rescheduleTask(plan, 't2', '2026-12-29', '09:30', now).ok, false);
    // Before prerequisite ends
    assert.equal(taskService.rescheduleTask(plan, 't2', '2026-12-29', '09:00', now).ok, false);
    // Valid move to next day afternoon
    const moved = taskService.rescheduleTask(plan, 't2', '2026-12-30', '15:00', now);
    assert.equal(moved.ok, true);
    assert.equal(moved.task.date, '2026-12-30');
    assert.equal(moved.task.startTime, '15:00');
    assert.equal(moved.task.endTime, '16:00');
    // Daily cap (120m): trying to add a 3rd 60m task on 2026-12-29 fails
    const cappedPlan = {
      ...plan,
      tasks: [...plan.tasks, { id: 't3', title: 'Third', duration: 60, status: 'pending', date: '2026-12-30', startTime: '09:00', endTime: '10:00', dependency: null }]
    };
    assert.equal(taskService.rescheduleTask(cappedPlan, 't3', '2026-12-29', '15:00', now).ok, false);
  });

  // --- 10. Phase 3: Dashboard Summary, Assessment Validation, Timezone Date & Risk Check ---
  await test('TaskService: getTaskSummary computes counts, progress, total & remaining time', async () => {
    const plan = {
      tasks: [
        { id: '1', duration: 60, status: 'completed' },
        { id: '2', duration: 90, status: 'pending' },
        { id: '3', duration: 30, status: 'skipped' },
        { id: '4', duration: 60, status: 'pending' }
      ]
    };
    const s = taskService.getTaskSummary(plan);
    assert.equal(s.totalCount, 4);
    assert.equal(s.completedCount, 1);
    assert.equal(s.pendingCount, 2);
    assert.equal(s.skippedCount, 1);
    assert.equal(s.progress, 25);
    assert.equal(s.totalMinutes, 240);
    assert.equal(s.remainingMinutes, 150);
  });

  await test('StorageService: validateAssessment rejects total<=0, score<0, and score>total', async () => {
    assert.equal(storageService.validateAssessment('ML', 10, 0).valid, false);
    assert.equal(storageService.validateAssessment('ML', -1, 10).valid, false);
    assert.equal(storageService.validateAssessment('ML', 12, 10).valid, false);
    assert.equal(storageService.validateAssessment('', 5, 10).valid, false);
    assert.equal(storageService.validateAssessment('ML', 8, 10).valid, true);
  });

  await test('TimeUtils: formatDateLocal formats YYYY-MM-DD in local time and formatDuration formats nicely', async () => {
    const expected = new Date(2026, 11, 30).toLocaleDateString();
    assert.equal(timeUtils.formatDateLocal('2026-12-30'), expected);
    assert.equal(timeUtils.formatDuration(125), '2h 5m');
    assert.equal(timeUtils.formatDuration(60), '1h');
    assert.equal(timeUtils.formatDuration(45), '45m');
  });

  await test('AIService: getRecommendations removes dead VERY HIGH check and still warns on HIGH risk', async () => {
    const aiSource = fs.readFileSync(new URL('./src/services/aiService.js', import.meta.url), 'utf8');
    assert.ok(!aiSource.includes('VERY HIGH'), 'Dead VERY HIGH check should be removed');
    const riskyPlan = {
      deadline: '2026-12-20',
      prefs: DEFAULT_PREFS,
      tasks: [{ id: 't1', title: 'Overdue', duration: 60, priority: 'Critical', status: 'pending', dependency: null }]
    };
    const recs = aiService.getRecommendations(riskyPlan);
    assert.ok(recs.some(r => r.text.toLowerCase().includes('workload is high')));
  });

  // --- 11. Phase 4: llmProvider Integration & Fallback Behavior ---
  await test('LLMProvider: contains zero VITE_GEMINI_API_KEY references in frontend', async () => {
    const llmSource = fs.readFileSync(new URL('./src/services/llmProvider.js', import.meta.url), 'utf8');
    assert.ok(!llmSource.includes('VITE_GEMINI_API_KEY'), 'Frontend must never reference VITE_GEMINI_API_KEY');
    const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
    assert.equal(pkg.dependencies['@google/genai'], undefined, '@google/genai must be removed from frontend');
  });

  await test('LLMProvider: schedules validated Gemini tasks through analysisPipeline and ignores AI timestamps', async () => {
    const now = new Date(2026, 11, 29, 14, 0, 0, 0);
    const deadline = new Date(2026, 11, 29, 18, 0, 0, 0).toISOString();
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        source: 'gemini',
        intent: 'exam_preparation',
        reasoning: 'Structured plan',
        decisionLog: ['Gemini decomposed goal'],
        tasks: [
          { id: 't1', title: 'Review key formulas', description: 'Sheets', duration: 45, difficulty: 'Medium', isCore: true, dependency: null, date: '2099-01-01', startTime: '02:00', endTime: '02:45' },
          { id: 't2', title: 'Timed practice', description: 'Mock questions', duration: 45, difficulty: 'Hard', isCore: true, dependency: 't1' }
        ]
      })
    });
    const provider = createLlmProvider({ fetchImpl: mockFetch });
    const plan = await provider.generatePlan('Prepare for ML exam', deadline, DEFAULT_PREFS, now);
    assert.equal(plan.generationSource, 'gemini');
    assert.equal(plan.intent, 'exam_preparation');
    assert.equal(plan.tasks.length, 2);
    // AI's bogus 2099 date must be replaced by analysisPipeline
    assert.equal(plan.tasks[0].date, '2026-12-29');
    assert.ok(toDateTime(plan.tasks[0].date, plan.tasks[0].startTime) >= now);
    assert.ok(toDateTime(plan.tasks[1].date, plan.tasks[1].endTime) <= new Date(deadline));
  });

  await test('LLMProvider: falls back gracefully when API fails, returns 503, or returns malformed tasks', async () => {
    const now = new Date(2026, 11, 29, 10, 0, 0, 0);
    const deadline = '2027-01-02';

    const networkFail = createLlmProvider({
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
    });
    const p1 = await networkFail.generatePlan('Prepare for machine learning exam', deadline, DEFAULT_PREFS, now);
    assert.equal(p1.generationSource, 'fallback');
    assert.ok(p1.fallbackReason.includes('ECONNREFUSED'));
    assert.ok(p1.tasks.length > 0);

    const keyMissing = createLlmProvider({
      fetchImpl: async () => ({
        ok: false,
        status: 503,
        json: async () => ({ error: 'Gemini API key is not configured on the server.', code: 'AI_UNAVAILABLE' })
      })
    });
    const p2 = await keyMissing.generateSyllabusPlan('Unit 1\nRegression\nClassification', deadline, DEFAULT_PREFS, 'ML', now);
    assert.equal(p2.generationSource, 'fallback');
    assert.ok(p2.fallbackReason.toLowerCase().includes('not configured'));

    const badPayload = createLlmProvider({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({ source: 'gemini', tasks: [{ title: '', duration: -5 }] })
      })
    });
    const p3 = await badPayload.generatePlan('Build an app', deadline, DEFAULT_PREFS, now);
    assert.equal(p3.generationSource, 'fallback');
    assert.ok(p3.tasks.length > 0);
  });

  await test('LLMProvider: replan preserves completed/skipped tasks even when using Gemini response', async () => {
    const now = new Date(2026, 11, 29, 10, 0, 0, 0);
    const currentPlan = {
      type: 'goal',
      goal: 'ML Exam',
      deadline: '2027-01-03',
      prefs: DEFAULT_PREFS,
      tasks: [
        { id: 't1', title: 'Audit syllabus', duration: 60, priority: 'Critical', status: 'completed', date: '2026-12-28', startTime: '09:00', endTime: '10:00', completedAt: '2026-12-28T10:00:00.000Z', dependency: null },
        { id: 't2', title: 'Optional notes', duration: 45, priority: 'Low', status: 'pending', date: '2026-12-29', startTime: '09:00', endTime: '09:45', dependency: 't1' },
        { id: 't3', title: 'Mock exam', duration: 90, priority: 'High', status: 'pending', date: '2026-12-29', startTime: '10:00', endTime: '11:30', dependency: 't1' }
      ]
    };

    const provider = createLlmProvider({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          source: 'gemini',
          reasoning: 'Skipped optional notes and trimmed mock exam slightly.',
          decisionLog: ['Skipped t2', 'Shortened t3'],
          skipTaskIds: ['t2'],
          deadlineAdjustmentMinutes: 0,
          tasks: [
            { id: 't3', title: 'Mock exam', description: 'Timed mock', duration: 60, difficulty: 'Hard', isCore: true, dependency: 't1' }
          ]
        })
      })
    });

    const result = await provider.replan(currentPlan, 'Skip optional notes and save 30m', now);
    assert.equal(result.generationSource, 'gemini');
    const t1 = result.tasks.find(t => t.id === 't1');
    const t2 = result.tasks.find(t => t.id === 't2');
    const t3 = result.tasks.find(t => t.id === 't3');
    assert.equal(t1.date, '2026-12-28');
    assert.equal(t1.status, 'completed');
    assert.equal(t2.status, 'skipped');
    assert.equal(t2.date, '2026-12-29');
    assert.equal(t3.duration, 60);
    assert.equal(t3.dependency, 't1');
    assert.ok(toDateTime(t3.date, t3.startTime) >= now);
  });

  // --- 12. Regression Tests: Full Duration Coverage & History Completion Status ---
  await test('DurationCoverage: 10-day Study Plan whose syllabus finishes early covers all 10 days cleanly', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const examDate = '2027-01-08'; // 10 study days: 2026-12-29 .. 2027-01-07
    const syllabus = 'Unit 1\nLinear Regression\nLogistic Regression\nUnit 2\nDecision Trees\nRandom Forests';
    const plan = await fallbackProvider.generateSyllabusPlan(syllabus, examDate, DEFAULT_PREFS, 'ML', now);

    const validDays = analysisPipeline.getValidStudyDays(examDate, DEFAULT_PREFS, now);
    assert.equal(validDays.length, 10, 'Expected 10 valid study days');

    const coveredDates = new Set(plan.tasks.filter(t => t.date !== 'Unscheduled').map(t => t.date));
    assert.equal(coveredDates.size, 10, `Expected all 10 days covered, got ${coveredDates.size}`);
    for (const d of validDays) {
      assert.ok(coveredDates.has(d.dateStr), `Missing scheduled session on ${d.dateStr}`);
    }

    // No duplicate titles, no completed follow-ups, no unscheduled tasks
    const titles = plan.tasks.map(t => t.title.toLowerCase());
    assert.equal(new Set(titles).size, titles.length, 'Expected unique task titles without duplicates');
    assert.ok(plan.tasks.every(t => t.status === 'pending'), 'Generated tasks must start pending');
    assert.ok(plan.tasks.every(t => t.date !== 'Unscheduled'), 'No task should be unscheduled');
    assert.ok(plan.tasks.every(t => t.duration <= 120), 'Task durations must not be inflated');

    // Capacity, lunch, and exam deadline constraints preserved
    const cap = analysisPipeline.calculateDailyCapacity(DEFAULT_PREFS);
    const byDate = groupMinutesByDate(plan.tasks);
    for (const [date, mins] of Object.entries(byDate)) {
      assert.ok(date < examDate, `Task scheduled on/after exam date: ${date}`);
      assert.ok(mins <= cap, `Day ${date} exceeded cap: ${mins} > ${cap}`);
    }
    for (const t of plan.tasks) {
      assert.ok(!(t.startTime < '14:00' && t.endTime > '13:00'), `Task "${t.title}" overlaps lunch`);
    }

    // Includes purposeful revision/practice/weak-topic/final-prep follow-up tasks
    const combinedText = plan.tasks.map(t => t.title.toLowerCase()).join(' | ');
    assert.ok(/revision|recall|practice|weak|mock|final prep/.test(combinedText), 'Expected purposeful follow-up prep sessions');
  });

  await test('DurationCoverage: 10-day Goal Plan covers all 10 valid days with unique pending sessions', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const deadline = '2027-01-08';
    const plan = await fallbackProvider.generatePlan('Build and deploy a full-stack portfolio app', deadline, DEFAULT_PREFS, now);
    const validDays = analysisPipeline.getValidStudyDays(deadline, DEFAULT_PREFS, now);
    const coveredDates = new Set(plan.tasks.map(t => t.date));
    assert.equal(coveredDates.size, validDays.length, 'Goal plan must cover all valid days');
    assert.ok(plan.tasks.every(t => t.status === 'pending' && t.date !== 'Unscheduled'));
    const titles = plan.tasks.map(t => t.title.toLowerCase());
    assert.equal(new Set(titles).size, titles.length, 'Goal plan must not create duplicate task titles');
  });

  await test('DurationCoverage: Gemini 3-task response for 10-day Study Plan expands to cover all 10 days', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const examDate = '2027-01-08';
    const provider = createLlmProvider({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          source: 'gemini',
          intent: 'exam_preparation',
          reasoning: 'Compact syllabus',
          decisionLog: ['Extracted 3 core topics'],
          tasks: [
            { id: 't1', title: 'Regression Models', description: 'Linear & Logistic', duration: 60, difficulty: 'Medium', isCore: true, dependency: null },
            { id: 't2', title: 'Tree Algorithms', description: 'Decision trees', duration: 60, difficulty: 'Hard', isCore: true, dependency: 't1' },
            { id: 't3', title: 'Model Evaluation', description: 'Metrics & CV', duration: 60, difficulty: 'Hard', isCore: true, dependency: 't2' }
          ]
        })
      })
    });
    const plan = await provider.generateSyllabusPlan('Unit 1\nRegression\nTrees\nEval', examDate, DEFAULT_PREFS, 'ML', now);
    assert.equal(plan.generationSource, 'gemini');
    const coveredDates = new Set(plan.tasks.map(t => t.date));
    assert.equal(coveredDates.size, 10, 'Gemini study plan must also span all 10 selected days');
    assert.ok(plan.tasks.every(t => t.status === 'pending' && t.date !== 'Unscheduled'));
  });

  await test('DurationCoverage: 10-day plan with excludeSundays covers every non-Sunday day only', async () => {
    const now = new Date(2026, 11, 29, 9, 0, 0, 0);
    const prefs = { ...DEFAULT_PREFS, excludeSundays: true };
    const examDate = '2027-01-08';
    const validDays = analysisPipeline.getValidStudyDays(examDate, prefs, now); // 9 days (2027-01-03 is Sunday)
    assert.equal(validDays.length, 9);
    const plan = await fallbackProvider.generateSyllabusPlan('Unit 1\nAlgebra\nCalculus', examDate, prefs, 'Math', now);
    const coveredDates = new Set(plan.tasks.map(t => t.date));
    assert.equal(coveredDates.size, 9);
    assert.ok(!coveredDates.has('2027-01-03'), 'Must never schedule on excluded Sunday');
  });

  await test('HistoryStatus: calculates Completed, In Progress, Not Started accurately regardless of viewing state', async () => {
    const completedPlan = {
      id: 'p1',
      tasks: [
        { id: 't1', status: 'completed', duration: 30, completedAt: '2026-12-28T10:00:00.000Z' },
        { id: 't2', status: 'completed', duration: 45, completedAt: '2026-12-29T11:00:00.000Z' }
      ]
    };
    assert.equal(taskService.getPlanCompletionStatus(completedPlan).status, 'Completed');
    assert.equal(completedPlan.tasks[0].completedAt, '2026-12-28T10:00:00.000Z');

    const inProgressPlan = {
      id: 'p2',
      tasks: [
        { id: 't1', status: 'completed', duration: 30 },
        { id: 't2', status: 'pending', duration: 45 }
      ]
    };
    assert.equal(taskService.getPlanCompletionStatus(inProgressPlan).status, 'In Progress');

    const notStartedPlan = {
      id: 'p3',
      tasks: [
        { id: 't1', status: 'pending', duration: 30 },
        { id: 't2', status: 'skipped', duration: 45 }
      ]
    };
    assert.equal(taskService.getPlanCompletionStatus(notStartedPlan).status, 'Not Started');

    const emptyPlan = { id: 'p4', tasks: [] };
    assert.equal(taskService.getPlanCompletionStatus(emptyPlan).status, 'Not Started');

    // Rounding trap: 199/200 rounds to 100%, but must still be In Progress!
    const almostDonePlan = {
      id: 'p5',
      tasks: [
        ...Array.from({ length: 199 }, (_, i) => ({ id: `c${i}`, status: 'completed', duration: 10 })),
        { id: 'last', status: 'pending', duration: 10 }
      ]
    };
    const almostStatus = taskService.getPlanCompletionStatus(almostDonePlan);
    assert.equal(almostStatus.progress, 100);
    assert.equal(almostStatus.status, 'In Progress');

    // Static check: History.jsx renders completion status and Currently Viewing separately
    const historySrc = fs.readFileSync(new URL('./src/pages/History.jsx', import.meta.url), 'utf8');
    assert.ok(historySrc.includes('taskService.getPlanCompletionStatus'), 'History must use shared completion status helper');
    assert.ok(!historySrc.includes("isActive ? 'Active'"), 'History must not override completion status with Active');
    assert.ok(historySrc.includes('Currently Viewing'), 'History must show separate Currently Viewing indicator');
  });

  // --- 13. Smart Reminders & Push Notification Client Checks ---
  await test('NotificationsFrontend: VAPID key converter, SW file, settings page & no private keys in frontend', async () => {
    const bytes = urlBase64ToUint8Array('SGVsbG8'); // "Hello"
    assert.equal(Buffer.from(bytes).toString('utf8'), 'Hello');
    assert.equal(DEFAULT_NOTIFICATION_SETTINGS.studyLeadMinutes, 10);

    const swSource = fs.readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
    assert.ok(swSource.includes("addEventListener('push'"), 'Service worker must handle push event');
    assert.ok(swSource.includes("addEventListener('notificationclick'"), 'Service worker must handle notificationclick');

    const clientSrc = fs.readFileSync(new URL('./src/services/notificationService.js', import.meta.url), 'utf8');
    assert.ok(!clientSrc.includes('VAPID_PRIVATE_KEY'), 'Frontend must never reference VAPID_PRIVATE_KEY');

    const settingsSrc = fs.readFileSync(new URL('./src/pages/NotificationSettings.jsx', import.meta.url), 'utf8');
    assert.ok(settingsSrc.includes('Send Test'), 'Settings page must include Send Test action');
    assert.ok(settingsSrc.includes('Unsubscribe'), 'Settings page must include Unsubscribe action');
    assert.ok(settingsSrc.includes('Daily progress summary'), 'Settings page must include daily summary toggle');
  });

  await test('Deployment: VITE_API_BASE_URL configured safely and vercel.json SPA rewrite valid', async () => {
    const llmSrc = fs.readFileSync(new URL('./src/services/llmProvider.js', import.meta.url), 'utf8');
    const notifSrc = fs.readFileSync(new URL('./src/services/notificationService.js', import.meta.url), 'utf8');
    assert.ok(llmSrc.includes('VITE_API_BASE_URL'), 'llmProvider must support VITE_API_BASE_URL');
    assert.ok(notifSrc.includes('VITE_API_BASE_URL'), 'notificationService must support VITE_API_BASE_URL');

    const vercelConfig = JSON.parse(fs.readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
    assert.ok(Array.isArray(vercelConfig.rewrites), 'vercel.json must define rewrites array');
    assert.equal(vercelConfig.rewrites[0].source, '/(.*)');
    assert.equal(vercelConfig.rewrites[0].destination, '/index.html');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exitCode = 1;
}

runTests();
