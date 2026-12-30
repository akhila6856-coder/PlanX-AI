import React, { useState, useEffect } from 'react';
import { storageService } from '../services/storageService.js';
import { taskService } from '../services/taskService.js';
import { timeUtils } from '../utils/timeUtils.js';

const getStatusBadgeStyle = (status) => {
  if (status === 'Completed') {
    return {
      background: 'rgba(16, 185, 129, 0.15)',
      color: '#6ee7b7',
      border: '1px solid rgba(16, 185, 129, 0.35)'
    };
  }
  if (status === 'In Progress') {
    return {
      background: 'rgba(99, 102, 241, 0.18)',
      color: '#a5b4fc',
      border: '1px solid rgba(99, 102, 241, 0.4)'
    };
  }
  return {
    background: 'rgba(148, 163, 184, 0.12)',
    color: '#cbd5e1',
    border: '1px solid rgba(148, 163, 184, 0.3)'
  };
};

export default function History({ currentPlanId, onLoadPlan, onDeletePlan }) {
  const [plans, setPlans] = useState([]);

  useEffect(() => {
    setPlans(storageService.listPlans());
  }, [currentPlanId]);

  if (plans.length === 0) {
    return (
      <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>
        <h2>Past History</h2>
        <p>You have no saved plans yet.</p>
      </div>
    );
  }

  const sortedPlans = [...plans].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  return (
    <div>
      <h2 style={{ marginBottom: '24px' }}>Past History</h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {sortedPlans.map(p => {
          const { status, completedCount, totalCount, progress } = taskService.getPlanCompletionStatus(p);
          const isViewing = p.id === currentPlanId;
          const isCompleted = status === 'Completed';

          return (
            <div
              key={p.id}
              className="glass-card"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '16px',
                flexWrap: 'wrap',
                border: isViewing ? '2px solid var(--primary)' : '1px solid rgba(255,255,255,0.05)'
              }}
            >
              <div>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0 }}>{p.goal || p.title || 'Untitled Plan'}</h3>
                  <span className="badge" style={getStatusBadgeStyle(status)}>
                    {status}
                  </span>
                  {isViewing && (
                    <span
                      className="badge"
                      style={{
                        background: 'rgba(20, 184, 166, 0.14)',
                        color: '#5eead4',
                        border: '1px solid rgba(20, 184, 166, 0.35)'
                      }}
                    >
                      Currently Viewing
                    </span>
                  )}
                  <span className="badge" style={{ background: 'rgba(255,255,255,0.05)' }}>
                    {p.type === 'syllabus' ? 'Study Plan' : 'Goal Plan'}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: '16px', fontSize: '0.85rem', color: 'var(--text-muted)', flexWrap: 'wrap' }}>
                  <span>Created: {timeUtils.formatDateLocal(p.createdAt)}</span>
                  <span>Deadline: {timeUtils.formatDateLocal(p.examDate || p.deadline)}</span>
                  <span>Progress: {progress}% ({completedCount}/{totalCount})</span>
                  <span>{totalCount} tasks</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                {!isViewing && (
                  <button
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      if (window.confirm('Delete this plan permanently?')) {
                        storageService.deletePlan(p.id);
                        setPlans(storageService.listPlans());
                        if (onDeletePlan) onDeletePlan(p.id);
                      }
                    }}
                    style={{ color: '#fca5a5', borderColor: 'rgba(239,68,68,0.35)' }}
                  >
                    Delete
                  </button>
                )}
                <button
                  className={`btn ${isViewing ? 'btn-outline' : 'btn-primary'} btn-sm`}
                  onClick={() => onLoadPlan(p.id)}
                  disabled={isViewing}
                >
                  {isViewing ? 'Viewing' : isCompleted ? 'View Plan' : 'View / Continue'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
