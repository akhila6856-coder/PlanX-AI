import crypto from 'node:crypto';

export const DEFAULT_NOTIFICATION_SETTINGS = {
  enabled: true,
  studyReminders: true,
  studyLeadMinutes: 10, // 5, 10, 15, or custom 1–180
  breakReminders: true,
  deadlineReminders: true,
  deadlineLeadMinutes: 120, // 2 hours before deadline by default
  dailySummary: true,
  dailySummaryTime: '20:00' // local HH:mm
};

const isValidTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(t);
const isValidDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

export const normalizeNotificationSettings = (raw = {}) => {
  const s = raw && typeof raw === 'object' ? raw : {};
  const studyLead = Number(s.studyLeadMinutes);
  const deadlineLead = Number(s.deadlineLeadMinutes);

  return {
    enabled: s.enabled !== undefined ? Boolean(s.enabled) : DEFAULT_NOTIFICATION_SETTINGS.enabled,
    studyReminders: s.studyReminders !== undefined ? Boolean(s.studyReminders) : DEFAULT_NOTIFICATION_SETTINGS.studyReminders,
    studyLeadMinutes: Number.isFinite(studyLead) && studyLead >= 1 && studyLead <= 180
      ? Math.round(studyLead)
      : DEFAULT_NOTIFICATION_SETTINGS.studyLeadMinutes,
    breakReminders: s.breakReminders !== undefined ? Boolean(s.breakReminders) : DEFAULT_NOTIFICATION_SETTINGS.breakReminders,
    deadlineReminders: s.deadlineReminders !== undefined ? Boolean(s.deadlineReminders) : DEFAULT_NOTIFICATION_SETTINGS.deadlineReminders,
    deadlineLeadMinutes: Number.isFinite(deadlineLead) && deadlineLead >= 5 && deadlineLead <= 10080
      ? Math.round(deadlineLead)
      : DEFAULT_NOTIFICATION_SETTINGS.deadlineLeadMinutes,
    dailySummary: s.dailySummary !== undefined ? Boolean(s.dailySummary) : DEFAULT_NOTIFICATION_SETTINGS.dailySummary,
    dailySummaryTime: isValidTime(s.dailySummaryTime)
      ? s.dailySummaryTime
      : DEFAULT_NOTIFICATION_SETTINGS.dailySummaryTime
  };
};

// Convert a user's local (YYYY-MM-DD, HH:mm) into UTC epoch ms using IANA timezone (preferred) or offset fallback.
export const localDateTimeToUtcMs = (dateStr, timeStr, { timezone, timezoneOffsetMinutes = 0 } = {}) => {
  if (!isValidDate(dateStr) || !isValidTime(timeStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0);

  if (timezone && typeof timezone === 'string') {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      });

      const getOffsetMs = (utcMs) => {
        const parts = Object.fromEntries(
          formatter.formatToParts(new Date(utcMs)).map(p => [p.type, p.value])
        );
        const h = Number(parts.hour) === 24 ? 0 : Number(parts.hour);
        const asUtc = Date.UTC(
          Number(parts.year),
          Number(parts.month) - 1,
          Number(parts.day),
          h,
          Number(parts.minute),
          Number(parts.second),
          0
        );
        return asUtc - utcMs;
      };

      // Two-pass adjustment handles DST transitions accurately
      const offset1 = getOffsetMs(naiveUtcMs);
      const pass1 = naiveUtcMs - offset1;
      const offset2 = getOffsetMs(pass1);
      return naiveUtcMs - offset2;
    } catch {
      // Invalid timezone name: fall back to timezoneOffsetMinutes
    }
  }

  // Note: JS Date.getTimezoneOffset() is UTC - local (e.g. IST UTC+5:30 => -330)
  return naiveUtcMs + Number(timezoneOffsetMinutes || 0) * 60000;
};

export const formatLocalDateForTz = (utcMs, { timezone, timezoneOffsetMinutes = 0 } = {}) => {
  if (timezone && typeof timezone === 'string') {
    try {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        })
          .formatToParts(new Date(utcMs))
          .map(p => [p.type, p.value])
      );
      return `${parts.year}-${parts.month}-${parts.day}`;
    } catch {
      // fallback below
    }
  }
  const shifted = new Date(utcMs - Number(timezoneOffsetMinutes || 0) * 60000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const addDaysToDateStr = (dateStr, delta) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
};

const parseDeadlineToUtcMs = (deadlineStr, tzInfo) => {
  if (!deadlineStr || typeof deadlineStr !== 'string') return null;
  const trimmed = deadlineStr.trim();
  if (isValidDate(trimmed)) {
    return localDateTimeToUtcMs(trimmed, '09:00', tzInfo);
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    const [dPart, tPart] = trimmed.split('T');
    return localDateTimeToUtcMs(dPart, tPart, tzInfo);
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
};

const makeReminder = ({ subscriptionId, planId, taskId = null, type, scheduledForMs, title, body, url = '/dashboard' }) => {
  const roundedMs = Math.round(scheduledForMs);
  const dedupeKey = `${subscriptionId}:${planId}:${type}:${taskId || 'plan'}:${roundedMs}`;
  const id = crypto.createHash('sha256').update(dedupeKey).digest('hex').slice(0, 16);
  return {
    id,
    dedupeKey,
    subscriptionId,
    planId,
    taskId,
    type,
    scheduledForMs: roundedMs,
    scheduledForIso: new Date(roundedMs).toISOString(),
    payload: {
      title,
      body,
      url,
      tag: `${type}:${planId}:${taskId || 'plan'}`,
      type
    }
  };
};

export const buildDailySummaryBody = (plan, targetDateStr) => {
  const tasks = Array.isArray(plan?.tasks) ? plan.tasks : [];
  const completed = tasks.filter(t => t.status === 'completed').length;
  const pending = tasks.filter(t => t.status !== 'completed' && t.status !== 'skipped').length;
  const nextDateStr = addDaysToDateStr(targetDateStr, 1);
  const nextDayTasks = tasks.filter(
    t => t.status !== 'completed' && t.status !== 'skipped' && t.date === nextDateStr
  );

  let nextPreview = 'No pending sessions scheduled tomorrow.';
  if (nextDayTasks.length > 0) {
    const previewTitles = nextDayTasks.slice(0, 2).map(t => t.title).join(', ');
    const more = nextDayTasks.length > 2 ? ` +${nextDayTasks.length - 2} more` : '';
    nextPreview = `Tomorrow: ${previewTitles}${more}.`;
  }

  return `Completed: ${completed}, Pending: ${pending}. ${nextPreview}`;
};

export const buildRemindersForPlan = ({
  subscriptionId,
  plan,
  settings,
  timezone = 'UTC',
  timezoneOffsetMinutes = 0,
  nowMs = Date.now()
}) => {
  const cfg = normalizeNotificationSettings(settings);
  if (!cfg.enabled || !plan || !Array.isArray(plan.tasks) || plan.tasks.length === 0) {
    return [];
  }

  const tzInfo = { timezone, timezoneOffsetMinutes };
  const planId = String(plan.id || 'active_plan');
  const reminders = [];
  const pendingTasks = plan.tasks.filter(t => t.status !== 'completed' && t.status !== 'skipped');
  const breakMinutes = Number.isFinite(Number(plan?.prefs?.shortBreakMinutes))
    ? Number(plan.prefs.shortBreakMinutes)
    : 15;

  // 1. Study session reminders & 2. Break reminders (pending tasks only)
  for (const task of pendingTasks) {
    if (!isValidDate(task.date) || !isValidTime(task.startTime)) continue;

    if (cfg.studyReminders) {
      const startMs = localDateTimeToUtcMs(task.date, task.startTime, tzInfo);
      if (startMs !== null) {
        const remindAtMs = startMs - cfg.studyLeadMinutes * 60000;
        if (remindAtMs > nowMs) {
          reminders.push(
            makeReminder({
              subscriptionId,
              planId,
              taskId: task.id,
              type: 'study',
              scheduledForMs: remindAtMs,
              title: 'PlanX Study Reminder',
              body: `Your "${task.title}" session starts in ${cfg.studyLeadMinutes} minute${cfg.studyLeadMinutes === 1 ? '' : 's'}.`,
              url: '/plan'
            })
          );
        }
      }
    }

    if (cfg.breakReminders && isValidTime(task.endTime) && breakMinutes > 0) {
      const endMs = localDateTimeToUtcMs(task.date, task.endTime, tzInfo);
      if (endMs !== null && endMs > nowMs) {
        const duration = Number(task.duration) || 0;
        reminders.push(
          makeReminder({
            subscriptionId,
            planId,
            taskId: task.id,
            type: 'break',
            scheduledForMs: endMs,
            title: 'Time for a Break',
            body: duration > 0
              ? `You have completed ${duration} minutes of studying. Take a ${breakMinutes}-minute break.`
              : `Session "${task.title}" ended. Take a ${breakMinutes}-minute break.`,
            url: '/plan'
          })
        );
      }
    }
  }

  // 3. Deadline reminders (skip entirely if no pending tasks remain)
  if (cfg.deadlineReminders && pendingTasks.length > 0) {
    const deadlineMs = parseDeadlineToUtcMs(plan.examDate || plan.deadline, tzInfo);
    if (deadlineMs !== null) {
      const remindAtMs = deadlineMs - cfg.deadlineLeadMinutes * 60000;
      if (remindAtMs > nowMs) {
        const leadLabel = cfg.deadlineLeadMinutes >= 60 && cfg.deadlineLeadMinutes % 60 === 0
          ? `${cfg.deadlineLeadMinutes / 60} hour${cfg.deadlineLeadMinutes === 60 ? '' : 's'}`
          : `${cfg.deadlineLeadMinutes} minutes`;
        reminders.push(
          makeReminder({
            subscriptionId,
            planId,
            type: 'deadline',
            scheduledForMs: remindAtMs,
            title: 'Approaching Deadline',
            body: `"${plan.goal || 'Your PlanX plan'}" is due in ${leadLabel} (${pendingTasks.length} pending task${pendingTasks.length === 1 ? '' : 's'} remaining).`,
            url: '/dashboard'
          })
        );
      }
    }
  }

  // 4. Daily progress summary (schedule today if still upcoming, else tomorrow)
  if (cfg.dailySummary) {
    const todayLocal = formatLocalDateForTz(nowMs, tzInfo);
    let summaryDate = todayLocal;
    let summaryMs = localDateTimeToUtcMs(summaryDate, cfg.dailySummaryTime, tzInfo);

    if (summaryMs !== null && summaryMs <= nowMs) {
      summaryDate = addDaysToDateStr(todayLocal, 1);
      summaryMs = localDateTimeToUtcMs(summaryDate, cfg.dailySummaryTime, tzInfo);
    }

    if (summaryMs !== null && summaryMs > nowMs) {
      reminders.push(
        makeReminder({
          subscriptionId,
          planId,
          taskId: summaryDate,
          type: 'daily_summary',
          scheduledForMs: summaryMs,
          title: 'Daily Progress Summary',
          body: buildDailySummaryBody(plan, summaryDate),
          url: '/dashboard'
        })
      );
    }
  }

  return reminders.sort((a, b) => a.scheduledForMs - b.scheduledForMs);
};

export const createReminderScheduler = ({ store, pushService, intervalMs = 15000 }) => {
  let timer = null;
  let running = false;

  const rescheduleSubscription = (subscriptionRecord, nowMs = Date.now()) => {
    if (!subscriptionRecord) return { scheduledCount: 0, cancelledCount: 0 };
    const reminders = buildRemindersForPlan({
      subscriptionId: subscriptionRecord.id,
      plan: subscriptionRecord.plan,
      settings: subscriptionRecord.settings,
      timezone: subscriptionRecord.timezone,
      timezoneOffsetMinutes: subscriptionRecord.timezoneOffsetMinutes,
      nowMs
    });
    return store.replaceRemindersForSubscription(subscriptionRecord.id, reminders);
  };

  const runDueReminders = async (nowMs = Date.now()) => {
    if (running) return { sent: 0, failed: 0, removedSubscriptions: 0 };
    running = true;
    let sent = 0;
    let failed = 0;
    let removedSubscriptions = 0;

    try {
      const due = store.getDueReminders(nowMs);
      for (const reminder of due) {
        // Double-check deduplication before sending
        if (store.hasSentKey(reminder.dedupeKey)) {
          store.markReminderCancelled(reminder.id, 'duplicate');
          continue;
        }

        const sub = store.getSubscriptionById(reminder.subscriptionId);
        if (!sub || !sub.settings?.enabled) {
          store.markReminderCancelled(reminder.id, 'subscription_disabled_or_missing');
          continue;
        }

        // Verify task wasn't completed/skipped after reminder was queued
        if ((reminder.type === 'study' || reminder.type === 'break') && reminder.taskId && sub.plan?.tasks) {
          const task = sub.plan.tasks.find(t => t.id === reminder.taskId);
          if (!task || task.status === 'completed' || task.status === 'skipped') {
            store.markReminderCancelled(reminder.id, 'task_completed_or_skipped');
            continue;
          }
        }

        try {
          await pushService.send(sub.subscription, reminder.payload);
          store.markReminderSent(reminder.id, new Date(nowMs).toISOString());
          sent++;

          // Queue next day's summary automatically after sending today's summary
          if (reminder.type === 'daily_summary') {
            rescheduleSubscription(sub, nowMs + 60000);
          }
        } catch (err) {
          const status = Number(err?.statusCode ?? err?.status) || 0;
          if (status === 404 || status === 410) {
            store.removeSubscription(sub.id);
            removedSubscriptions++;
          } else {
            store.markReminderFailed(reminder.id, err?.message || 'Delivery failed');
            failed++;
          }
        }
      }
      return { sent, failed, removedSubscriptions };
    } finally {
      running = false;
    }
  };

  return {
    rescheduleSubscription,
    runDueReminders,
    start: () => {
      if (timer) return;
      // Reload persisted state and immediately check for any due reminders on restart
      store.reload();
      runDueReminders().catch(err => {
        console.error('[PlanX ReminderScheduler] Startup check error:', err.message);
      });
      timer = setInterval(() => {
        runDueReminders().catch(err => {
          console.error('[PlanX ReminderScheduler] Tick error:', err.message);
        });
      }, intervalMs);
      if (typeof timer.unref === 'function') timer.unref();
    },
    stop: () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  };
};
