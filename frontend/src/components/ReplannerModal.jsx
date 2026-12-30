import React, { useState, useEffect } from 'react';
import { Bot, Zap } from 'lucide-react';

export default function ReplannerModal({ isOpen, onClose, onReplan, onApply, isProcessing, replanData }) {
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!isOpen) setMsg('');
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Zap size={20} className="text-gradient" /> Agentic Replanning
          </h3>
          <button
            className="btn btn-outline btn-sm"
            onClick={onClose}
            style={{ border: 'none', background: 'transparent', color: 'var(--text-muted)', padding: '4px 8px' }}
          >
            ✕
          </button>
        </div>

        <div className="modal-body">
          {isProcessing ? (
            <div className="ai-processing">
              <div className="spinner"></div>
              <h4>AI is recalculating your schedule...</h4>
              <p className="subtitle">Adjusting workload across available capacity.</p>
            </div>
          ) : replanData ? (
            <div>
              <div
                className="glass-card"
                style={{
                  background: 'rgba(99, 102, 241, 0.1)',
                  borderColor: 'rgba(99, 102, 241, 0.3)',
                  marginBottom: '24px'
                }}
              >
                <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                  <Bot size={24} className="text-gradient" />
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                      <h4 style={{ margin: 0 }}>AI Analysis</h4>
                      {replanData.generationSource && (
                        <span
                          className="badge"
                          style={{
                            background: replanData.generationSource === 'gemini' ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                            color: replanData.generationSource === 'gemini' ? '#6ee7b7' : '#fcd34d'
                          }}
                        >
                          {replanData.generationSource === 'gemini' ? 'PlanxAI' : 'Fallback Engine'}
                        </span>
                      )}
                    </div>
                    <p style={{ fontSize: '0.95rem' }}>{replanData.reasoning}</p>
                    {replanData.generationSource === 'fallback' && replanData.fallbackReason && (
                      <p style={{ fontSize: '0.8rem', color: '#fcd34d', marginTop: '6px' }}>
                        Fallback reason: {replanData.fallbackReason}
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {replanData.diff && (
                <div style={{ display: 'flex', gap: '16px', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', gap: '16px' }}>
                    <div style={{ flex: 1 }}>
                      <h5 style={{ marginBottom: '8px', color: 'var(--text-muted)' }}>Before Disruption</h5>
                      <div
                        className="plan-diff plan-diff-before"
                        style={{ background: 'rgba(255,0,0,0.05)', padding: '12px', borderRadius: '8px' }}
                      >
                        {replanData.diff.before.map((line, i) => (
                          <div key={i} style={{ marginBottom: '4px', fontSize: '0.85rem' }}>{line}</div>
                        ))}
                      </div>
                    </div>
                    <div style={{ flex: 1 }}>
                      <h5 style={{ marginBottom: '8px', color: 'var(--text-muted)' }}>After AI Replan</h5>
                      <div
                        className="plan-diff plan-diff-after"
                        style={{ background: 'rgba(0,255,0,0.05)', padding: '12px', borderRadius: '8px' }}
                      >
                        {replanData.diff.after.map((line, i) => (
                          <div key={i} style={{ marginBottom: '4px', fontSize: '0.85rem' }}>{line}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                  {replanData.decisionLog && (
                    <div className="glass-card" style={{ marginTop: '8px' }}>
                      <h5 style={{ marginBottom: '8px' }}>Why did PlanX change the plan?</h5>
                      <ul style={{ listStyleType: 'none', padding: 0, margin: 0 }}>
                        {replanData.decisionLog.map((log, i) => (
                          <li key={i} style={{ marginBottom: '4px', fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                            • {log}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <p style={{ marginBottom: '16px' }}>
                Describe what changed in your situation. The AI will redistribute tasks across your remaining capacity
                without destroying your deadline.
              </p>
              <div className="input-group">
                <label>What happened?</label>
                <textarea
                  className="form-control"
                  placeholder="e.g. I lost 3 hours today because of a college event..."
                  value={msg}
                  onChange={e => setMsg(e.target.value)}
                ></textarea>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' }}>
                <span
                  className="badge"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setMsg('I lost 3 hours today because of a college event.')}
                >
                  Demo: Lost 3 hours
                </span>
                <span
                  className="badge"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setMsg('I need to submit this 2 hours earlier.')}
                >
                  Demo: Deadline advanced
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          {replanData ? (
            <>
              <button className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" onClick={onApply}>Apply Updated Plan</button>
            </>
          ) : !isProcessing ? (
            <>
              <button className="btn btn-outline" onClick={onClose}>Cancel</button>
              <button className="btn btn-primary" onClick={() => onReplan(msg)} disabled={!msg.trim()}>
                <Zap size={16} /> Replan Now
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
