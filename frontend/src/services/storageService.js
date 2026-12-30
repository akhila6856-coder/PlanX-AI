const WORKSPACE_KEY = 'planx_workspace';

export const storageService = {
  getWorkspace: () => {
    try {
      const data = localStorage.getItem(WORKSPACE_KEY);
      if (data) return JSON.parse(data);
    } catch (e) {
      console.error('Failed to load workspace', e);
    }
    // Default workspace
    return {
      activePlanId: null,
      plans: [],
      preferences: {},
      activity: [],
      settings: {}
    };
  },
  
  saveWorkspace: (ws) => {
    try {
      localStorage.setItem(WORKSPACE_KEY, JSON.stringify(ws));
    } catch (e) {
      console.error('Failed to save workspace', e);
    }
  },

  listPlans: () => {
    return storageService.getWorkspace().plans;
  },

  getPlan: (id = null) => {
    const ws = storageService.getWorkspace();
    if (!ws.plans || ws.plans.length === 0) return null;
    const planId = id || ws.activePlanId;
    return ws.plans.find(p => p.id === planId) || null;
  },

  savePlan: (plan) => {
    const ws = storageService.getWorkspace();
    
    // Clone plan and set default schema fields without mutating caller's object
    const planToSave = {
      ...plan,
      id: plan.id || `plan_${Date.now()}`,
      createdAt: plan.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      assessments: plan.assessments ? [...plan.assessments] : [],
      metrics: plan.metrics
        ? { ...plan.metrics }
        : { accuracy: null, performance: null, consistency: null, trend: 'Not enough data' }
    };
    
    const existingIndex = ws.plans.findIndex(p => p.id === planToSave.id);
    if (existingIndex >= 0) {
      ws.plans[existingIndex] = planToSave;
    } else {
      ws.plans.push(planToSave);
    }
    
    ws.activePlanId = planToSave.id;
    storageService.saveWorkspace(ws);
    return planToSave;
  },

  setActivePlan: (id) => {
    const ws = storageService.getWorkspace();
    const plan = ws.plans.find(p => p.id === id);
    if (plan) {
      ws.activePlanId = id;
      storageService.saveWorkspace(ws);
      return plan;
    }
    return null;
  },

  deletePlan: (id) => {
    const ws = storageService.getWorkspace();
    ws.plans = ws.plans.filter(p => p.id !== id);
    if (ws.activePlanId === id) {
      ws.activePlanId = ws.plans.length > 0 ? ws.plans[0].id : null;
    }
    storageService.saveWorkspace(ws);
  },

  clearAll: () => {
    localStorage.removeItem(WORKSPACE_KEY);
    // Legacy cleanup
    localStorage.removeItem('planx_current_plan');
  },

  validateAssessment: (topic, correct, total) => {
    const cleanTopic = typeof topic === 'string' ? topic.trim() : '';
    const numCorrect = Number(correct);
    const numTotal = Number(total);

    if (!cleanTopic) return { valid: false, error: 'Please enter a topic name.' };
    if (correct === '' || total === '' || !Number.isFinite(numCorrect) || !Number.isFinite(numTotal)) {
      return { valid: false, error: 'Score and total must be valid numbers.' };
    }
    if (numTotal <= 0) return { valid: false, error: 'Total questions/marks must be greater than 0.' };
    if (numCorrect < 0) return { valid: false, error: 'Score cannot be negative.' };
    if (numCorrect > numTotal) return { valid: false, error: 'Score cannot exceed total.' };

    return { valid: true, topic: cleanTopic, correct: numCorrect, total: numTotal };
  },

  saveAssessment: (planId, topic, correct, total) => {
    const check = storageService.validateAssessment(topic, correct, total);
    if (!check.valid) return null;

    const ws = storageService.getWorkspace();
    const plan = ws.plans.find(p => p.id === planId);
    if (plan) {
      if (!plan.assessments) plan.assessments = [];
      plan.assessments.push({
        id: `ast_${Date.now()}`,
        topic: check.topic,
        correct: check.correct,
        total: check.total,
        score: (check.correct / check.total) * 100,
        date: new Date().toISOString()
      });
      storageService.saveWorkspace(ws);
      return plan;
    }
    return null;
  },

  logActivity: (planId, action) => {
    const ws = storageService.getWorkspace();
    ws.activity.push({
      planId,
      action,
      timestamp: new Date().toISOString()
    });
    // Truncate to keep size manageable
    if (ws.activity.length > 1000) ws.activity.shift();
    storageService.saveWorkspace(ws);
  }
};
