import { llmProvider } from './llmProvider.js';
import { analysisPipeline } from './analysisPipeline.js';

export const aiService = {
  generatePlan: async (goal, deadline, prefs) => {
    return await llmProvider.generatePlan(goal, deadline, prefs);
  },

  generateSyllabusPlan: async (syllabus, examDate, prefs, subjectName) => {
    return await llmProvider.generateSyllabusPlan(syllabus, examDate, prefs, subjectName);
  },

  replan: async (currentPlan, disruptionMsg) => {
    return await llmProvider.replan(currentPlan, disruptionMsg);
  },

  getRecommendations: (plan) => {
    if (!plan || !plan.tasks) return [];
    
    const pending = plan.tasks.filter(t => t.status !== 'completed' && t.status !== 'skipped');
    if (pending.length === 0) return [{ text: "All tasks completed! Excellent execution.", type: "success" }];
    
    const recs = [];
    
    // Accuracy-based recommendation
    if (plan.metrics && plan.metrics.accuracy !== null && plan.metrics.accuracy < 70) {
       recs.push({ text: `Your recent assessment accuracy is ${plan.metrics.accuracy}%. Consider spending extra time on practice sessions.`, type: "warning" });
    }

    // Consistency check
    if (plan.metrics && plan.metrics.consistency !== null && plan.metrics.consistency < 50) {
       recs.push({ text: `Your consistency has dropped. Try to stick to the planned study days to avoid cramming.`, type: "warning" });
    }
    
    const criticalPending = pending.filter(t => t.priority === 'Critical');
    if (criticalPending.length > 0) {
      const topCritical = criticalPending[0];
      let blockers = plan.tasks.filter(t => t.dependency === topCritical.id);
      if (blockers.length > 0) {
        recs.push({ text: `Start "${topCritical.title}" next because it blocks ${blockers.length} downstream task(s).`, type: "warning" });
      } else {
        recs.push({ text: `Focus on "${topCritical.title}" as it is critical path.`, type: "info" });
      }
    }
    
    const risk = analysisPipeline.calculateRisk(plan);
    if (risk.level === 'HIGH') {
      recs.push({ text: `Your exam is approaching and your remaining workload is high. Consider skipping lower-priority topics.`, type: "warning" });
    } else if (risk.level === 'MEDIUM') {
      recs.push({ text: `You are falling behind slightly. Try to finish upcoming tasks faster.`, type: "info" });
    }
    
    return recs;
  },

  getScheduleRisk: (plan) => {
    return analysisPipeline.calculateRisk(plan);
  },

  getMetrics: (plan) => {
    return analysisPipeline.calculateMetrics(plan);
  }
};
