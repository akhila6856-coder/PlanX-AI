import { analysisPipeline } from './analysisPipeline.js';

const VALID_DIFFICULTIES = new Set(['Easy', 'Medium', 'Hard']);
const isLocked = (task) => task.status === 'completed' || task.status === 'skipped';

const parseTimeToMins = (t) => {
  if (typeof t !== 'string' || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(t)) return null;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

const minsToTime = (mins) => {
  const h = Math.floor(mins / 60).toString().padStart(2, '0');
  const m = (mins % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
};

const parseLocalDateTime = (dateStr, timeStr) => {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const timeMins = parseTimeToMins(timeStr);
  if (timeMins === null) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d, Math.floor(timeMins / 60), timeMins % 60, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt;
};

const cloneTasks = (tasks = []) => tasks.map(t => ({ ...t }));

const isDependencyCycle = (tasks, taskId, candidateDepId) => {
  if (!candidateDepId) return false;
  if (candidateDepId === taskId) return true;

  const taskMap = new Map(tasks.map(t => [t.id, t]));
  const visited = new Set([taskId]);
  let cursor = candidateDepId;

  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const node = taskMap.get(cursor);
    cursor = node ? node.dependency : null;
  }

  return false;
};

const reschedulePending = (plan, tasks, now = new Date()) => {
  const lockedTasks = tasks.filter(isLocked);
  const pendingTasks = tasks.filter(t => !isLocked(t));
  const lockedIds = new Set(lockedTasks.map(t => t.id));
  const prefs = analysisPipeline.normalizePrefs(plan.prefs);

  const scheduledPending = analysisPipeline.validateAndEnhanceTasks(
    pendingTasks,
    plan.deadline,
    prefs,
    { now, externalValidIds: lockedIds }
  );

  return [...lockedTasks, ...scheduledPending];
};

const generateTaskId = (existingTasks) => {
  const existingIds = new Set(existingTasks.map(t => t.id));
  let counter = existingTasks.length + 1;
  while (existingIds.has(`t${counter}`)) {
    counter++;
  }
  return `t${counter}`;
};

export const taskService = {
  getTaskSummary: (plan) => {
    const tasks = plan?.tasks || [];
    let completedCount = 0;
    let skippedCount = 0;
    let pendingCount = 0;
    let totalMinutes = 0;
    let remainingMinutes = 0;

    for (const t of tasks) {
      const dur = Number.isFinite(Number(t.duration)) ? Number(t.duration) : 0;
      totalMinutes += dur;
      if (t.status === 'completed') {
        completedCount++;
      } else if (t.status === 'skipped') {
        skippedCount++;
      } else {
        pendingCount++;
        remainingMinutes += dur;
      }
    }

    const totalCount = tasks.length;
    const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

    return {
      totalCount,
      completedCount,
      pendingCount,
      skippedCount,
      progress,
      totalMinutes,
      remainingMinutes
    };
  },

  getPlanCompletionStatus: (plan) => {
    const summary = taskService.getTaskSummary(plan);
    let status = 'Not Started';
    if (summary.totalCount > 0 && summary.completedCount === summary.totalCount) {
      status = 'Completed';
    } else if (summary.completedCount > 0) {
      status = 'In Progress';
    }
    return {
      ...summary,
      status
    };
  },

  validateTaskInput: (input, existingTasks = [], currentTaskId = null) => {
    const title = typeof input?.title === 'string' ? input.title.trim() : '';
    const description = typeof input?.description === 'string' ? input.description.trim() : '';
    const duration = Number(input?.duration);
    const difficulty = VALID_DIFFICULTIES.has(input?.difficulty) ? input.difficulty : 'Medium';
    const isCore = Boolean(input?.isCore);
    const dependency = input?.dependency ? String(input.dependency).trim() : null;

    if (!title) return { valid: false, error: 'Task title is required.' };
    if (input?.duration === '' || !Number.isFinite(duration) || duration < 5 || duration > 480) {
      return { valid: false, error: 'Duration must be a number between 5 and 480 minutes.' };
    }

    if (dependency) {
      if (currentTaskId && dependency === currentTaskId) {
        return { valid: false, error: 'A task cannot depend on itself.' };
      }
      const depExists = existingTasks.some(t => t.id === dependency);
      if (!depExists) {
        return { valid: false, error: 'Selected prerequisite task does not exist.' };
      }
      if (currentTaskId && isDependencyCycle(existingTasks, currentTaskId, dependency)) {
        return { valid: false, error: 'This dependency would create a circular cycle.' };
      }
    }

    return {
      valid: true,
      value: {
        title,
        description: description || `Dedicated session to work on ${title}.`,
        duration: Math.round(duration),
        difficulty,
        isCore,
        dependency
      }
    };
  },

  addTask: (plan, input, now = new Date()) => {
    if (!plan) return { ok: false, error: 'No active plan found.' };
    const tasks = cloneTasks(plan.tasks);
    const check = taskService.validateTaskInput(input, tasks, null);
    if (!check.valid) return { ok: false, error: check.error };

    const newTask = {
      id: generateTaskId(tasks),
      ...check.value,
      status: 'pending'
    };

    const merged = reschedulePending(plan, [...tasks, newTask], now);
    const savedTask = merged.find(t => t.id === newTask.id);
    return { ok: true, task: savedTask, plan: { ...plan, tasks: merged } };
  },

  updateTask: (plan, taskId, updates, now = new Date()) => {
    if (!plan) return { ok: false, error: 'No active plan found.' };
    const tasks = cloneTasks(plan.tasks);
    const index = tasks.findIndex(t => t.id === taskId);
    if (index < 0) return { ok: false, error: 'Task not found.' };

    const existing = tasks[index];
    const check = taskService.validateTaskInput({ ...existing, ...updates }, tasks, taskId);
    if (!check.valid) return { ok: false, error: check.error };

    tasks[index] = {
      ...existing,
      ...check.value
    };

    // Preserve historical date/time for completed or skipped tasks
    if (isLocked(existing)) {
      return { ok: true, task: tasks[index], plan: { ...plan, tasks } };
    }

    const merged = reschedulePending(plan, tasks, now);
    return {
      ok: true,
      task: merged.find(t => t.id === taskId),
      plan: { ...plan, tasks: merged }
    };
  },

  deleteTask: (plan, taskId, now = new Date()) => {
    if (!plan) return { ok: false, error: 'No active plan found.' };
    const tasks = cloneTasks(plan.tasks);
    const target = tasks.find(t => t.id === taskId);
    if (!target) return { ok: false, error: 'Task not found.' };

    // Re-link downstream tasks so dependency chains stay intact
    const fallbackDep = target.dependency || null;
    const remaining = tasks
      .filter(t => t.id !== taskId)
      .map(t => (t.dependency === taskId ? { ...t, dependency: fallbackDep } : t));

    const merged = reschedulePending(plan, remaining, now);
    return { ok: true, plan: { ...plan, tasks: merged } };
  },

  reorderTask: (plan, taskId, direction, now = new Date()) => {
    if (!plan) return { ok: false, error: 'No active plan found.' };
    if (direction !== 'up' && direction !== 'down') {
      return { ok: false, error: 'Reorder direction must be "up" or "down".' };
    }

    const tasks = cloneTasks(plan.tasks);
    const lockedTasks = tasks.filter(isLocked);
    const pendingTasks = tasks.filter(t => !isLocked(t));
    const idx = pendingTasks.findIndex(t => t.id === taskId);

    if (idx < 0) return { ok: false, error: 'Only pending tasks can be reordered.' };

    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= pendingTasks.length) {
      return { ok: true, plan: { ...plan, tasks } };
    }

    const current = pendingTasks[idx];
    const neighbor = pendingTasks[targetIdx];

    // Enforce dependency ordering between adjacent tasks
    if (direction === 'up' && current.dependency === neighbor.id) {
      return {
        ok: false,
        error: `Cannot move "${current.title}" above its prerequisite "${neighbor.title}".`
      };
    }
    if (direction === 'down' && neighbor.dependency === current.id) {
      return {
        ok: false,
        error: `Cannot move "${current.title}" below "${neighbor.title}" which depends on it.`
      };
    }

    // Swap positions in pending list
    pendingTasks[idx] = neighbor;
    pendingTasks[targetIdx] = current;

    // Reschedule pending tasks in their requested order (locked tasks stay untouched)
    const prefs = analysisPipeline.normalizePrefs(plan.prefs);
    const scheduledPending = analysisPipeline.generateSchedule(pendingTasks, prefs, now, plan.deadline);

    return { ok: true, plan: { ...plan, tasks: [...lockedTasks, ...scheduledPending] } };
  },

  rescheduleTask: (plan, taskId, newDate, newStartTime, now = new Date()) => {
    if (!plan) return { ok: false, error: 'No active plan found.' };
    const tasks = cloneTasks(plan.tasks);
    const target = tasks.find(t => t.id === taskId);
    if (!target) return { ok: false, error: 'Task not found.' };
    if (isLocked(target)) return { ok: false, error: 'Completed or skipped tasks cannot be rescheduled.' };

    const startDt = parseLocalDateTime(newDate, newStartTime);
    if (!startDt) return { ok: false, error: 'Please select a valid date and start time.' };

    const startMins = parseTimeToMins(newStartTime);
    const duration = Math.max(5, Math.round(Number(target.duration) || 30));
    const endMins = startMins + duration;
    if (endMins >= 1440) {
      return { ok: false, error: 'Task would extend past midnight. Choose an earlier start time.' };
    }

    const endTime = minsToTime(endMins);
    const endDt = parseLocalDateTime(newDate, endTime);

    // Must not start in the past (compare to start of current minute)
    const nowMinute = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), 0, 0);
    if (startDt < nowMinute) {
      return { ok: false, error: 'Cannot schedule a task in the past.' };
    }

    // Must not finish after deadline
    const deadlineDt = analysisPipeline.parseDeadline(plan.deadline);
    if (deadlineDt && endDt > deadlineDt) {
      return { ok: false, error: 'Selected time slot finishes after your plan deadline.' };
    }

    // Enforce scheduling preferences
    const prefs = analysisPipeline.normalizePrefs(plan.prefs);
    if (prefs.excludeSundays && startDt.getDay() === 0) {
      return { ok: false, error: 'Sundays are excluded in your schedule preferences.' };
    }

    const lunchStart = parseTimeToMins(prefs.lunchStart);
    const lunchEnd = parseTimeToMins(prefs.lunchEnd);
    if (lunchStart !== null && lunchEnd !== null && lunchEnd > lunchStart) {
      if (startMins < lunchEnd && endMins > lunchStart) {
        return { ok: false, error: `Selected time overlaps lunch (${prefs.lunchStart}–${prefs.lunchEnd}).` };
      }
    }

    // Check daily capacity cap
    const dayCap = analysisPipeline.calculateDailyCapacity(prefs);
    const otherMinutesOnDay = tasks
      .filter(t => t.id !== taskId && t.status !== 'skipped' && t.date === newDate)
      .reduce((sum, t) => sum + (Number(t.duration) || 0), 0);
    if (dayCap > 0 && otherMinutesOnDay + duration > dayCap) {
      return {
        ok: false,
        error: `Moving this task would exceed your daily cap (${otherMinutesOnDay + duration}m > ${dayCap}m).`
      };
    }

    // Check overlap with other tasks on the same date
    const conflicting = tasks.find(t => {
      if (t.id === taskId || t.status === 'skipped' || t.date !== newDate) return false;
      const tStart = parseTimeToMins(t.startTime);
      const tEnd = parseTimeToMins(t.endTime);
      if (tStart === null || tEnd === null) return false;
      return startMins < tEnd && endMins > tStart;
    });
    if (conflicting) {
      return {
        ok: false,
        error: `Time conflicts with "${conflicting.title}" (${conflicting.startTime}–${conflicting.endTime}).`
      };
    }

    // Enforce dependency ordering against prerequisite
    if (target.dependency) {
      const blocker = tasks.find(t => t.id === target.dependency);
      if (blocker && blocker.status !== 'skipped' && blocker.date && blocker.date !== 'Unscheduled' && blocker.endTime) {
        const blockerEnd = parseLocalDateTime(blocker.date, blocker.endTime);
        if (blockerEnd && startDt < blockerEnd) {
          return {
            ok: false,
            error: `Must start after prerequisite "${blocker.title}" ends (${blocker.date} ${blocker.endTime}).`
          };
        }
      }
    }

    // Enforce dependency ordering against downstream dependents
    const dependentConflict = tasks.find(t => {
      if (t.dependency !== taskId || t.status === 'skipped' || !t.date || t.date === 'Unscheduled' || !t.startTime) return false;
      const depStart = parseLocalDateTime(t.date, t.startTime);
      return depStart && endDt > depStart;
    });
    if (dependentConflict) {
      return {
        ok: false,
        error: `Must finish before dependent task "${dependentConflict.title}" starts (${dependentConflict.date} ${dependentConflict.startTime}).`
      };
    }

    const updatedTasks = tasks.map(t =>
      t.id === taskId
        ? { ...t, date: newDate, startTime: newStartTime, endTime, unscheduledReason: undefined }
        : t
    );

    return {
      ok: true,
      task: updatedTasks.find(t => t.id === taskId),
      plan: { ...plan, tasks: updatedTasks }
    };
  }
};
