import React, { useState, useEffect } from 'react';
import { Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Bot,
  Clock,
  FileText,
  LayoutDashboard,
  ListTodo,
  Zap
} from 'lucide-react';
import { aiService } from './services/aiService.js';
import { storageService } from './services/storageService.js';
import { analysisPipeline } from './services/analysisPipeline.js';
import { taskService } from './services/taskService.js';
import { notificationService } from './services/notificationService.js';
import { timeUtils } from './utils/timeUtils.js';
import Landing from './pages/Landing.jsx';
import Dashboard from './pages/Dashboard.jsx';
import PlanList from './pages/PlanList.jsx';
import Timeline from './pages/Timeline.jsx';
import History from './pages/History.jsx';
import NotificationSettings from './pages/NotificationSettings.jsx';
import ReplannerModal from './components/ReplannerModal.jsx';

export default function App() {
  const [plan, setPlan] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isReplanning, setIsReplanning] = useState(false);
  const [replanModalOpen, setReplanModalOpen] = useState(false);
  const [replanDataResult, setReplanDataResult] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const savedPlan = storageService.getPlan();
    if (savedPlan) {
      setPlan({ ...savedPlan, metrics: aiService.getMetrics(savedPlan) });
    }
  }, []);

  const persistAndSetPlan = (updatedPlan, activityAction = null) => {
    const saved = storageService.savePlan(updatedPlan);
    if (activityAction) {
      storageService.logActivity(saved.id, activityAction);
    }
    setPlan({ ...saved, metrics: aiService.getMetrics(saved) });
    notificationService.syncPlan(saved);
    return saved;
  };

  const handleGeneratePlan = async (goal, deadline, prefs) => {
    if (!goal.trim()) return alert('Please enter a goal.');
    if (!deadline) return alert('Please set a deadline.');
    const parsedDeadline = analysisPipeline.parseDeadline(deadline);
    if (!parsedDeadline || parsedDeadline <= new Date()) {
      return alert('Please choose a future deadline.');
    }
    const prefCheck = analysisPipeline.validatePreferences(prefs);
    if (!prefCheck.valid) {
      return alert(`Please fix your schedule preferences:\n- ${prefCheck.errors.join('\n- ')}`);
    }

    setIsGenerating(true);
    try {
      const newPlanData = await aiService.generatePlan(goal, deadline, prefCheck.normalized);
      if (!newPlanData || !newPlanData.tasks || newPlanData.tasks.length === 0) {
        alert('Failed to generate a valid plan for this goal. Please try again.');
        return;
      }
      persistAndSetPlan(newPlanData, 'generate_goal_plan');
      navigate('/dashboard');
    } catch (error) {
      console.error('Failed to generate goal plan:', error);
      alert('Something went wrong while generating your plan. Please try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateSyllabusPlan = async (syllabus, examDate, prefs, subjectName) => {
    console.info('PlanX Study Plan submission:', {
      courseName: subjectName,
      examDate,
      syllabusLength: syllabus?.length
    });

    if (!examDate || !String(examDate).trim()) {
      alert('Please enter exam date.');
      return;
    }
    const parsedExamDate = analysisPipeline.parseDeadline(examDate);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    if (!parsedExamDate) {
      alert('Please enter a valid exam date.');
      return;
    }
    if (parsedExamDate < todayStart) {
      alert('Exam date cannot be in the past. Please choose a future date.');
      return;
    }
    if (parsedExamDate.getTime() === todayStart.getTime()) {
      alert('Please choose a future exam date so study sessions can be scheduled before the exam.');
      return;
    }
    if (!syllabus.trim()) return alert('Please paste a syllabus');

    const prefCheck = analysisPipeline.validatePreferences(prefs);
    if (!prefCheck.valid) {
      return alert(`Please fix your schedule preferences:\n- ${prefCheck.errors.join('\n- ')}`);
    }

    setIsGenerating(true);
    try {
      const newPlanData = await aiService.generateSyllabusPlan(syllabus, examDate, prefCheck.normalized, subjectName);
      if (!newPlanData || !newPlanData.tasks || newPlanData.tasks.length === 0) {
        alert('Failed to generate a valid study plan. Please try again.');
        return;
      }
      persistAndSetPlan(newPlanData, 'generate_syllabus_plan');
      navigate('/dashboard');
    } catch (error) {
      console.error('Failed to generate syllabus plan:', error);
      alert('Something went wrong while generating your study plan. Please try again.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCompleteTask = (taskId, status = 'completed') => {
    if (!plan) return;
    let resolvedStatus = status;
    const updatedPlan = {
      ...plan,
      tasks: plan.tasks.map(t => {
        if (t.id === taskId) {
          const newStatus = t.status === status ? 'pending' : status;
          resolvedStatus = newStatus;
          return {
            ...t,
            status: newStatus,
            completedAt: newStatus === 'completed' ? new Date().toISOString() : null
          };
        }
        return t;
      })
    };
    persistAndSetPlan(updatedPlan, `task_${resolvedStatus}`);
  };

  const applyTaskResult = (result, activityAction) => {
    if (result.ok) {
      persistAndSetPlan(result.plan, activityAction);
    }
    return result;
  };

  const handleAddTask = (input) => applyTaskResult(taskService.addTask(plan, input), 'task_added');
  const handleUpdateTask = (taskId, updates) => applyTaskResult(taskService.updateTask(plan, taskId, updates), 'task_updated');
  const handleDeleteTask = (taskId) => applyTaskResult(taskService.deleteTask(plan, taskId), 'task_deleted');
  const handleReorderTask = (taskId, direction) => applyTaskResult(taskService.reorderTask(plan, taskId, direction), 'task_reordered');
  const handleRescheduleTask = (taskId, date, startTime) => applyTaskResult(taskService.rescheduleTask(plan, taskId, date, startTime), 'task_rescheduled');

  const handleAssessment = (topic, correct, total) => {
    if (!plan) return;
    const updatedPlan = storageService.saveAssessment(plan.id, topic, correct, total);
    if (updatedPlan) {
      storageService.logActivity(updatedPlan.id, 'recorded_assessment');
      setPlan({ ...updatedPlan, metrics: aiService.getMetrics(updatedPlan) });
    }
  };

  const handleReplanSubmit = async (msg) => {
    setIsReplanning(true);
    try {
      const replanned = await aiService.replan(plan, msg);
      if (!replanned) {
        alert('Failed to replan your schedule. Please try again.');
        return;
      }
      // Keep proposed replan as preview only; do NOT save until user clicks "Apply Updated Plan"
      setReplanDataResult(replanned);
    } catch (error) {
      console.error('Failed to replan schedule:', error);
      alert('Something went wrong while replanning. Please try again.');
    } finally {
      setIsReplanning(false);
    }
  };

  const handleApplyReplan = () => {
    if (!replanDataResult) return;
    persistAndSetPlan(replanDataResult, 'replanned');
    setReplanModalOpen(false);
    setReplanDataResult(null);
  };

  const closeReplanModal = () => {
    setReplanModalOpen(false);
    setReplanDataResult(null);
  };

  const startNewPlan = () => {
    const ws = storageService.getWorkspace();
    ws.activePlanId = null;
    storageService.saveWorkspace(ws);
    setPlan(null);
    navigate('/');
  };

  const loadHistoricalPlan = (planId) => {
    const loadedPlan = storageService.setActivePlan(planId);
    if (loadedPlan) {
      setPlan({ ...loadedPlan, metrics: aiService.getMetrics(loadedPlan) });
      notificationService.syncPlan(loadedPlan);
      navigate('/dashboard');
    }
  };

  const handlePlanDeleted = (deletedId) => {
    if (plan && plan.id === deletedId) {
      const ws = storageService.getWorkspace();
      if (ws.activePlanId) {
        loadHistoricalPlan(ws.activePlanId);
      } else {
        setPlan(null);
        navigate('/');
      }
    }
  };

  const hardReset = () => {
    if (window.confirm('WARNING: This will clear ALL data and plans.')) {
      storageService.clearAll();
      setPlan(null);
      navigate('/');
    }
  };

  if (!plan && location.pathname !== '/') {
    return (
      <div className="app-container" style={{ alignItems: 'center', justifyContent: 'center' }}>
        <div className="glass-card" style={{ textAlign: 'center' }}>
          <h3>No active plan found.</h3>
          <button className="btn btn-primary" onClick={() => navigate('/')} style={{ marginTop: '16px' }}>
            Go to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-container">
      {plan && (
        <aside className="sidebar">
          <div className="sidebar-logo">
            <Bot size={28} className="text-gradient" /> PlanX AI
          </div>

          <nav style={{ flex: 1 }}>
            <Link to="/dashboard" className={`nav-item ${location.pathname === '/dashboard' ? 'active' : ''}`}>
              <LayoutDashboard size={18} /> Dashboard
            </Link>
            <Link to="/plan" className={`nav-item ${location.pathname === '/plan' ? 'active' : ''}`}>
              <ListTodo size={18} /> Plan Tasks
            </Link>
            <Link to="/timeline" className={`nav-item ${location.pathname === '/timeline' ? 'active' : ''}`}>
              <Clock size={18} /> Flow Sequence
            </Link>
            <Link to="/history" className={`nav-item ${location.pathname === '/history' ? 'active' : ''}`}>
              <FileText size={18} /> Past History
            </Link>
            <Link to="/notifications" className={`nav-item ${location.pathname === '/notifications' ? 'active' : ''}`}>
              <Bell size={18} /> Reminders
            </Link>
          </nav>

          <div style={{ marginTop: 'auto', borderTop: '1px solid var(--border-color)', paddingTop: '24px' }}>
            <button className="btn btn-outline btn-sm" style={{ width: '100%', marginBottom: '12px' }} onClick={startNewPlan}>
              Create New Plan
            </button>
            <button className="btn btn-outline btn-sm" style={{ width: '100%', marginBottom: '12px', border: 'none', color: 'var(--text-muted)' }} onClick={hardReset}>
              Reset All Data
            </button>
          </div>
        </aside>
      )}

      <main className="main-content">
        {plan && location.pathname !== '/' && location.pathname !== '/history' && location.pathname !== '/notifications' && (
          <div className="topbar">
            <div>
              <h1 style={{ fontSize: '1.5rem', marginBottom: '4px' }}>
                {location.pathname === '/dashboard' ? 'Dashboard Overview' :
                  location.pathname === '/plan' ? 'Execution Plan' :
                    'Flow Sequence'}
              </h1>
              <p className="subtitle" style={{ fontSize: '0.9rem' }}>
                Deadline: {plan.examDate ? timeUtils.formatDateLocal(plan.examDate) : new Date(plan.deadline).toLocaleString()}
              </p>
            </div>
          </div>
        )}

        <Routes>
          <Route
            path="/"
            element={
              <Landing
                onGeneratePlan={handleGeneratePlan}
                onGenerateSyllabusPlan={handleGenerateSyllabusPlan}
                onContinue={() => navigate('/dashboard')}
                onCreateNew={startNewPlan}
                hasActivePlan={!!plan}
                isProcessing={isGenerating}
              />
            }
          />
          <Route
            path="/dashboard"
            element={
              <Dashboard
                plan={plan}
                completeTask={handleCompleteTask}
                onAssessment={handleAssessment}
              />
            }
          />
          <Route
            path="/plan"
            element={
              <PlanList
                plan={plan}
                completeTask={handleCompleteTask}
                onAddTask={handleAddTask}
                onUpdateTask={handleUpdateTask}
                onDeleteTask={handleDeleteTask}
                onReorderTask={handleReorderTask}
                onRescheduleTask={handleRescheduleTask}
              />
            }
          />
          <Route path="/timeline" element={<Timeline plan={plan} />} />
          <Route
            path="/history"
            element={
              <History
                currentPlanId={plan?.id}
                onLoadPlan={loadHistoricalPlan}
                onDeletePlan={handlePlanDeleted}
              />
            }
          />
          <Route
            path="/notifications"
            element={<NotificationSettings plan={plan} />}
          />
        </Routes>

        {plan && location.pathname !== '/' && location.pathname !== '/history' && location.pathname !== '/notifications' && (
          <div className="fab-replan" onClick={() => setReplanModalOpen(true)}>
            <Zap size={20} /> Replan with AI
          </div>
        )}
      </main>

      <ReplannerModal
        isOpen={replanModalOpen}
        onClose={closeReplanModal}
        onReplan={handleReplanSubmit}
        onApply={handleApplyReplan}
        isProcessing={isReplanning}
        replanData={replanDataResult}
      />
    </div>
  );
}
