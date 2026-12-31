import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const resolveDefaultStorePath = () =>
  (process.env.NOTIFICATION_STORE_PATH && process.env.NOTIFICATION_STORE_PATH.trim()) ||
  fileURLToPath(new URL('../data/notifications.json', import.meta.url));

const MAX_SENT_KEYS = 5000;
const MAX_HISTORY_REMINDERS = 500;

const createEmptyState = () => ({
  vapidKeys: null,
  subscriptions: [],
  reminders: [],
  sentKeys: []
});

export const hashEndpoint = (endpoint) =>
  crypto.createHash('sha256').update(String(endpoint || '')).digest('hex').slice(0, 24);

export const createNotificationStore = ({ filePath = resolveDefaultStorePath() } = {}) => {
  const ensureDir = () => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  };

  const loadState = () => {
    try {
      if (!fs.existsSync(filePath)) return createEmptyState();
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        vapidKeys: parsed?.vapidKeys || null,
        subscriptions: Array.isArray(parsed?.subscriptions) ? parsed.subscriptions : [],
        reminders: Array.isArray(parsed?.reminders) ? parsed.reminders : [],
        sentKeys: Array.isArray(parsed?.sentKeys) ? parsed.sentKeys : []
      };
    } catch (err) {
      console.error('[PlanX NotificationStore] Failed to load state, starting fresh:', err.message);
      return createEmptyState();
    }
  };

  let state = loadState();

  const persist = () => {
    ensureDir();
    // Prune rolling history while keeping all active scheduled reminders
    if (state.sentKeys.length > MAX_SENT_KEYS) {
      state.sentKeys = state.sentKeys.slice(-MAX_SENT_KEYS);
    }
    const active = state.reminders.filter(r => r.status === 'scheduled');
    const history = state.reminders
      .filter(r => r.status !== 'scheduled')
      .slice(-MAX_HISTORY_REMINDERS);
    state.reminders = [...active, ...history];

    const tempPath = `${filePath}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tempPath, filePath);
  };

  return {
    filePath,
    reload: () => {
      state = loadState();
      return state;
    },

    getVapidKeys: () => (state.vapidKeys ? { ...state.vapidKeys } : null),
    setVapidKeys: (keys) => {
      state.vapidKeys = { publicKey: keys.publicKey, privateKey: keys.privateKey };
      persist();
    },

    listSubscriptions: () => state.subscriptions.map(s => ({ ...s })),
    getSubscriptionById: (id) => {
      const sub = state.subscriptions.find(s => s.id === id);
      return sub ? { ...sub } : null;
    },
    getSubscriptionByEndpoint: (endpoint) => {
      const id = hashEndpoint(endpoint);
      return state.subscriptions.find(s => s.id === id) || null;
    },

    upsertSubscription: ({ subscription, settings, timezone, timezoneOffsetMinutes, plan }) => {
      const id = hashEndpoint(subscription.endpoint);
      const nowIso = new Date().toISOString();
      const idx = state.subscriptions.findIndex(s => s.id === id);

      const existing = idx >= 0 ? state.subscriptions[idx] : null;
      const record = {
        id,
        subscription,
        settings: settings || existing?.settings || {},
        timezone: timezone || existing?.timezone || 'UTC',
        timezoneOffsetMinutes: Number.isFinite(Number(timezoneOffsetMinutes))
          ? Number(timezoneOffsetMinutes)
          : (existing?.timezoneOffsetMinutes ?? 0),
        plan: plan !== undefined ? plan : (existing?.plan || null),
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso
      };

      if (idx >= 0) {
        state.subscriptions[idx] = record;
      } else {
        state.subscriptions.push(record);
      }

      persist();
      return { ...record };
    },

    updateSubscriptionSettings: (id, settings, { timezone, timezoneOffsetMinutes } = {}) => {
      const sub = state.subscriptions.find(s => s.id === id);
      if (!sub) return null;
      sub.settings = settings;
      if (timezone) sub.timezone = timezone;
      if (Number.isFinite(Number(timezoneOffsetMinutes))) {
        sub.timezoneOffsetMinutes = Number(timezoneOffsetMinutes);
      }
      sub.updatedAt = new Date().toISOString();
      persist();
      return { ...sub };
    },

    updateSubscriptionPlan: (id, plan, { timezone, timezoneOffsetMinutes } = {}) => {
      const sub = state.subscriptions.find(s => s.id === id);
      if (!sub) return null;
      sub.plan = plan;
      if (timezone) sub.timezone = timezone;
      if (Number.isFinite(Number(timezoneOffsetMinutes))) {
        sub.timezoneOffsetMinutes = Number(timezoneOffsetMinutes);
      }
      sub.updatedAt = new Date().toISOString();
      persist();
      return { ...sub };
    },

    removeSubscription: (id) => {
      const before = state.subscriptions.length;
      state.subscriptions = state.subscriptions.filter(s => s.id !== id);
      const removed = state.subscriptions.length < before;
      // Cancel all scheduled reminders belonging to this subscription
      state.reminders.forEach(r => {
        if (r.subscriptionId === id && r.status === 'scheduled') {
          r.status = 'cancelled';
          r.cancelledReason = 'unsubscribed';
          r.updatedAt = new Date().toISOString();
        }
      });
      persist();
      return removed;
    },

    listReminders: (filter = {}) => {
      return state.reminders
        .filter(r => {
          if (filter.subscriptionId && r.subscriptionId !== filter.subscriptionId) return false;
          if (filter.status && r.status !== filter.status) return false;
          if (filter.type && r.type !== filter.type) return false;
          return true;
        })
        .map(r => ({ ...r }));
    },

    hasSentKey: (dedupeKey) => state.sentKeys.includes(dedupeKey),

    replaceRemindersForSubscription: (subscriptionId, newReminders) => {
      const nowIso = new Date().toISOString();
      const sentSet = new Set(state.sentKeys);
      const keptOther = state.reminders.filter(
        r => r.subscriptionId !== subscriptionId || r.status !== 'scheduled'
      );

      // Deduplicate against sentKeys and within newReminders
      const seenKeys = new Set();
      const uniqueNew = [];
      for (const r of newReminders) {
        if (!r.dedupeKey || sentSet.has(r.dedupeKey) || seenKeys.has(r.dedupeKey)) continue;
        seenKeys.add(r.dedupeKey);
        uniqueNew.push({
          ...r,
          subscriptionId,
          status: 'scheduled',
          createdAt: r.createdAt || nowIso,
          updatedAt: nowIso
        });
      }

      // Track cancelled count for transparency (previously scheduled reminders not re-added)
      const prevScheduled = state.reminders.filter(
        r => r.subscriptionId === subscriptionId && r.status === 'scheduled'
      );
      const newKeySet = new Set(uniqueNew.map(r => r.dedupeKey));
      const cancelled = prevScheduled
        .filter(r => !newKeySet.has(r.dedupeKey))
        .map(r => ({
          ...r,
          status: 'cancelled',
          cancelledReason: 'rescheduled_or_completed',
          updatedAt: nowIso
        }));

      state.reminders = [...keptOther, ...cancelled, ...uniqueNew];
      persist();
      return { scheduledCount: uniqueNew.length, cancelledCount: cancelled.length };
    },

    markReminderSent: (reminderId, sentAtIso = new Date().toISOString()) => {
      const r = state.reminders.find(item => item.id === reminderId);
      if (!r) return false;
      r.status = 'sent';
      r.sentAt = sentAtIso;
      r.updatedAt = sentAtIso;
      if (r.dedupeKey && !state.sentKeys.includes(r.dedupeKey)) {
        state.sentKeys.push(r.dedupeKey);
      }
      persist();
      return true;
    },

    markReminderFailed: (reminderId, errorMessage) => {
      const r = state.reminders.find(item => item.id === reminderId);
      if (!r) return false;
      r.status = 'failed';
      r.error = String(errorMessage || 'Push delivery failed').slice(0, 300);
      r.updatedAt = new Date().toISOString();
      persist();
      return true;
    },

    markReminderCancelled: (reminderId, reason = 'cancelled') => {
      const r = state.reminders.find(item => item.id === reminderId);
      if (!r) return false;
      r.status = 'cancelled';
      r.cancelledReason = reason;
      r.updatedAt = new Date().toISOString();
      persist();
      return true;
    },

    getDueReminders: (nowMs = Date.now()) => {
      return state.reminders
        .filter(r => r.status === 'scheduled' && r.scheduledForMs <= nowMs)
        .sort((a, b) => a.scheduledForMs - b.scheduledForMs)
        .map(r => ({ ...r }));
    }
  };
};
