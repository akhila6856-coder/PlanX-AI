const SETTINGS_KEY = 'planx_notification_settings';
const SUB_ID_KEY = 'planx_push_subscription_id';
const RAW_API_ORIGIN = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_BASE_URL) || '';
const API_ORIGIN = String(RAW_API_ORIGIN).trim().replace(/\/+$/, '');
const API_BASE = `${API_ORIGIN}/api/notifications`;

export const DEFAULT_NOTIFICATION_SETTINGS = {
  enabled: false,
  studyReminders: true,
  studyLeadMinutes: 10,
  breakReminders: true,
  deadlineReminders: true,
  deadlineLeadMinutes: 120,
  dailySummary: true,
  dailySummaryTime: '20:00'
};

export const urlBase64ToUint8Array = (base64String) => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
};

const getTimezoneInfo = () => {
  let timezone = 'UTC';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    timezone = 'UTC';
  }
  return {
    timezone,
    timezoneOffsetMinutes: new Date().getTimezoneOffset()
  };
};

const requestJson = async (url, options = {}) => {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const err = new Error(data?.error || `Request failed with HTTP ${response.status}.`);
    err.code = data?.code || `HTTP_${response.status}`;
    err.status = response.status;
    throw err;
  }
  return data;
};

export const notificationService = {
  isSupported: () =>
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window,

  getPermission: () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission; // 'default' | 'granted' | 'denied'
  },

  loadSettings: () => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) return { ...DEFAULT_NOTIFICATION_SETTINGS, ...JSON.parse(raw) };
    } catch {
      // ignore storage errors
    }
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  },

  saveSettingsLocal: (settings) => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  },

  getSubscriptionId: () => {
    try {
      return localStorage.getItem(SUB_ID_KEY);
    } catch {
      return null;
    }
  },

  setSubscriptionId: (id) => {
    try {
      if (id) localStorage.setItem(SUB_ID_KEY, id);
      else localStorage.removeItem(SUB_ID_KEY);
    } catch {
      // ignore
    }
  },

  requestPermission: async () => {
    if (!notificationService.isSupported()) {
      throw new Error('This browser does not support Web Push notifications.');
    }
    return await Notification.requestPermission();
  },

  registerServiceWorker: async () => {
    if (!('serviceWorker' in navigator)) {
      throw new Error('Service Workers are not supported in this browser.');
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    return reg;
  },

  subscribe: async ({ settings, plan = null }) => {
    if (!notificationService.isSupported()) {
      throw new Error('Your browser does not support background push notifications.');
    }

    let permission = notificationService.getPermission();
    if (permission !== 'granted') {
      permission = await notificationService.requestPermission();
    }
    if (permission !== 'granted') {
      const err = new Error(
        permission === 'denied'
          ? 'Notification permission was denied. Enable notifications in your browser site settings to subscribe.'
          : 'Notification permission was dismissed.'
      );
      err.code = 'PERMISSION_DENIED';
      throw err;
    }

    const reg = await notificationService.registerServiceWorker();
    const { publicKey } = await requestJson(`${API_BASE}/vapid-public-key`);
    if (!publicKey) {
      throw new Error('Backend did not return a VAPID public key.');
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey)
      });
    }

    const subJson = subscription.toJSON();
    const tz = getTimezoneInfo();
    const normalizedSettings = { ...DEFAULT_NOTIFICATION_SETTINGS, ...settings, enabled: true };

    const result = await requestJson(`${API_BASE}/subscribe`, {
      method: 'POST',
      body: JSON.stringify({
        subscription: subJson,
        settings: normalizedSettings,
        ...tz,
        plan
      })
    });

    notificationService.setSubscriptionId(result.subscriptionId);
    notificationService.saveSettingsLocal(normalizedSettings);
    return result;
  },

  unsubscribe: async () => {
    const subscriptionId = notificationService.getSubscriptionId();
    let endpoint = null;

    if (notificationService.isSupported()) {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const existing = reg ? await reg.pushManager.getSubscription() : null;
      if (existing) {
        endpoint = existing.endpoint;
        await existing.unsubscribe().catch(() => {});
      }
    }

    if (subscriptionId || endpoint) {
      await requestJson(`${API_BASE}/unsubscribe`, {
        method: 'POST',
        body: JSON.stringify({ subscriptionId, endpoint })
      }).catch(() => {});
    }

    notificationService.setSubscriptionId(null);
    const updated = { ...notificationService.loadSettings(), enabled: false };
    notificationService.saveSettingsLocal(updated);
    return { ok: true, settings: updated };
  },

  updateSettings: async (settings) => {
    const merged = { ...DEFAULT_NOTIFICATION_SETTINGS, ...settings };
    notificationService.saveSettingsLocal(merged);

    const subscriptionId = notificationService.getSubscriptionId();
    if (!subscriptionId) return { ok: true, settings: merged, synced: false };

    const tz = getTimezoneInfo();
    const result = await requestJson(`${API_BASE}/settings`, {
      method: 'POST',
      body: JSON.stringify({
        subscriptionId,
        settings: merged,
        ...tz
      })
    });
    return { ...result, synced: true };
  },

  syncPlan: async (plan) => {
    const subscriptionId = notificationService.getSubscriptionId();
    if (!subscriptionId) return null;

    const tz = getTimezoneInfo();
    try {
      return await requestJson(`${API_BASE}/sync-plan`, {
        method: 'POST',
        body: JSON.stringify({
          subscriptionId,
          plan,
          ...tz
        })
      });
    } catch (err) {
      // Never break main plan workflows if push backend is temporarily unreachable
      if (err?.status === 404) {
        notificationService.setSubscriptionId(null);
      }
      console.info('PlanX Notifications: Plan sync skipped:', err.message);
      return null;
    }
  },

  sendTestNotification: async () => {
    const subscriptionId = notificationService.getSubscriptionId();
    if (!subscriptionId) {
      throw new Error('Please subscribe to push notifications first.');
    }
    return await requestJson(`${API_BASE}/test`, {
      method: 'POST',
      body: JSON.stringify({ subscriptionId })
    });
  },

  fetchStatus: async () => {
    const subscriptionId = notificationService.getSubscriptionId();
    if (!subscriptionId) {
      return {
        subscribed: false,
        scheduledCount: 0,
        nextReminder: null,
        upcomingReminders: []
      };
    }
    try {
      const data = await requestJson(`${API_BASE}/status?subscriptionId=${encodeURIComponent(subscriptionId)}`);
      if (!data.subscribed) {
        notificationService.setSubscriptionId(null);
      }
      return data;
    } catch {
      return {
        subscribed: false,
        scheduledCount: 0,
        nextReminder: null,
        upcomingReminders: [],
        offline: true
      };
    }
  }
};
