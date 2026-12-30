import React, { useState } from 'react';
import { Bot, FileText, PlaySquare, Plus, Target } from 'lucide-react';

export default function Landing({
  onGeneratePlan,
  onGenerateSyllabusPlan,
  onContinue,
  onCreateNew,
  hasActivePlan,
  isProcessing
}) {
  const [mode, setMode] = useState('goal'); // 'goal' | 'syllabus'
  const [goal, setGoal] = useState('');
  const [syllabus, setSyllabus] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [deadline, setDeadline] = useState('');
  const [examDate, setExamDate] = useState('');
  const [showPrefs, setShowPrefs] = useState(false);
  const [prefs, setPrefs] = useState({
    workStart: '09:00',
    workEnd: '18:00',
    lunchStart: '13:00',
    lunchEnd: '14:00',
    preferredSessionMinutes: 60,
    shortBreakMinutes: 15,
    bufferPercentage: 15,
    maxDailyWorkMinutes: 360,
    excludeSundays: false,
    productivityPreference: 'Morning'
  });

  const handleNumericPref = (key, rawValue) => {
    setPrefs(prev => ({
      ...prev,
      [key]: rawValue === '' ? '' : parseInt(rawValue, 10)
    }));
  };

  const handleDemo = () => {
    setGoal('Build and submit a working AI hackathon prototype.');
    const future = new Date(Date.now() + 4 * 60 * 60 * 1000);
    future.setMinutes(future.getMinutes() - future.getTimezoneOffset());
    setDeadline(future.toISOString().slice(0, 16));
    setMode('goal');
  };

  if (isProcessing) {
    return (
      <div className="landing-container">
        <div className="ai-processing glass-card">
          <div className="spinner"></div>
          <h2>AI is analyzing your input...</h2>
          <p className="subtitle" style={{ marginTop: '16px' }}>
            Decomposing tasks, calculating dependencies, and mapping timeline based on your capacity.
          </p>
        </div>
      </div>
    );
  }

  if (hasActivePlan) {
    return (
      <div className="landing-container">
        <h1 className="hero-title">Welcome back 👋</h1>
        <p className="hero-subtitle">You have an active plan in progress.</p>

        <div className="setup-card glass-card" style={{ display: 'flex', flexDirection: 'column', gap: '16px', alignItems: 'center' }}>
          <button className="btn btn-primary" onClick={onContinue} style={{ width: '100%', padding: '16px', fontSize: '1.1rem' }}>
            Continue Current Plan
          </button>

          <div style={{ width: '100%', borderBottom: '1px solid var(--border-color)', margin: '16px 0' }}></div>

          <button className="btn btn-outline" onClick={onCreateNew} style={{ width: '100%' }}>
            <Plus size={18} /> Create New Plan
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="landing-container">
      <h1 className="hero-title"><span className="text-gradient">PlanX</span> AI</h1>
      <p className="hero-subtitle">Intelligent, dynamic action plans that adapt to your schedule.</p>

      <div className="setup-card glass-card">
        <div style={{ display: 'flex', gap: '8px', marginBottom: '24px' }}>
          <button className={`btn ${mode === 'goal' ? 'btn-primary' : 'btn-outline'}`} style={{ flex: 1 }} onClick={() => setMode('goal')}>
            <Target size={16} /> Goal Plan
          </button>
          <button className={`btn ${mode === 'syllabus' ? 'btn-primary' : 'btn-outline'}`} style={{ flex: 1 }} onClick={() => setMode('syllabus')}>
            <FileText size={16} /> Study Plan
          </button>
        </div>

        {mode === 'goal' ? (
          <div className="input-group">
            <label>What is your broad goal?</label>
            <textarea
              className="form-control"
              placeholder="e.g. Build and deploy a portfolio website in 5 days. I prefer studying in the morning."
              value={goal}
              onChange={e => setGoal(e.target.value)}
            ></textarea>
          </div>
        ) : (
          <>
            <div className="input-group">
              <label>Subject / Course Name</label>
              <input
                type="text"
                className="form-control"
                placeholder="e.g. Machine Learning"
                value={subjectName}
                onChange={e => setSubjectName(e.target.value)}
              />
            </div>
            <div className="input-group">
              <label>Paste Syllabus</label>
              <textarea
                className="form-control"
                placeholder="Paste your syllabus text here... (Units, Modules, Topics)"
                value={syllabus}
                style={{ height: '120px' }}
                onChange={e => setSyllabus(e.target.value)}
              ></textarea>
            </div>
          </>
        )}

        <div style={{ display: 'flex', gap: '16px', marginTop: '16px' }}>
          {mode === 'goal' ? (
            <div className="input-group" style={{ flex: 1 }}>
              <label>Deadline</label>
              <input
                type="datetime-local"
                className="form-control"
                value={deadline}
                onChange={e => setDeadline(e.target.value)}
              />
            </div>
          ) : (
            <div className="input-group" style={{ flex: 1 }}>
              <label>Exam Date</label>
              <input
                type="date"
                className="form-control"
                value={examDate}
                onChange={e => setExamDate(e.target.value)}
              />
            </div>
          )}
        </div>

        <div style={{ marginTop: '16px' }}>
          <button className="btn btn-outline btn-sm" onClick={() => setShowPrefs(!showPrefs)}>
            {showPrefs ? 'Hide Preferences' : 'Customize Schedule'}
          </button>
        </div>

        {showPrefs && (
          <div className="glass-card" style={{ marginTop: '16px', padding: '16px', fontSize: '0.9rem', background: 'rgba(0,0,0,0.2)' }}>
            <h4 style={{ marginBottom: '12px' }}>Planning Preferences</h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div className="input-group">
                <label>Work Start</label>
                <input type="time" className="form-control" value={prefs.workStart} onChange={e => setPrefs({ ...prefs, workStart: e.target.value })} />
              </div>
              <div className="input-group">
                <label>Work End</label>
                <input type="time" className="form-control" value={prefs.workEnd} onChange={e => setPrefs({ ...prefs, workEnd: e.target.value })} />
              </div>
              <div className="input-group">
                <label>Lunch Start</label>
                <input type="time" className="form-control" value={prefs.lunchStart} onChange={e => setPrefs({ ...prefs, lunchStart: e.target.value })} />
              </div>
              <div className="input-group">
                <label>Lunch End</label>
                <input type="time" className="form-control" value={prefs.lunchEnd} onChange={e => setPrefs({ ...prefs, lunchEnd: e.target.value })} />
              </div>
              <div className="input-group">
                <label>Session Length (min)</label>
                <input type="number" min="15" className="form-control" value={prefs.preferredSessionMinutes} onChange={e => handleNumericPref('preferredSessionMinutes', e.target.value)} />
              </div>
              <div className="input-group">
                <label>Short Break (min)</label>
                <input type="number" min="0" className="form-control" value={prefs.shortBreakMinutes} onChange={e => handleNumericPref('shortBreakMinutes', e.target.value)} />
              </div>
              <div className="input-group">
                <label>Buffer (%)</label>
                <input type="number" min="0" max="79" className="form-control" value={prefs.bufferPercentage} onChange={e => handleNumericPref('bufferPercentage', e.target.value)} />
              </div>
              <div className="input-group">
                <label>Max Daily Work (min)</label>
                <input type="number" min="15" className="form-control" value={prefs.maxDailyWorkMinutes} onChange={e => handleNumericPref('maxDailyWorkMinutes', e.target.value)} />
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px', cursor: 'pointer', color: 'var(--text-muted)' }}>
              <input
                type="checkbox"
                checked={Boolean(prefs.excludeSundays)}
                onChange={e => setPrefs({ ...prefs, excludeSundays: e.target.checked })}
              />
              Exclude Sundays from scheduling
            </label>
          </div>
        )}

        <div style={{ display: 'flex', gap: '16px', marginTop: '24px' }}>
          <button
            className="btn btn-primary"
            onClick={() => {
              if (mode === 'goal') onGeneratePlan(goal, deadline, prefs);
              else onGenerateSyllabusPlan(syllabus, examDate, prefs, subjectName);
            }}
            style={{ flex: 1 }}
          >
            <Bot size={18} /> Generate Plan
          </button>
          {mode === 'goal' && (
            <button className="btn btn-outline" onClick={handleDemo}>
              <PlaySquare size={18} /> Load Demo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
