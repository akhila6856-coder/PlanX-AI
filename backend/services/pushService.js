import * as webpush from 'web-push';

export const createPushService = ({
  store,
  publicKey = process.env.VAPID_PUBLIC_KEY,
  privateKey = process.env.VAPID_PRIVATE_KEY,
  subject = process.env.VAPID_SUBJECT || 'mailto:admin@planx.local',
  sender = null
} = {}) => {
  let keys = null;

  const ensureKeys = () => {
    if (keys) return keys;

    if (publicKey && privateKey) {
      keys = { publicKey, privateKey };
    } else if (store?.getVapidKeys()) {
      keys = store.getVapidKeys();
    } else {
      const generated = webpush.generateVAPIDKeys();
      keys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
      if (store?.setVapidKeys) {
        store.setVapidKeys(keys);
      }
    }

    if (!sender) {
      webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
    }

    return keys;
  };

  return {
    getPublicKey: () => ensureKeys().publicKey,

    send: async (subscription, payload) => {
      if (!subscription || !subscription.endpoint) {
        const err = new Error('Invalid push subscription.');
        err.statusCode = 400;
        throw err;
      }

      ensureKeys();
      const body = typeof payload === 'string' ? payload : JSON.stringify(payload);

      if (sender) {
        return sender(subscription, body);
      }

      return webpush.sendNotification(subscription, body, {
        TTL: 3600
      });
    }
  };
};
