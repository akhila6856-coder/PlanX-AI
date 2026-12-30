import React, { useState, useEffect, useCallback } from 'react';
import { Bell, BellOff, CheckCircle2, AlertTriangle, Send, Clock } from 'lucide-react';
import { notificationService, DEFAULT_NOTIFICATION_SETTINGS } from '../services/notificationService.js';

export default function NotificationSettings({ plan }) {
  const [settings, setSettings] = useState(() => notificationService.loadSettings());
  const [customLead, setCustomLead] = useState('');
  const [permission, setPermission] = useState(() => notificationService.getPermission());
  const [status, setStatus] = useState({ subscribed: false, scheduledCount: 0, upcomingReminders: [] });
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null); // { type: 'success' | 'error' | 'info', text }

  const supported = notificationService.isSupported();

  const refreshStatus = useCallback(async () => {
    setPermission(notificationService.getPermission());
    const data = await notificationService.fetchStatus();
    setStatus(data);
    if (data.subscribed && data.settings) {
      setSettings(data.settings);
      notificationService.saveSettingsLocal(data.settings);
    }
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (![5, 10, 15].includes(settings.studyLeadMinutes)) {
      setCustomLead(String(settings.studyLeadMinutes));
    }
  }, [settings.studyLeadMinutes]);

  const handleSaveSettings = async (nextSettings) => {
    setSettings(nextSettings);
    setFeedback(null);
    try {
      const res = await notificationService.updateSettings(nextSettings);
      if (res.synced) {
        await refreshStatus();
        setFeedback({ type: 'success', text: 'Notification settings saved and reminders updated.' });
      } else {
        setFeedback({ type: 'info', text: 'Settings saved locally. Subscribe to activate background push delivery.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  };

  const handleToggle = (key) => {
    handleSaveSettings({ ...settings, [key]: !settings[key] });
  };

  const handleLeadSelect = (mins) => {
    setCustomLead('');
    handleSaveSettings({ ...settings, studyLeadMinutes: mins });
  };

  const handleApplyCustomLead = () => {
    const val = parseInt(customLead, 10);
    if (!Number.isFinite(val) || val < 1 || val > 180) {
      setFeedback({ type: 'error', text: 'Custom reminder time must be between 1 and 180 minutes.' });
      return;
    }
    handleSaveSettings({ ...settings, studyLeadMinutes: val });
  };

  const handleRequestPermission = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const result = await notificationService.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        setFeedback({ type: 'success', text: 'Browser notification permission granted.' });
      } else if (result === 'denied') {
        setFeedback({ type: 'error', text: 'Permission denied. You can re-enable notifications in your browser site settings.' });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleSubscribe = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await notificationService.subscribe({
        settings: { ...DEFAULT_NOTIFICATION_SETTINGS, ...settings, enabled: true },
        plan
      });
      await refreshStatus();
      setFeedback({ type: 'success', text: 'Subscribed to background push notifications! Reminders synced.' });
    } catch (err) {
      setPermission(notificationService.getPermission());
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleUnsubscribe = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await notificationService.unsubscribe();
      setSettings(res.settings);
      await refreshStatus();
      setFeedback({ type: 'info', text: 'Unsubscribed from push notifications and cancelled pending reminders.' });
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const handleTestNotification = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await notificationService.sendTestNotification();
      setFeedback({ type: 'success', text: 'Test push notification sent to your browser!' });
    } catch (err) {
      if (err.status === 410) await refreshStatus();
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const formatLocal = (iso) => {
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return iso;
    }
  };

  return (
    <div>
      <h2 style={{ marginBottom: '8px' }}>Smart Reminders & Push Notifications</h2>
      <p style={{ color: 'var(--text-muted)', marginBottom: '24px', fontSize: '0.95rem' }}>
        Receive study, break, deadline, and daily summary notifications even when this tab is closed (requires your backend running and device online).
      </p>

      {feedback && (
        <div
          className="glass-card"
          style={{
            marginBottom: '20px',
            padding: '12px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            borderColor:
              feedback.type === 'error'
                ? 'rgba(239, 68, 68, 0.45)'
                : feedback.type === 'success'
                  ? 'rgba(16, 185, 129, 0.45)'
                  : 'rgba(99, 102, 241, 0.45)',
            color:
              feedback.type === 'error'
                ? '#fca5a5'
                : feedback.type === 'success'
                  ? '#6ee7b7'
                  : 'var(--text-main)'
          }}
        >
          {feedback.type === 'error' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
          <span style={{ fontSize: '0.9rem' }}>{feedback.text}</span>
        </div>
      )}

      {!supported && (
        <div className="glass-card" style={{ marginBottom: '20px', borderColor: 'var(--warning)' }}>
          <strong style={{ color: 'var(--warning)' }}>Browser Not Supported</strong>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '6px' }}>
            This browser does not support Service Workers or the Push API. Try a modern version of Chrome, Edge, or Firefox over localhost/HTTPS.
          </p>
        </div>
      )}

      {permission === 'denied' && (
        <div className="glass-card" style={{ marginBottom: '20px', borderColor: 'var(--danger)' }}>
          <strong style={{ color: '#fca5a5' }}>Notifications Blocked</strong>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '6px' }}>
            Permission is currently denied in your browser. Click the lock/site-info icon in the address bar, set Notifications to <strong>Allow</strong>, then refresh this page.
          </p>
        </div>
      )}

      <div className="glass-card" style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', flexWrap: 'wrap', marginBottom: '16px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
              {status.subscribed ? <Bell size={18} className="text-gradient" /> : <BellOff size={18} />}
              Push Subscription Status
            </h3>
            <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
              Browser permission: <strong style={{ color: 'var(--text-main)' }}>{permission}</strong> •{' '}
              Subscription: <strong style={{ color: status.subscribed ? 'var(--success)' : 'var(--text-muted)' }}>
                {status.subscribed ? 'Active' : 'Not Subscribed'}
              </strong>
              {status.subscribed && ` • ${status.scheduledCount} reminder(s) queued`}
              {status.offline && ' • Backend unreachable'}
            </div>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {supported && permission === 'default' && (
              <button className="btn btn-outline btn-sm" onClick={handleRequestPermission} disabled={busy}>
                Allow Permission
              </button>
            )}
            {supported && !status.subscribed ? (
              <button className="btn btn-primary btn-sm" onClick={handleSubscribe} disabled={busy || permission === 'denied'}>
                <Bell size={14} /> Subscribe to Push
              </button>
            ) : supported ? (
              <>
                <button className="btn btn-outline btn-sm" onClick={handleTestNotification} disabled={busy}>
                  <Send size={14} /> Send Test
                </button>
                <button
                  className="btn btn-outline btn-sm"
                  onClick={handleUnsubscribe}
                  disabled={busy}
                  style={{ color: '#fca5a5', borderColor: 'rgba(239,68,68,0.35)' }}
                >
                  Unsubscribe
                </button>
              </>
            ) : null}
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontSize: '0.95rem' }}>
          <input
            type="checkbox"
            checked={Boolean(settings.enabled)}
            onChange={() => handleToggle('enabled')}
          />
          Enable reminders for this subscription
        </label>
      </div>

      <div className="glass-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ marginBottom: '16px' }}>Reminder Types & Timing</h3>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
            <input type="checkbox" checked={Boolean(settings.studyReminders)} onChange={() => handleToggle('studyReminders')} />
            <span>Study session reminders (before task start)</span>
          </label>

          {settings.studyReminders && (
            <div style={{ marginLeft: '24px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {[5, 10, 15].map(mins => (
                <button
                  key={mins}
                  className={`btn btn-sm ${settings.studyLeadMinutes === mins ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => handleLeadSelect(mins)}
                >
                  {mins} min before
                </button>
              ))}
              <input
                type="number"
                min="1"
                max="180"
                placeholder="Custom"
                className="form-control"
                value={customLead}
                onChange={e => setCustomLead(e.target.value)}
                style={{ width: '95px', padding: '6px 10px', fontSize: '0.85rem' }}
              />
              <button className="btn btn-outline btn-sm" onClick={handleApplyCustomLead}>
                Set Custom
              </button>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                Current: {settings.studyLeadMinutes} min before
              </span>
            </div>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
            <input type="checkbox" checked={Boolean(settings.breakReminders)} onChange={() => handleToggle('breakReminders')} />
            <span>Break reminders (when each study session ends, using your break duration)</span>
          </label>

          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
            <input type="checkbox" checked={Boolean(settings.deadlineReminders)} onChange={() => handleToggle('deadlineReminders')} />
            <span>Deadline reminders (skipped automatically when all tasks are done)</span>
          </label>

          {settings.deadlineReminders && (
            <div style={{ marginLeft: '24px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Notify before deadline:</span>
              <select
                className="form-control"
                style={{ width: '170px', padding: '6px 10px', fontSize: '0.85rem' }}
                value={settings.deadlineLeadMinutes}
                onChange={e => handleSaveSettings({ ...settings, deadlineLeadMinutes: parseInt(e.target.value, 10) })}
              >
                <option value={30}>30 minutes before</option>
                <option value={60}>1 hour before</option>
                <option value={120}>2 hours before</option>
                <option value={360}>6 hours before</option>
                <option value={1440}>24 hours before</option>
              </select>
            </div>
          )}

          <label style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer' }}>
            <input type="checkbox" checked={Boolean(settings.dailySummary)} onChange={() => handleToggle('dailySummary')} />
            <span>Daily progress summary (completed, pending & next day's tasks)</span>
          </label>

          {settings.dailySummary && (
            <div style={{ marginLeft: '24px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Summary time (local):</span>
              <input
                type="time"
                className="form-control"
                style={{ width: '140px', padding: '6px 10px', fontSize: '0.85rem' }}
                value={settings.dailySummaryTime}
                onChange={e => handleSaveSettings({ ...settings, dailySummaryTime: e.target.value })}
              />
            </div>
          )}
        </div>
      </div>

      {status.subscribed && (
        <div className="glass-card">
          <h3 style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Clock size={18} className="text-gradient" /> Upcoming Reminders ({status.scheduledCount})
          </h3>
          {status.upcomingReminders && status.upcomingReminders.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {status.upcomingReminders.map(r => (
                <div
                  key={r.id}
                  style={{
                    padding: '10px 14px',
                    borderRadius: '8px',
                    background: 'rgba(255,255,255,0.03)',
                    border: '1px solid var(--border-color)',
                    fontSize: '0.88rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                    <strong>{r.title}</strong>
                    <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{formatLocal(r.scheduledForIso)}</span>
                  </div>
                  <div style={{ color: 'var(--text-muted)' }}>{r.body}</div>
                </div>
              ))}
            </div>
          ) : (
            <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem' }}>
              No upcoming reminders queued yet. Make sure you have pending scheduled tasks or reminders enabled.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
