import { timeUtils } from '../utils/timeUtils.js';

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

const isValidTimeString = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(t);

const parseTime = (t, fallback = 0) => {
  if (!isValidTimeString(t)) return fallback;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

const minutesToTime = (totalMinutes) => {
  const clamped = Math.max(0, Math.min(1439, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60).toString().padStart(2, '0');
  const m = (clamped % 60).toString().padStart(2, '0');
  return `${h}:${m}`;
};

const toSafeNumber = (value, fallback) => {
  if (value === '' || value === null || value === undefined) return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

const formatDateLocal = (date) => {
  const y = date.getFullYear();
  const m = (date.getMonth() + 1).toString().padStart(2, '0');
  const d = date.getDate().toString().padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const isSameLocalDay = (a, b) =>
  a.getFullYear() === b.getFullYear() &&
  a.getMonth() === b.getMonth() &&
  a.getDate() === b.getDate();

const startOfLocalDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const ceilTo5Minutes = (date) => {
  const total = date.getHours() * 60 + date.getMinutes();
  const hasSeconds = date.getSeconds() > 0 || date.getMilliseconds() > 0;
  const rounded = hasSeconds ? total + 1 : total;
  return Math.ceil(rounded / 5) * 5;
};

const getLunchOverlapMinutes = (windowStart, windowEnd, lunchStart, lunchEnd) => {
  if (lunchEnd <= lunchStart) return 0;
  const overlapStart = Math.max(windowStart, lunchStart);
  const overlapEnd = Math.min(windowEnd, lunchEnd);
  return Math.max(0, overlapEnd - overlapStart);
};

const calculateWindowCapacity = (windowStart, windowEnd, p) => {
  const rawWindow = windowEnd - windowStart;
  if (rawWindow <= 0) return 0;

  const lunchStart = parseTime(p.lunchStart, 13 * 60);
  const lunchEnd = parseTime(p.lunchEnd, 14 * 60);
  const lunchOverlap = getLunchOverlapMinutes(windowStart, windowEnd, lunchStart, lunchEnd);

  let available = rawWindow - lunchOverlap;
  if (available <= 0) return 0;

  const sessionLen = Math.max(15, p.preferredSessionMinutes);
  const sessions = Math.floor(available / sessionLen);
  const breaksDuration = Math.max(0, (sessions - 1) * p.shortBreakMinutes);

  available -= breaksDuration;
  if (available <= 0) return 0;

  const buffer = Math.floor(available * (p.bufferPercentage / 100));
  available -= buffer;

  return Math.max(0, Math.min(available, p.maxDailyWorkMinutes));
};

const getStandardWindowForDay = (date, p, now, deadlineDate) => {
  const workStart = parseTime(p.workStart, 9 * 60);
  const workEnd = parseTime(p.workEnd, 18 * 60);
  let windowStart = workStart;
  let windowEnd = workEnd;

  if (isSameLocalDay(date, now)) {
    windowStart = Math.max(windowStart, ceilTo5Minutes(now));
  }

  if (deadlineDate && isSameLocalDay(date, deadlineDate)) {
    const deadlineMinutes = deadlineDate.getHours() * 60 + deadlineDate.getMinutes();
    windowEnd = Math.min(windowEnd, deadlineMinutes);
  }

  if (windowEnd <= windowStart) return null;
  return { start: windowStart, end: windowEnd };
};

const getExtendedWindowForDay = (date, now, deadlineDate) => {
  const todayStart = startOfLocalDay(now);
  const targetStart = startOfLocalDay(date);
  if (targetStart < todayStart) return null;

  let windowStart = 0;
  let windowEnd = 1440;

  if (isSameLocalDay(date, now)) {
    windowStart = ceilTo5Minutes(now);
  }

  if (deadlineDate && isSameLocalDay(date, deadlineDate)) {
    windowEnd = deadlineDate.getHours() * 60 + deadlineDate.getMinutes();
  }

  if (windowEnd <= windowStart) return null;
  return { start: windowStart, end: windowEnd };
};

const shouldUseExtendedHours = (p, now, deadlineDate) => {
  if (!deadlineDate || deadlineDate.getTime() <= now.getTime()) return false;

  const lastStudyDay =
    deadlineDate.getHours() === 0 &&
    deadlineDate.getMinutes() === 0 &&
    deadlineDate.getSeconds() === 0
      ? new Date(deadlineDate.getFullYear(), deadlineDate.getMonth(), deadlineDate.getDate() - 1)
      : startOfLocalDay(deadlineDate);

  let standardMinutes = 0;
  const cursor = startOfLocalDay(now);
  let guard = 0;
  while (cursor <= lastStudyDay && guard < 365) {
    guard++;
    if (!(p.excludeSundays && cursor.getDay() === 0)) {
      const win = getStandardWindowForDay(cursor, p, now, deadlineDate);
      if (win) {
        standardMinutes += calculateWindowCapacity(win.start, win.end, p);
        if (standardMinutes >= 30) return false;
      }
    }
    cursor.setDate(cursor.getDate() + 1);
  }

  return true;
};

const getLastStudyDay = (deadlineDate) => {
  if (!deadlineDate) return null;
  // For date-only deadlines represented as local midnight (e.g. exam day),
  // stop scheduling at the end of the previous day.
  if (
    deadlineDate.getHours() === 0 &&
    deadlineDate.getMinutes() === 0 &&
    deadlineDate.getSeconds() === 0 &&
    deadlineDate.getMilliseconds() === 0
  ) {
    return new Date(deadlineDate.getFullYear(), deadlineDate.getMonth(), deadlineDate.getDate() - 1);
  }
  return startOfLocalDay(deadlineDate);
};

export const analysisPipeline = {
  normalizePrefs: (prefs = {}) => {
    const safePrefs = prefs && typeof prefs === 'object' ? prefs : {};
    const merged = { ...DEFAULT_PREFS, ...safePrefs };

    const workStart = isValidTimeString(merged.workStart) ? merged.workStart : DEFAULT_PREFS.workStart;
    const workEnd = isValidTimeString(merged.workEnd) ? merged.workEnd : DEFAULT_PREFS.workEnd;
    const lunchStart = isValidTimeString(merged.lunchStart) ? merged.lunchStart : DEFAULT_PREFS.lunchStart;
    const lunchEnd = isValidTimeString(merged.lunchEnd) ? merged.lunchEnd : DEFAULT_PREFS.lunchEnd;

    const preferredSessionMinutes = Math.max(
      15,
      Math.round(toSafeNumber(merged.preferredSessionMinutes, DEFAULT_PREFS.preferredSessionMinutes))
    );
    const shortBreakMinutes = Math.max(
      0,
      Math.round(toSafeNumber(merged.shortBreakMinutes, DEFAULT_PREFS.shortBreakMinutes))
    );
    const bufferPercentage = Math.min(
      79,
      Math.max(0, toSafeNumber(merged.bufferPercentage, DEFAULT_PREFS.bufferPercentage))
    );
    const maxDailyWorkMinutes = Math.max(
      15,
      Math.round(toSafeNumber(merged.maxDailyWorkMinutes, DEFAULT_PREFS.maxDailyWorkMinutes))
    );

    const safeWorkEnd = parseTime(workEnd) > parseTime(workStart) ? workEnd : DEFAULT_PREFS.workEnd;
    const safeWorkStart = parseTime(safeWorkEnd) > parseTime(workStart) ? workStart : DEFAULT_PREFS.workStart;
    const safeLunchEnd = parseTime(lunchEnd) > parseTime(lunchStart) ? lunchEnd : lunchStart;

    return {
      ...merged,
      workStart: safeWorkStart,
      workEnd: safeWorkEnd,
      lunchStart,
      lunchEnd: safeLunchEnd,
      preferredSessionMinutes,
      shortBreakMinutes,
      bufferPercentage,
      maxDailyWorkMinutes,
      excludeSundays: Boolean(merged.excludeSundays)
    };
  },

  validatePreferences: (prefs = {}) => {
    const errors = [];
    const p = prefs && typeof prefs === 'object' ? prefs : {};

    if (!isValidTimeString(p.workStart)) errors.push('Work start time must be a valid HH:mm value.');
    if (!isValidTimeString(p.workEnd)) errors.push('Work end time must be a valid HH:mm value.');
    if (isValidTimeString(p.workStart) && isValidTimeString(p.workEnd)) {
      if (parseTime(p.workStart) >= parseTime(p.workEnd)) {
        errors.push('Work start time must be earlier than work end time.');
      }
    }

    if (!isValidTimeString(p.lunchStart)) errors.push('Lunch start time must be a valid HH:mm value.');
    if (!isValidTimeString(p.lunchEnd)) errors.push('Lunch end time must be a valid HH:mm value.');
    if (isValidTimeString(p.lunchStart) && isValidTimeString(p.lunchEnd)) {
      if (parseTime(p.lunchStart) >= parseTime(p.lunchEnd)) {
        errors.push('Lunch start time must be earlier than lunch end time.');
      }
    }

    const sessionMins = Number(p.preferredSessionMinutes);
    if (p.preferredSessionMinutes === '' || !Number.isFinite(sessionMins) || sessionMins < 15) {
      errors.push('Preferred session length must be a number of at least 15 minutes.');
    }

    const breakMins = Number(p.shortBreakMinutes);
    if (p.shortBreakMinutes === '' || !Number.isFinite(breakMins) || breakMins < 0) {
      errors.push('Short break length must be 0 or more minutes.');
    }

    const bufferPct = Number(p.bufferPercentage);
    if (p.bufferPercentage === '' || !Number.isFinite(bufferPct) || bufferPct < 0 || bufferPct >= 80) {
      errors.push('Buffer percentage must be a number between 0 and 79.');
    }

    const maxDaily = Number(p.maxDailyWorkMinutes);
    if (p.maxDailyWorkMinutes === '' || !Number.isFinite(maxDaily) || maxDaily < 15) {
      errors.push('Max daily work must be a number of at least 15 minutes.');
    }

    return {
      valid: errors.length === 0,
      errors,
      normalized: analysisPipeline.normalizePrefs(p)
    };
  },

  parseDeadline: (deadlineStr) => {
    if (!deadlineStr) return null;
    if (deadlineStr instanceof Date) {
      return Number.isNaN(deadlineDateValue(deadlineStr)) ? null : deadlineStr;
    }
    if (typeof deadlineStr !== 'string') return null;

    const trimmed = deadlineStr.trim();
    if (!trimmed) return null;

    // Date-only string YYYY-MM-DD (local midnight, avoids UTC off-by-one)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-').map(Number);
      const localDate = new Date(y, m - 1, d, 0, 0, 0, 0);
      return Number.isNaN(localDate.getTime()) ? null : localDate;
    }

    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  },

  calculateDailyCapacity: (prefs) => {
    const p = analysisPipeline.normalizePrefs(prefs);
    const start = parseTime(p.workStart, 9 * 60);
    const end = parseTime(p.workEnd, 18 * 60);
    return calculateWindowCapacity(start, end, p);
  },

  calculateTotalAvailableMinutes: (deadlineStr, prefs, now = new Date()) => {
    const p = analysisPipeline.normalizePrefs(prefs);
    if (!deadlineStr) return analysisPipeline.calculateDailyCapacity(p) * 5;

    const deadlineDate = analysisPipeline.parseDeadline(deadlineStr);
    if (!deadlineDate) return 0;

    if (deadlineDate.getTime() <= now.getTime()) return 0;

    const lastStudyDay = getLastStudyDay(deadlineDate);
    const todayStart = startOfLocalDay(now);
    if (lastStudyDay < todayStart) return 0;

    const extendedMode = shouldUseExtendedHours(p, now, deadlineDate);
    let total = 0;
    const cursor = new Date(todayStart);
    let guard = 0;

    while (cursor <= lastStudyDay && guard < 365) {
      guard++;
      const isExcludedSunday = !extendedMode && p.excludeSundays && cursor.getDay() === 0;
      if (!isExcludedSunday) {
        const win = extendedMode
          ? getExtendedWindowForDay(cursor, now, deadlineDate)
          : getStandardWindowForDay(cursor, p, now, deadlineDate);

        if (win) {
          total += calculateWindowCapacity(win.start, win.end, p);
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    return total;
  },

  calculatePriorityScore: (task, allTasks, deadline, currentTime = new Date()) => {
    let score = 0;
    const deadlineDate = analysisPipeline.parseDeadline(deadline);
    if (deadlineDate && currentTime) {
      const msRemaining = deadlineDate.getTime() - currentTime.getTime();
      const hoursRemaining = msRemaining / (1000 * 60 * 60);
      if (hoursRemaining < 24) score += 40;
      else if (hoursRemaining < 72) score += 20;
      else score += 10;
    }

    let blocksCount = 0;
    allTasks.forEach(t => {
      if (t.dependency === task.id) blocksCount++;
    });
    score += blocksCount * 15;

    if (task.duration > 120) score += 10;
    else if (task.duration > 60) score += 5;

    if (task.difficulty === 'Hard') score += 10;
    if (task.isCore) score += 30;

    return score;
  },

  mapScoreToPriority: (score) => {
    if (score >= 70) return 'Critical';
    if (score >= 40) return 'High';
    if (score >= 20) return 'Medium';
    return 'Low';
  },

  generatePriorityReason: (priority, task, allTasks) => {
    let blocksCount = 0;
    allTasks.forEach(t => {
      if (t.dependency === task.id) blocksCount++;
    });
    
    if (priority === 'Critical') {
      if (blocksCount > 0) return `Critical: This blocks ${blocksCount} downstream tasks.`;
      return 'Critical: Essential core functionality.';
    }
    if (priority === 'High') {
      if (task.duration > 60) return 'High: Takes significant time, best to start soon.';
      return 'High: Important for overall project completion.';
    }
    if (priority === 'Medium') {
      return 'Medium: Standard task, can be done when blockers are clear.';
    }
    return 'Low: Flexible task, candidates for deferral if time is tight.';
  },

  // Iterative Kahn's algorithm with automatic breaking for 2, 3, or N-node cycles.
  // Never uses recursion, so deep chains or cycles cannot cause stack overflow.
  resolveDependenciesAndSort: (tasks, externalValidIds = new Set()) => {
    const taskMap = new Map();
    tasks.forEach(t => taskMap.set(t.id, t));
    const brokenCycles = [];

    // Step 1: Drop missing and self-referencing dependencies
    tasks.forEach(t => {
      if (!t.dependency) {
        t.dependency = null;
        return;
      }
      if (t.dependency === t.id) {
        brokenCycles.push({ taskId: t.id, removedDependency: t.dependency, reason: 'self_cycle' });
        t.dependency = null;
        return;
      }
      if (!taskMap.has(t.dependency) && !externalValidIds.has(t.dependency)) {
        t.dependency = null;
      }
    });

    // Step 2: Build graph for internal dependencies only
    const inDegree = new Map();
    const dependents = new Map();
    tasks.forEach((t, idx) => {
      inDegree.set(t.id, 0);
      dependents.set(t.id, []);
      t._origIndex = idx;
    });

    tasks.forEach(t => {
      if (t.dependency && taskMap.has(t.dependency)) {
        inDegree.set(t.id, 1);
        dependents.get(t.dependency).push(t.id);
      }
    });

    const placed = new Set();
    const sortedTasks = [];
    const queue = [];

    tasks.forEach(t => {
      if (inDegree.get(t.id) === 0) queue.push(t.id);
    });

    const drainQueue = () => {
      while (queue.length > 0) {
        const currentId = queue.shift();
        if (placed.has(currentId)) continue;
        placed.add(currentId);
        sortedTasks.push(taskMap.get(currentId));

        for (const nextId of dependents.get(currentId)) {
          if (placed.has(nextId)) continue;
          const nextDeg = inDegree.get(nextId) - 1;
          inDegree.set(nextId, nextDeg);
          if (nextDeg === 0) queue.push(nextId);
        }
      }
    };

    drainQueue();

    // Step 3: Break any remaining cycles iteratively until every task is ordered
    while (sortedTasks.length < tasks.length) {
      const remaining = tasks.filter(t => !placed.has(t.id));
      // Pick the first remaining node that has an unresolved internal dependency
      const candidate = remaining
        .filter(t => t.dependency && taskMap.has(t.dependency) && !placed.has(t.dependency))
        .sort((a, b) => a._origIndex - b._origIndex)[0] || remaining[0];

      if (candidate.dependency) {
        brokenCycles.push({
          taskId: candidate.id,
          removedDependency: candidate.dependency,
          reason: 'cycle_broken'
        });
        const prevDep = candidate.dependency;
        const depList = dependents.get(prevDep);
        if (depList) {
          const idx = depList.indexOf(candidate.id);
          if (idx >= 0) depList.splice(idx, 1);
        }
        candidate.dependency = null;
      }

      inDegree.set(candidate.id, 0);
      queue.push(candidate.id);
      drainQueue();
    }

    // Clean up temporary index field
    const cleaned = sortedTasks.map(({ _origIndex, ...rest }) => rest);
    return { sortedTasks: cleaned, brokenCycles };
  },

  validateAndEnhanceTasks: (tasks, deadline, prefs, options = {}) => {
    const now = options.now instanceof Date ? options.now : new Date();
    const externalValidIds = options.externalValidIds instanceof Set ? options.externalValidIds : new Set();
    const validTasks = [];
    const ids = new Set();

    tasks.forEach((t, i) => {
      if (!t || !t.title || t.title.trim() === '') return;
      let id = t.id || `t${i + 1}`;
      while (ids.has(id) || externalValidIds.has(id)) {
        id = `${id}_dup`;
      }
      ids.add(id);

      validTasks.push({
        ...t,
        id,
        duration: Number.isFinite(Number(t.duration)) && Number(t.duration) > 0 ? Math.round(Number(t.duration)) : 30,
        status: t.status || 'pending',
        difficulty: t.difficulty || 'Medium'
      });
    });

    // Resolve and break dependency cycles (including 3+ node cycles) iteratively
    const { sortedTasks } = analysisPipeline.resolveDependenciesAndSort(validTasks, externalValidIds);

    // Recalculate priorities using cleaned dependencies
    sortedTasks.forEach(t => {
      const score = analysisPipeline.calculatePriorityScore(t, sortedTasks, deadline, now);
      t.priority = analysisPipeline.mapScoreToPriority(score);
      t.priorityReason = analysisPipeline.generatePriorityReason(t.priority, t, sortedTasks);
    });

    return analysisPipeline.generateSchedule(sortedTasks, prefs, now, deadline);
  },

  getValidStudyDays: (deadlineStr, prefs, now = new Date()) => {
    const p = analysisPipeline.normalizePrefs(prefs);
    const deadlineDate = analysisPipeline.parseDeadline(deadlineStr);
    if (!deadlineDate || deadlineDate.getTime() <= now.getTime()) return [];

    const lastStudyDay = getLastStudyDay(deadlineDate);
    const todayStart = startOfLocalDay(now);
    if (!lastStudyDay || lastStudyDay < todayStart) return [];

    const extendedMode = shouldUseExtendedHours(p, now, deadlineDate);
    const days = [];
    const cursor = new Date(todayStart);
    let guard = 0;

    while (cursor <= lastStudyDay && guard < 365) {
      guard++;
      const isExcludedSunday = !extendedMode && p.excludeSundays && cursor.getDay() === 0;
      if (!isExcludedSunday) {
        const win = extendedMode
          ? getExtendedWindowForDay(cursor, now, deadlineDate)
          : getStandardWindowForDay(cursor, p, now, deadlineDate);
        if (win) {
          const cap = calculateWindowCapacity(win.start, win.end, p);
          if (cap > 0) {
            days.push({
              dateStr: formatDateLocal(cursor),
              dateObj: new Date(cursor),
              window: win,
              capacity: cap,
              extendedMode
            });
          }
        }
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    return days;
  },

  // Schedules tasks across valid days so every valid day in the selected duration is covered
  // without violating capacity, lunch, break, dependency, or deadline constraints.
  distributeTasksAcrossDays: (tasks, validDays, prefs) => {
    const p = analysisPipeline.normalizePrefs(prefs);
    const lunchStartMins = parseTime(p.lunchStart, 13 * 60);
    const lunchEndMins = parseTime(p.lunchEnd, 14 * 60);

    if (!validDays || validDays.length === 0) {
      return tasks.map(t => ({
        ...t,
        date: 'Unscheduled',
        startTime: '00:00',
        endTime: '00:00',
        unscheduledReason: 'No available capacity before deadline'
      }));
    }

    const scheduledTasks = [];
    let dayIdx = 0;
    let currentMin = validDays[0].window.start;
    let scheduledToday = 0;

    const moveToDay = (nextIdx) => {
      dayIdx = nextIdx;
      currentMin = validDays[dayIdx].window.start;
      scheduledToday = 0;
    };

    for (let i = 0; i < tasks.length; i++) {
      const task = tasks[i];
      const remainingTasks = tasks.length - i;
      const duration = Math.max(1, Math.round(toSafeNumber(task.duration, 30)));
      let scheduled = false;

      // Spread tasks evenly: if we already placed >=1 task today and remaining tasks
      // are needed to cover remaining uncovered days, advance to the next valid day.
      const remainingDaysAfterToday = validDays.length - dayIdx - 1;
      if (scheduledToday > 0 && remainingDaysAfterToday > 0 && remainingTasks <= remainingDaysAfterToday) {
        moveToDay(dayIdx + 1);
      }

      // Also balance early days smoothly when tasks > days so days don't get front-loaded
      if (scheduledToday > 0 && remainingDaysAfterToday > 0) {
        const tasksOnCurrentDay = scheduledTasks.filter(t => t.date === validDays[dayIdx].dateStr).length;
        const idealPerDay = Math.ceil(remainingTasks / (remainingDaysAfterToday + 1));
        if (tasksOnCurrentDay >= idealPerDay) {
          moveToDay(dayIdx + 1);
        }
      }

      let guard = 0;
      while (!scheduled && dayIdx < validDays.length && guard < 400) {
        guard++;
        const day = validDays[dayIdx];

        if (lunchEndMins > lunchStartMins && currentMin >= lunchStartMins && currentMin < lunchEndMins) {
          currentMin = lunchEndMins;
          continue;
        }

        const remainingWindow = day.window.end - currentMin;
        const remainingDayCap = day.capacity - scheduledToday;

        const crossesLunch =
          lunchEndMins > lunchStartMins &&
          currentMin < lunchStartMins &&
          currentMin + duration > lunchStartMins &&
          lunchStartMins < day.window.end;

        if (crossesLunch) {
          currentMin = lunchEndMins;
          continue;
        }

        if (duration <= remainingWindow && duration <= remainingDayCap) {
          scheduledTasks.push({
            ...task,
            duration,
            date: day.dateStr,
            startTime: minutesToTime(currentMin),
            endTime: minutesToTime(currentMin + duration)
          });
          scheduledToday += duration;
          currentMin += duration + p.shortBreakMinutes;
          scheduled = true;
          continue;
        }

        if (scheduledToday === 0 && currentMin === day.window.start && duration > remainingDayCap && remainingDayCap >= 15) {
          const maxFit = Math.min(remainingDayCap, remainingWindow);
          let fitDuration = Math.min(duration, maxFit);
          const crossesLunchFit =
            lunchEndMins > lunchStartMins &&
            currentMin < lunchStartMins &&
            currentMin + fitDuration > lunchStartMins &&
            lunchStartMins < day.window.end;

          if (crossesLunchFit) {
            const beforeLunch = lunchStartMins - currentMin;
            if (beforeLunch >= 15) {
              fitDuration = beforeLunch;
            } else if (lunchEndMins < day.window.end) {
              currentMin = lunchEndMins;
              continue;
            }
          }

          if (fitDuration >= 15) {
            scheduledTasks.push({
              ...task,
              duration: fitDuration,
              originalDuration: duration,
              wasTrimmed: true,
              date: day.dateStr,
              startTime: minutesToTime(currentMin),
              endTime: minutesToTime(currentMin + fitDuration)
            });
            scheduledToday += fitDuration;
            currentMin += fitDuration + p.shortBreakMinutes;
            scheduled = true;
            continue;
          }
        }

        if (dayIdx + 1 < validDays.length) {
          moveToDay(dayIdx + 1);
        } else {
          break;
        }
      }

      if (!scheduled) {
        scheduledTasks.push({
          ...task,
          date: 'Unscheduled',
          startTime: '00:00',
          endTime: '00:00',
          unscheduledReason: 'Insufficient capacity before deadline'
        });
      }
    }

    return scheduledTasks;
  },

  // Builds purposeful follow-up sessions when primary tasks finish before the selected duration ends.
  buildFollowUpSessions: (primaryTasks, gapCount, { planType = 'goal', intent = 'generic_goal', existingIds = new Set(), targetDuration = 60, validDays = [] } = {}) => {
    if (gapCount <= 0) return [];

    const isStudyOrExam = planType === 'syllabus' || intent === 'exam_preparation';
    const topicLabels = primaryTasks
      .map(t => (t.topic && t.topic !== 'Practice' && t.topic !== 'Revision' ? t.topic : t.title.replace(/^Study:\s*/i, '').replace(/\s*\([^)]*\)\s*$/, '')))
      .filter(Boolean);
    const firstTopic = topicLabels[0] || 'Core Concepts';
    const coreTopic = topicLabels[Math.floor(topicLabels.length / 2)] || firstTopic;
    const lateTopic = topicLabels[topicLabels.length - 1] || coreTopic;

    const studyStages = [
      { title: 'Active Recall & Summary Notes', topic: 'Revision', diff: 'Medium', isCore: true, desc: `Condense key takeaways and test recall across ${firstTopic} and related topics.` },
      { title: `Practice Questions: ${coreTopic}`, topic: 'Practice', diff: 'Hard', isCore: true, desc: `Solve exam-style practice questions focused on ${coreTopic} and core problem types.` },
      { title: 'Weak-Topic Diagnosis & Improvement', topic: 'Weak Topics', diff: 'Hard', isCore: true, desc: 'Identify mistakes from practice sessions and review weak areas in depth.' },
      { title: 'Timed Sectional Practice Drill', topic: 'Practice', diff: 'Hard', isCore: true, desc: `Run a timed problem set covering ${lateTopic} and mixed syllabus concepts.` },
      { title: 'Full-Length Mock Test', topic: 'Mock Test', diff: 'Hard', isCore: true, desc: 'Simulate real exam conditions to test pacing, accuracy, and endurance.' },
      { title: 'Mock Test Analysis & Error Log', topic: 'Review', diff: 'Medium', isCore: true, desc: 'Analyze every missed or slow question and update your weak-topic checklist.' },
      { title: 'Spaced Revision of High-Weight Topics', topic: 'Revision', diff: 'Medium', isCore: true, desc: `Revisit core definitions, formulas, and high-weight concepts from ${firstTopic}.` },
      { title: 'Targeted Weak-Area Remediation', topic: 'Weak Topics', diff: 'Medium', isCore: false, desc: 'Do focused drills on remaining tricky concepts flagged during mock review.' },
      { title: 'Rapid Formula & Concept Walkthrough', topic: 'Revision', diff: 'Easy', isCore: false, desc: 'Quick high-yield recap of key notes, diagrams, and common pitfalls.' },
      { title: 'Final Preparation & Readiness Check', topic: 'Final Prep', diff: 'Easy', isCore: true, desc: 'Light review of summary sheets and final exam readiness checklist.' }
    ];

    const goalStages = [
      { title: `Review & Refine: ${firstTopic}`, topic: 'Review', diff: 'Medium', isCore: true, desc: `Audit progress on ${firstTopic} and address gaps before advancing.` },
      { title: 'Targeted Practice & Problem Solving', topic: 'Practice', diff: 'Hard', isCore: true, desc: `Strengthen execution on ${coreTopic} with hands-on drills or iterations.` },
      { title: 'Weak-Spot Analysis & Improvement', topic: 'Improvement', diff: 'Hard', isCore: true, desc: 'Identify bottlenecks, bugs, or unclear areas and apply focused improvements.' },
      { title: 'Progress Checkpoint & Quality Audit', topic: 'Review', diff: 'Medium', isCore: true, desc: 'Verify outputs against requirements, quality standards, and deadline goals.' },
      { title: 'Mock Run / End-to-End Dry Run', topic: 'Mock Test', diff: 'Hard', isCore: true, desc: 'Simulate the final deliverable, interview, or presentation from start to finish.' },
      { title: 'Post-Run Refinement & Polish', topic: 'Polish', diff: 'Medium', isCore: false, desc: 'Incorporate feedback from the dry run and polish remaining weak points.' },
      { title: 'Consolidation & Key Takeaways', topic: 'Revision', diff: 'Medium', isCore: false, desc: `Summarize lessons learned and double-check details across ${lateTopic}.` },
      { title: 'Final Preparation & Readiness Check', topic: 'Final Prep', diff: 'Easy', isCore: true, desc: 'Complete final verification checklist and prepare for submission or delivery.' }
    ];

    const stageBank = isStudyOrExam ? studyStages : goalStages;
    const usedIds = new Set(existingIds);
    const added = [];
    let prevId = primaryTasks.length > 0 ? primaryTasks[primaryTasks.length - 1].id : null;
    let idCounter = 1;

    const nextId = () => {
      while (usedIds.has(`prep_${idCounter}`)) idCounter++;
      const id = `prep_${idCounter}`;
      usedIds.add(id);
      return id;
    };

    const usedTitles = new Set(primaryTasks.map(t => (t.title || '').toLowerCase()));
    const dayStartOffset = Math.max(0, validDays.length - gapCount);

    for (let i = 0; i < gapCount; i++) {
      // Reserve final preparation stage for the very last day when filling multiple days
      let template;
      if (i === gapCount - 1 && gapCount >= 2) {
        template = stageBank[stageBank.length - 1];
      } else {
        template = stageBank[i % (stageBank.length - 1)];
      }

      const cycleRound = Math.floor(i / (stageBank.length - 1));
      const focusTopic = topicLabels[i % Math.max(1, topicLabels.length)] || template.topic;
      let title = cycleRound === 0 ? template.title : `${template.title} — Focus: ${focusTopic}`;
      if (usedTitles.has(title.toLowerCase())) {
        title = `${template.title} (Part ${cycleRound + 2}: ${focusTopic})`;
      }
      usedTitles.add(title.toLowerCase());

      const targetDayCap = validDays[dayStartOffset + i]?.capacity || targetDuration;
      const duration = Math.max(15, Math.min(targetDuration, targetDayCap));
      const id = nextId();

      added.push({
        id,
        title,
        topic: template.topic,
        description: template.desc,
        duration,
        difficulty: template.diff,
        isCore: template.isCore,
        dependency: prevId,
        status: 'pending',
        isFollowUp: true
      });
      prevId = id;
    }

    return added;
  },

  ensureFullDurationCoverage: (tasks, deadline, prefs, options = {}) => {
    const now = options.now instanceof Date ? options.now : new Date();
    const planType = options.planType || 'goal';
    const intent = options.intent || 'generic_goal';
    const p = analysisPipeline.normalizePrefs(prefs);
    const validDays = analysisPipeline.getValidStudyDays(deadline, p, now);

    if (!tasks || tasks.length === 0 || validDays.length <= 1) {
      return tasks;
    }

    // Check whether existing schedule already covers every valid day
    const coveredDates = new Set(
      tasks.filter(t => t.date && t.date !== 'Unscheduled').map(t => t.date)
    );
    const hasUnscheduled = tasks.some(t => t.date === 'Unscheduled');
    if (coveredDates.size >= validDays.length || hasUnscheduled) {
      return tasks;
    }

    // Re-run clean dependency sort on existing primary tasks (no mutation)
    const cloned = tasks.map(t => ({ ...t }));
    const { sortedTasks } = analysisPipeline.resolveDependenciesAndSort(cloned);

    let fullList = sortedTasks;
    const gapCount = validDays.length - sortedTasks.length;

    if (gapCount > 0) {
      const existingIds = new Set(sortedTasks.map(t => t.id));
      const followUps = analysisPipeline.buildFollowUpSessions(sortedTasks, gapCount, {
        planType,
        intent,
        existingIds,
        targetDuration: Math.min(60, Math.max(30, Math.floor(analysisPipeline.calculateDailyCapacity(p) * 0.5))),
        validDays
      });
      fullList = [...sortedTasks, ...followUps];
    }

    // Recompute priorities across the full list (keeping all new follow-up tasks pending)
    fullList.forEach(t => {
      const score = analysisPipeline.calculatePriorityScore(t, fullList, deadline, now);
      t.priority = analysisPipeline.mapScoreToPriority(score);
      t.priorityReason = analysisPipeline.generatePriorityReason(t.priority, t, fullList);
      if (!t.status) t.status = 'pending';
    });

    const distributed = analysisPipeline.distributeTasksAcrossDays(fullList, validDays, p);

    // Safety fallback: if balanced spreading caused any task to fall Unscheduled due to day-cap mismatch,
    // keep the original valid sequential schedule rather than losing tasks.
    if (distributed.some(t => t.date === 'Unscheduled')) {
      return tasks;
    }

    return distributed;
  },

  generateSchedule: (tasks, prefs, now = new Date(), deadline = null) => {
    const p = analysisPipeline.normalizePrefs(prefs);
    const deadlineDate = analysisPipeline.parseDeadline(deadline);
    const lastStudyDay = getLastStudyDay(deadlineDate);
    const extendedMode = shouldUseExtendedHours(p, now, deadlineDate);
    const lunchStartMins = parseTime(p.lunchStart, 13 * 60);
    const lunchEndMins = parseTime(p.lunchEnd, 14 * 60);

    const maxDaysToSearch = 365;
    let currentDate = startOfLocalDay(now);
    let daysSearched = 0;

    let currentWindow = null;
    let currentMin = 0;
    let dayCap = 0;
    let scheduledToday = 0;

    const advanceToDay = (date) => {
      const d = new Date(date);
      while (daysSearched < maxDaysToSearch) {
        if (lastStudyDay && d > lastStudyDay) return false;
        const isExcludedSunday = !extendedMode && p.excludeSundays && d.getDay() === 0;
        if (!isExcludedSunday) {
          const win = extendedMode
            ? getExtendedWindowForDay(d, now, deadlineDate)
            : getStandardWindowForDay(d, p, now, deadlineDate);

          if (win) {
            const cap = calculateWindowCapacity(win.start, win.end, p);
            if (cap > 0) {
              currentDate = d;
              currentWindow = win;
              currentMin = win.start;
              dayCap = cap;
              scheduledToday = 0;
              return true;
            }
          }
        }
        d.setDate(d.getDate() + 1);
        daysSearched++;
      }
      return false;
    };

    const hasInitialSlot = advanceToDay(currentDate);
    const scheduledTasks = [];

    for (const task of tasks) {
      let duration = Math.max(1, Math.round(toSafeNumber(task.duration, 30)));
      let scheduled = false;

      if (!hasInitialSlot || !currentWindow) {
        scheduledTasks.push({
          ...task,
          date: 'Unscheduled',
          startTime: '00:00',
          endTime: '00:00',
          unscheduledReason: deadlineDate && deadlineDate.getTime() <= now.getTime()
            ? 'Deadline has already passed'
            : 'No available capacity before deadline'
        });
        continue;
      }

      let loopCounter = 0;
      while (!scheduled && loopCounter < 400) {
        loopCounter++;

        // Push past lunch if currently inside lunch window
        if (lunchEndMins > lunchStartMins && currentMin >= lunchStartMins && currentMin < lunchEndMins) {
          currentMin = lunchEndMins;
          continue;
        }

        const remainingWindow = currentWindow.end - currentMin;
        const remainingDayCap = dayCap - scheduledToday;

        // Determine if lunch overlaps the proposed slot [currentMin, currentMin + duration)
        const crossesLunch =
          lunchEndMins > lunchStartMins &&
          currentMin < lunchStartMins &&
          currentMin + duration > lunchStartMins &&
          lunchStartMins < currentWindow.end;

        if (crossesLunch) {
          currentMin = lunchEndMins;
          continue;
        }

        // Check whether task fits within remaining window and daily capacity cap
        if (duration <= remainingWindow && duration <= remainingDayCap) {
          const start = minutesToTime(currentMin);
          const end = minutesToTime(currentMin + duration);

          scheduledTasks.push({
            ...task,
            duration,
            date: formatDateLocal(currentDate),
            startTime: start,
            endTime: end
          });

          scheduledToday += duration;
          currentMin += duration + p.shortBreakMinutes;
          scheduled = true;
          continue;
        }

        // If task is too big for a completely fresh day's cap, fit what can safely run today
        // instead of overflowing maxDailyWorkMinutes or dropping into an infinite loop.
        if (scheduledToday === 0 && currentMin === currentWindow.start && duration > remainingDayCap && remainingDayCap >= 15) {
          const maxFit = Math.min(remainingDayCap, remainingWindow);
          let fitDuration = Math.min(duration, maxFit);
          const crossesLunchFit =
            lunchEndMins > lunchStartMins &&
            currentMin < lunchStartMins &&
            currentMin + fitDuration > lunchStartMins &&
            lunchStartMins < currentWindow.end;

          if (crossesLunchFit) {
            const beforeLunch = lunchStartMins - currentMin;
            if (beforeLunch >= 15) {
              fitDuration = beforeLunch;
            } else if (lunchEndMins < currentWindow.end) {
              currentMin = lunchEndMins;
              continue;
            }
          }

          if (fitDuration >= 15) {
            const start = minutesToTime(currentMin);
            const end = minutesToTime(currentMin + fitDuration);

            scheduledTasks.push({
              ...task,
              duration: fitDuration,
              originalDuration: duration,
              wasTrimmed: true,
              date: formatDateLocal(currentDate),
              startTime: start,
              endTime: end
            });

            scheduledToday += fitDuration;
            currentMin += fitDuration + p.shortBreakMinutes;
            scheduled = true;
            continue;
          }
        }

        // Otherwise move to next valid day
        const nextDay = new Date(currentDate);
        nextDay.setDate(nextDay.getDate() + 1);
        daysSearched++;
        if (!advanceToDay(nextDay)) {
          break;
        }
      }

      if (!scheduled) {
        scheduledTasks.push({
          ...task,
          date: 'Unscheduled',
          startTime: '00:00',
          endTime: '00:00',
          unscheduledReason: 'Insufficient capacity before deadline'
        });
      }
    }

    return scheduledTasks;
  },

  calculateRisk: (plan, now = new Date()) => {
    if (!plan || !plan.tasks) return { level: 'UNKNOWN', text: '' };
    
    const pendingTasks = plan.tasks.filter(t => t.status !== 'completed' && t.status !== 'skipped');
    const plannedRemainingMinutes = pendingTasks.reduce((acc, t) => acc + t.duration, 0);
    const unscheduledCount = pendingTasks.filter(t => t.date === 'Unscheduled').length;
    
    const availableMinutes = analysisPipeline.calculateTotalAvailableMinutes(plan.deadline, plan.prefs, now);
    const diff = availableMinutes - plannedRemainingMinutes;
    
    if (diff < 0 || unscheduledCount > 0) {
      const reason = diff < 0
        ? `required work exceeds available capacity by ${Math.abs(diff)} minutes`
        : `${unscheduledCount} task(s) could not fit before the deadline`;
      return { 
        level: 'HIGH', 
        text: `Schedule Risk: HIGH — ${reason}.` 
      };
    } else if (diff < 60) {
      return { 
        level: 'MEDIUM', 
        text: `Schedule Risk: MEDIUM — plan is feasible but buffer is shrinking (only ${diff} minutes remaining).` 
      };
    } else {
      return { 
        level: 'LOW', 
        text: `Schedule Risk: LOW — enough capacity with a healthy buffer of ${diff} minutes.` 
      };
    }
  },

  // Part 7: Accuracy, Performance, Consistency calculation
  calculateMetrics: (plan) => {
    const metrics = {
      accuracy: null,
      performance: null,
      consistency: null,
      trend: 'Not enough data'
    };

    if (!plan) return metrics;

    // Accuracy
    if (plan.assessments && plan.assessments.length > 0) {
      let totalCorrect = 0;
      let totalQuestions = 0;
      plan.assessments.forEach(a => {
        totalCorrect += a.correct;
        totalQuestions += a.total;
      });
      if (totalQuestions > 0) {
        metrics.accuracy = Math.round((totalCorrect / totalQuestions) * 100);
      }
      
      // Trend
      if (plan.assessments.length >= 2) {
        const sorted = [...plan.assessments].sort((a,b) => new Date(a.date) - new Date(b.date));
        const first = sorted[0].score;
        const last = sorted[sorted.length - 1].score;
        if (last > first + 5) metrics.trend = 'Improving';
        else if (last < first - 5) metrics.trend = 'Declining';
        else metrics.trend = 'Stable';
      } else {
        metrics.trend = 'Trend unavailable — complete more assessments.';
      }
    } else {
      metrics.trend = 'Trend unavailable — complete more assessments.';
    }

    // Consistency (completed tasks / total tasks)
    if (plan.tasks && plan.tasks.length > 0) {
      const completedTasks = plan.tasks.filter(t => t.status === 'completed').length;
      const totalTasks = plan.tasks.length;
      metrics.consistency = Math.round((completedTasks / totalTasks) * 100);
    }

    // Performance (weighted avg)
    if (metrics.accuracy !== null && metrics.consistency !== null) {
      metrics.performance = Math.round((metrics.accuracy * 0.6) + (metrics.consistency * 0.4));
    } else if (metrics.accuracy !== null) {
      metrics.performance = metrics.accuracy;
    } else if (metrics.consistency !== null) {
      metrics.performance = metrics.consistency;
    }

    return metrics;
  }
};

function deadlineDateValue(date) {
  return date.getTime();
}
