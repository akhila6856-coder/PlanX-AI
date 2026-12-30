import React from 'react';

export default function Timeline({ plan }) {
  if (!plan || !plan.tasks || plan.tasks.length === 0) {
    return (
      <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>
        <h2>Flow Sequence</h2>
        <p>No tasks available to sequence.</p>
      </div>
    );
  }

  return (
    <div>
      <h2 style={{ marginBottom: '24px' }}>Task Flow Sequence</h2>
      <div className="glass-card" style={{ padding: '24px' }}>
        {plan.tasks.map((task, idx) => {
          const isCompleted = task.status === 'completed';
          const isSkipped = task.status === 'skipped';
          const dependentTask = task.dependency ? plan.tasks.find(t => t.id === task.dependency) : null;

          return (
            <div key={task.id} style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
              {idx < plan.tasks.length - 1 && (
                <div
                  style={{
                    position: 'absolute',
                    left: '15px',
                    top: '24px',
                    bottom: '-24px',
                    width: '2px',
                    background: isCompleted || isSkipped ? 'var(--border-color)' : 'var(--primary)',
                    opacity: 0.5,
                    zIndex: 0
                  }}
                />
              )}

              <div style={{ display: 'flex', padding: '12px 0', alignItems: 'flex-start', zIndex: 1 }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '50%',
                    background: isCompleted ? 'var(--success)' : isSkipped ? 'var(--warning)' : 'var(--bg-secondary)',
                    border: `2px solid ${isCompleted ? 'var(--success)' : isSkipped ? 'var(--warning)' : 'var(--primary)'}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: isCompleted || isSkipped ? '#fff' : 'var(--text-light)',
                    fontWeight: 'bold',
                    fontSize: '0.85rem',
                    marginRight: '16px',
                    flexShrink: 0
                  }}
                >
                  {idx + 1}
                </div>

                <div style={{ flex: 1 }}>
                  <h4
                    style={{
                      margin: '0 0 4px 0',
                      opacity: isCompleted || isSkipped ? 0.6 : 1,
                      textDecoration: isCompleted || isSkipped ? 'line-through' : 'none'
                    }}
                  >
                    {task.title}
                  </h4>

                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {dependentTask && (
                      <span
                        style={{
                          fontSize: '0.8rem',
                          color: 'var(--text-muted)',
                          background: 'rgba(255,255,255,0.05)',
                          padding: '2px 6px',
                          borderRadius: '4px'
                        }}
                      >
                        Requires: {dependentTask.title}
                      </span>
                    )}
                    <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                      {task.date ? task.date : 'Unscheduled'}
                    </span>
                    <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>• {task.duration}m</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
