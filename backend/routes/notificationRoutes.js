import express from 'express';
import { hashEndpoint } from '../services/notificationStore.js';
import { normalizeNotificationSettings } from '../services/reminderEngine.js';

const isValidPushSubscription = (sub) => {
  if (!sub || typeof sub !== 'object') return false;
  if (typeof sub.endpoint !== 'string' || !sub.endpoint.trim()) return false;
  try {
    const parsed = new URL(sub.endpoint);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  } catch {
    return false;
  }
  if (!sub.keys || typeof sub.keys !== 'object') return false;
  if (typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string') return false;
  if (!sub.keys.p256dh.trim() || !sub.keys.auth.trim()) return false;
  return true;
};

export const createNotificationRouter = ({ store, pushService, scheduler }) => {
  const router = express.Router();

  // Only exposes the public VAPID key (never private key)
  router.get('/vapid-public-key', (_req, res) => {
    try {
      res.json({ publicKey: pushService.getPublicKey() });
    } catch {
      res.status(500).json({ error: 'Failed to load push notification key.', code: 'VAPID_ERROR' });
    }
  });

  router.post('/subscribe', (req, res) => {
    const { subscription, settings, timezone, timezoneOffsetMinutes, plan } = req.body || {};
    if (!isValidPushSubscription(subscription)) {
      return res.status(400).json({ error: 'Invalid push subscription object.', code: 'INVALID_SUBSCRIPTION' });
    }

    const normalizedSettings = normalizeNotificationSettings(settings);
    const record = store.upsertSubscription({
      subscription,
      settings: normalizedSettings,
      timezone: typeof timezone === 'string' ? timezone : 'UTC',
      timezoneOffsetMinutes,
      plan: plan && typeof plan === 'object' ? plan : undefined
    });

    const summary = scheduler.rescheduleSubscription(record);
    return res.json({
      ok: true,
      subscriptionId: record.id,
      settings: normalizedSettings,
      ...summary
    });
  });

  const handleUnsubscribe = (req, res) => {
    const endpoint = req.body?.endpoint || req.body?.subscription?.endpoint;
    const subscriptionId = req.body?.subscriptionId || (endpoint ? hashEndpoint(endpoint) : null);

    if (!subscriptionId) {
      return res.status(400).json({ error: 'Subscription endpoint or ID is required.', code: 'MISSING_SUBSCRIPTION' });
    }

    const removed = store.removeSubscription(subscriptionId);
    return res.json({ ok: true, removed });
  };

  router.post('/unsubscribe', handleUnsubscribe);
  router.delete('/unsubscribe', handleUnsubscribe);

  router.post('/settings', (req, res) => {
    const endpoint = req.body?.endpoint || req.body?.subscription?.endpoint;
    const subscriptionId = req.body?.subscriptionId || (endpoint ? hashEndpoint(endpoint) : null);
    if (!subscriptionId) {
      return res.status(400).json({ error: 'Subscription endpoint or ID is required.', code: 'MISSING_SUBSCRIPTION' });
    }

    const normalizedSettings = normalizeNotificationSettings(req.body?.settings);
    const updated = store.updateSubscriptionSettings(subscriptionId, normalizedSettings, {
      timezone: typeof req.body?.timezone === 'string' ? req.body.timezone : undefined,
      timezoneOffsetMinutes: req.body?.timezoneOffsetMinutes
    });

    if (!updated) {
      return res.status(404).json({ error: 'Subscription not found.', code: 'SUBSCRIPTION_NOT_FOUND' });
    }

    const summary = scheduler.rescheduleSubscription(updated);
    return res.json({ ok: true, settings: normalizedSettings, ...summary });
  });

  router.post('/sync-plan', (req, res) => {
    const endpoint = req.body?.endpoint || req.body?.subscription?.endpoint;
    const subscriptionId = req.body?.subscriptionId || (endpoint ? hashEndpoint(endpoint) : null);
    const plan = req.body?.plan;

    if (!subscriptionId) {
      return res.status(400).json({ error: 'Subscription endpoint or ID is required.', code: 'MISSING_SUBSCRIPTION' });
    }
    if (plan !== null && (!plan || typeof plan !== 'object' || !Array.isArray(plan.tasks))) {
      return res.status(400).json({ error: 'Valid plan with tasks array (or null) is required.', code: 'INVALID_PLAN' });
    }

    const updated = store.updateSubscriptionPlan(subscriptionId, plan, {
      timezone: typeof req.body?.timezone === 'string' ? req.body.timezone : undefined,
      timezoneOffsetMinutes: req.body?.timezoneOffsetMinutes
    });

    if (!updated) {
      return res.status(404).json({ error: 'Subscription not found.', code: 'SUBSCRIPTION_NOT_FOUND' });
    }

    const summary = scheduler.rescheduleSubscription(updated);
    return res.json({ ok: true, ...summary });
  });

  router.post('/test', async (req, res) => {
    const endpoint = req.body?.endpoint || req.body?.subscription?.endpoint;
    const subscriptionId = req.body?.subscriptionId || (endpoint ? hashEndpoint(endpoint) : null);
    if (!subscriptionId) {
      return res.status(400).json({ error: 'Subscription endpoint or ID is required.', code: 'MISSING_SUBSCRIPTION' });
    }

    const sub = store.getSubscriptionById(subscriptionId);
    if (!sub) {
      return res.status(404).json({ error: 'Subscription not found. Please subscribe first.', code: 'SUBSCRIPTION_NOT_FOUND' });
    }

    try {
      await pushService.send(sub.subscription, {
        title: 'PlanX AI Test Notification',
        body: 'Background push notifications are working! You will receive reminders even when the tab is closed.',
        url: '/notifications',
        tag: 'planx-test',
        type: 'test'
      });
      return res.json({ ok: true, message: 'Test notification sent.' });
    } catch (err) {
      const status = Number(err?.statusCode ?? err?.status) || 0;
      if (status === 404 || status === 410) {
        store.removeSubscription(sub.id);
        return res.status(410).json({
          error: 'Push subscription has expired and was removed. Please re-subscribe.',
          code: 'SUBSCRIPTION_EXPIRED'
        });
      }
      return res.status(502).json({
        error: `Failed to deliver test notification: ${err?.message || 'Unknown error'}`,
        code: 'PUSH_DELIVERY_FAILED'
      });
    }
  });

  router.get('/status', (req, res) => {
    const endpoint = req.query?.endpoint;
    const subscriptionId = req.query?.subscriptionId || (endpoint ? hashEndpoint(endpoint) : null);

    if (!subscriptionId) {
      return res.json({
        subscribed: false,
        scheduledCount: 0,
        nextReminder: null,
        upcomingReminders: []
      });
    }

    const sub = store.getSubscriptionById(subscriptionId);
    if (!sub) {
      return res.json({
        subscribed: false,
        scheduledCount: 0,
        nextReminder: null,
        upcomingReminders: []
      });
    }

    const scheduled = store
      .listReminders({ subscriptionId: sub.id, status: 'scheduled' })
      .sort((a, b) => a.scheduledForMs - b.scheduledForMs);

    return res.json({
      subscribed: true,
      subscriptionId: sub.id,
      timezone: sub.timezone,
      settings: normalizeNotificationSettings(sub.settings),
      scheduledCount: scheduled.length,
      nextReminder: scheduled[0]
        ? {
            type: scheduled[0].type,
            scheduledForIso: scheduled[0].scheduledForIso,
            title: scheduled[0].payload.title,
            body: scheduled[0].payload.body
          }
        : null,
      upcomingReminders: scheduled.slice(0, 8).map(r => ({
        id: r.id,
        type: r.type,
        scheduledForIso: r.scheduledForIso,
        title: r.payload.title,
        body: r.payload.body
      }))
    });
  });

  return router;
};
