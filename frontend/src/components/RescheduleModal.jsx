import React, { useState, useEffect } from 'react';
import { Clock } from 'lucide-react';
import { timeUtils } from '../utils/timeUtils.js';

export default function RescheduleModal({ isOpen, task, tasks = [], onClose, onConfirm }) {
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !task) {
      setError('');
      return;
    }
    const today = new Date();
    const fallbackDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    setDate(task.date && task.date !== 'Unscheduled' ? task.date : fallbackDate);
    setStartTime(task.startTime && task.startTime !== '00:00' ? task.startTime : '09:00');
    setError('');
  }, [isOpen, task]);

  if (!isOpen || !task) return null;

  const blocker = task.dependency ? tasks.find(t => t.id === task.dependency) : null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const result = onConfirm(task.id, date, startTime);
    if (result && result.ok === false) {
      setError(result.error || 'Unable to move task to that time slot.');
      return;
    }
    onClose();
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Clock size={18} className="text-gradient" /> Reschedule Task
          </h3>
          <button
            className="btn btn-outline btn-sm"
            onClick={onClose}
            style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', padding: '4px 8px' }}
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="modal-body">
            <p style={{ marginBottom: '12px', fontWeight: 500 }}>{task.title}</p>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '16px' }}>
              Duration: {timeUtils.formatDuration(task.duration)}
              {blocker && ` • Requires "${blocker.title}" to finish first`}
            </p>

            {error && (
              <div
                style={{
                  marginBottom: '16px',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1px solid rgba(239, 68, 68, 0.4)',
                  color: '#fca5a5',
                  fontSize: '0.9rem'
                }}
              >
                {error}
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="input-group">
                <label>Date</label>
                <input
                  type="date"
                  className="form-control"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  required
                />
              </div>
              <div className="input-group">
                <label>Start Time</label>
                <input
                  type="time"
                  className="form-control"
                  value={startTime}
                  onChange={e => setStartTime(e.target.value)}
                  required
                />
              </div>
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Move Task
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
