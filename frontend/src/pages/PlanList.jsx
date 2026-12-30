import React, { useState } from 'react';
import { ArrowDown, ArrowUp, CalendarClock, CheckCircle2, Clock, Pencil, Plus, Trash2 } from 'lucide-react';
import { timeUtils } from '../utils/timeUtils.js';
import TaskFormModal from '../components/TaskFormModal.jsx';
import RescheduleModal from '../components/RescheduleModal.jsx';

export default function PlanList({
  plan,
  completeTask,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onReorderTask,
  onRescheduleTask
}) {
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [taskModalMode, setTaskModalMode] = useState('add');
  const [editingTask, setEditingTask] = useState(null);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [actionError, setActionError] = useState('');

  if (!plan) return null;

  const tasksByDate = {};
  plan.tasks.forEach(t => {
    const d = t.date || 'Unscheduled';
    if (!tasksByDate[d]) tasksByDate[d] = [];
    tasksByDate[d].push(t);
  });

  const sortedDates = Object.keys(tasksByDate).sort((a, b) => {
    if (a === 'Unscheduled') return 1;
    if (b === 'Unscheduled') return -1;
    return a.localeCompare(b);
  });

  const pendingTasks = plan.tasks.filter(t => t.status !== 'completed' && t.status !== 'skipped');

  const openAddModal = () => {
    setActionError('');
    setTaskModalMode('add');
    setEditingTask(null);
    setTaskModalOpen(true);
  };

  const openEditModal = (task) => {
    setActionError('');
    setTaskModalMode('edit');
    setEditingTask(task);
    setTaskModalOpen(true);
  };

  const handleTaskFormSubmit = (payload) => {
    if (taskModalMode === 'edit' && editingTask) {
      return onUpdateTask(editingTask.id, payload);
    }
    return onAddTask(payload);
  };

  const handleReorder = (taskId, direction) => {
    const res = onReorderTask(taskId, direction);
    if (res && res.ok === false) {
      setActionError(res.error);
    } else {
      setActionError('');
    }
  };

  const handleDelete = (task) => {
    if (!window.confirm(`Delete "${task.title}"? Downstream dependencies will be re-linked.`)) return;
    const res = onDeleteTask(task.id);
    if (res && res.ok === false) {
      setActionError(res.error);
    } else {
      setActionError('');
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', gap: '12px', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0 }}>Study Schedule</h2>
        <button className="btn btn-primary btn-sm" onClick={openAddModal}>
          <Plus size={16} /> Add Task
        </button>
      </div>

      {actionError && (
        <div
          style={{
            marginBottom: '16px',
            padding: '10px 14px',
            borderRadius: '8px',
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.4)',
            color: '#fca5a5',
            fontSize: '0.9rem',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px'
          }}
        >
          <span>{actionError}</span>
          <button
            className="btn btn-outline btn-sm"
            onClick={() => setActionError('')}
            style={{ border: 'none', padding: '2px 6px', color: '#fca5a5' }}
          >
            ✕
          </button>
        </div>
      )}

      {sortedDates.map(dateStr => {
        const dayTasks = [...tasksByDate[dateStr]].sort((a, b) => {
          if (!a.startTime) return -1;
          if (!b.startTime) return 1;
          return a.startTime.localeCompare(b.startTime);
        });

        const totalDayMinutes = dayTasks.reduce((acc, t) => acc + t.duration, 0);
        const totalDayTimeStr = timeUtils.formatDuration(totalDayMinutes);

        return (
          <div key={dateStr} style={{ marginBottom: '32px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid var(--border-color)', paddingBottom: '8px' }}>
              <h3 style={{ color: 'var(--primary)', margin: 0, textTransform: 'uppercase', letterSpacing: '1px' }}>
                {dateStr !== 'Unscheduled' ? timeUtils.formatDateHeader(dateStr) : 'Unscheduled Tasks'}
              </h3>
              <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                {dayTasks.length} sessions • {totalDayTimeStr} planned
              </span>
            </div>

            <div className="task-list">
              {dayTasks.map((task, idx) => {
                const isCompleted = task.status === 'completed';
                const isSkipped = task.status === 'skipped';
                const isPending = !isCompleted && !isSkipped;
                const pendingIndex = pendingTasks.findIndex(t => t.id === task.id);

                let breakElement = null;
                if (idx > 0 && dateStr !== 'Unscheduled') {
                  const prevTask = dayTasks[idx - 1];
                  if (prevTask.endTime && task.startTime) {
                    const diff = timeUtils.diffMinutes(prevTask.endTime, task.startTime);
                    if (diff > 0) {
                      const breakLabel = diff >= 45 ? '🍱 Lunch / Long Break' : '☕ Short Break';
                      breakElement = (
                        <div style={{ padding: '8px 16px', margin: '8px 0', borderLeft: '2px solid var(--border-color)', color: 'var(--text-muted)', fontSize: '0.85rem', display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <Clock size={14} /> {timeUtils.formatTimeRange(prevTask.endTime, task.startTime)} — {breakLabel}
                        </div>
                      );
                    }
                  }
                }

                return (
                  <React.Fragment key={task.id}>
                    {breakElement}
                    <div className={`task-card glass-card ${isCompleted ? 'completed' : isSkipped ? 'skipped' : ''}`} style={{ position: 'relative', overflow: 'hidden' }}>
                      {isCompleted && <div style={{ position: 'absolute', top: 0, left: 0, width: '4px', height: '100%', background: 'var(--success)' }}></div>}

                      <div style={{ display: 'flex', gap: '16px', alignItems: 'flex-start', width: '100%' }}>
                        <div
                          className={`task-checkbox ${isCompleted ? 'checked' : ''}`}
                          onClick={() => completeTask(task.id, 'completed')}
                          title={isCompleted ? 'Mark Pending' : 'Mark Complete'}
                          style={{ marginTop: '4px' }}
                        >
                          {isCompleted && <CheckCircle2 size={16} />}
                        </div>

                        <div className="task-content" style={{ flex: 1 }}>
                          <div style={{ fontSize: '1.1rem', fontWeight: 600, color: 'var(--text-light)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Clock size={16} className="text-gradient" />
                            {task.startTime && dateStr !== 'Unscheduled'
                              ? timeUtils.formatTimeRange(task.startTime, task.endTime)
                              : 'Unscheduled'}
                          </div>

                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                            <div>
                              <h3 className="task-title" style={{ textDecoration: isSkipped ? 'line-through' : 'none', margin: '0 0 4px 0' }}>
                                📘 {task.title}
                              </h3>
                              {task.topic && <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: '4px' }}>Topic: {task.topic}</div>}
                              {task.unscheduledReason && (
                                <div style={{ fontSize: '0.8rem', color: 'var(--warning)', marginTop: '4px' }}>
                                  {task.unscheduledReason}
                                </div>
                              )}
                            </div>

                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                              {isSkipped && <span className="badge" style={{ background: 'var(--warning)', color: '#000' }}>Skipped</span>}
                              {isCompleted && <span className="badge" style={{ background: 'var(--success)', color: '#fff' }}>Completed</span>}

                              {isPending && (
                                <>
                                  <button
                                    className="btn btn-outline btn-sm"
                                    title="Move Up"
                                    disabled={pendingIndex <= 0}
                                    onClick={() => handleReorder(task.id, 'up')}
                                    style={{ padding: '4px 8px' }}
                                  >
                                    <ArrowUp size={14} />
                                  </button>
                                  <button
                                    className="btn btn-outline btn-sm"
                                    title="Move Down"
                                    disabled={pendingIndex < 0 || pendingIndex >= pendingTasks.length - 1}
                                    onClick={() => handleReorder(task.id, 'down')}
                                    style={{ padding: '4px 8px' }}
                                  >
                                    <ArrowDown size={14} />
                                  </button>
                                  <button
                                    className="btn btn-outline btn-sm"
                                    title="Reschedule"
                                    onClick={() => setRescheduleTarget(task)}
                                    style={{ padding: '4px 8px' }}
                                  >
                                    <CalendarClock size={14} />
                                  </button>
                                  <button
                                    className="btn btn-outline btn-sm"
                                    onClick={() => completeTask(task.id, 'skipped')}
                                    style={{ padding: '4px 10px' }}
                                  >
                                    Skip
                                  </button>
                                </>
                              )}

                              <button
                                className="btn btn-outline btn-sm"
                                title="Edit Task"
                                onClick={() => openEditModal(task)}
                                style={{ padding: '4px 8px' }}
                              >
                                <Pencil size={14} />
                              </button>
                              <button
                                className="btn btn-outline btn-sm"
                                title="Delete Task"
                                onClick={() => handleDelete(task)}
                                style={{ padding: '4px 8px', color: '#fca5a5', borderColor: 'rgba(239,68,68,0.35)' }}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          <div className="task-meta" style={{ marginTop: '8px', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '8px' }}>
                            <div className="meta-item">{task.duration} min</div>
                            <div className="meta-item">•</div>
                            <div className="meta-item">
                              <span style={{ color: task.priority === 'Critical' || task.priority === 'High' ? 'var(--warning)' : 'inherit' }}>
                                {task.priority} Priority
                              </span>
                            </div>
                            {task.difficulty && (
                              <>
                                <div className="meta-item">•</div>
                                <div className="meta-item">{task.difficulty}</div>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        );
      })}

      <TaskFormModal
        isOpen={taskModalOpen}
        mode={taskModalMode}
        initialTask={editingTask}
        tasks={plan.tasks}
        onClose={() => setTaskModalOpen(false)}
        onSubmit={handleTaskFormSubmit}
      />

      <RescheduleModal
        isOpen={Boolean(rescheduleTarget)}
        task={rescheduleTarget}
        tasks={plan.tasks}
        onClose={() => setRescheduleTarget(null)}
        onConfirm={onRescheduleTask}
      />
    </div>
  );
}
