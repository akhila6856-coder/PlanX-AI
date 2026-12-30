import React, { useState, useEffect } from 'react';

const EMPTY_FORM = {
  title: '',
  description: '',
  duration: 60,
  difficulty: 'Medium',
  isCore: false,
  dependency: ''
};

export default function TaskFormModal({ isOpen, mode = 'add', initialTask = null, tasks = [], onClose, onSubmit }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) {
      setError('');
      return;
    }
    if (mode === 'edit' && initialTask) {
      setForm({
        title: initialTask.title || '',
        description: initialTask.description || '',
        duration: initialTask.duration ?? 60,
        difficulty: initialTask.difficulty || 'Medium',
        isCore: Boolean(initialTask.isCore),
        dependency: initialTask.dependency || ''
      });
    } else {
      setForm(EMPTY_FORM);
    }
    setError('');
  }, [isOpen, mode, initialTask]);

  if (!isOpen) return null;

  const dependencyOptions = tasks.filter(t => !initialTask || t.id !== initialTask.id);

  const handleSubmit = (e) => {
    e.preventDefault();
    const result = onSubmit({
      ...form,
      dependency: form.dependency || null
    });
    if (result && result.ok === false) {
      setError(result.error || 'Could not save task.');
      return;
    }
    onClose();
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h3>{mode === 'edit' ? 'Edit Task' : 'Add New Task'}</h3>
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

            <div className="input-group">
              <label>Task Title</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Solve practice problems"
                value={form.title}
                onChange={e => setForm(prev => ({ ...prev, title: e.target.value }))}
                required
              />
            </div>

            <div className="input-group">
              <label>Description</label>
              <textarea
                className="form-control"
                placeholder="Optional notes or goals for this session"
                value={form.description}
                onChange={e => setForm(prev => ({ ...prev, description: e.target.value }))}
                style={{ minHeight: '72px' }}
              ></textarea>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="input-group">
                <label>Duration (min)</label>
                <input
                  type="number"
                  min="5"
                  max="480"
                  className="form-control"
                  value={form.duration}
                  onChange={e =>
                    setForm(prev => ({
                      ...prev,
                      duration: e.target.value === '' ? '' : parseInt(e.target.value, 10)
                    }))
                  }
                  required
                />
              </div>

              <div className="input-group">
                <label>Difficulty</label>
                <select
                  className="form-control"
                  value={form.difficulty}
                  onChange={e => setForm(prev => ({ ...prev, difficulty: e.target.value }))}
                >
                  <option value="Easy">Easy</option>
                  <option value="Medium">Medium</option>
                  <option value="Hard">Hard</option>
                </select>
              </div>
            </div>

            <div className="input-group">
              <label>Prerequisite Task (Optional)</label>
              <select
                className="form-control"
                value={form.dependency}
                onChange={e => setForm(prev => ({ ...prev, dependency: e.target.value }))}
              >
                <option value="">None</option>
                {dependencyOptions.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                cursor: 'pointer',
                color: 'var(--text-muted)',
                fontSize: '0.9rem'
              }}
            >
              <input
                type="checkbox"
                checked={form.isCore}
                onChange={e => setForm(prev => ({ ...prev, isCore: e.target.checked }))}
              />
              Core / essential task (increases priority)
            </label>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn btn-outline" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              {mode === 'edit' ? 'Save Changes' : 'Add Task'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
