import { analysisPipeline } from './analysisPipeline.js';

const INTENT_RULES = [
  {
    name: 'exam_preparation',
    label: 'Exam Preparation',
    pattern: /\b(exam|exams|midterm|midterms|final|finals|test|tests|quiz|quizzes|viva|certification|syllabus|semester)\b/i,
    templates: [
      { title: 'Audit syllabus & identify high-weight topics', diff: 'Medium', core: true },
      { title: 'Master foundational concepts & definitions', diff: 'Medium', core: true },
      { title: 'Deep-dive study of core exam topics', diff: 'Hard', core: true },
      { title: 'Practice problems & past exam papers', diff: 'Hard', core: true },
      { title: 'Identify weak areas & targeted review', diff: 'Hard', core: true },
      { title: 'Take a timed mock test', diff: 'Hard', core: true },
      { title: 'Final revision & key formulas/notes recap', diff: 'Easy', core: false }
    ]
  },
  {
    name: 'interview_preparation',
    label: 'Interview Preparation',
    pattern: /\b(interview|interviews|placement|placements|coding round|technical round|hr round)\b/i,
    templates: [
      { title: 'Review core fundamentals', diff: 'Medium', core: true },
      { title: 'Practice data structures & algorithms', diff: 'Hard', core: true },
      { title: 'Solve coding problems (LeetCode/HackerRank)', diff: 'Hard', core: true },
      { title: 'Review CS concepts (OS, DBMS, Networks)', diff: 'Medium', core: false },
      { title: 'Practice behavioral interview questions', diff: 'Medium', core: false },
      { title: 'Take a mock interview', diff: 'Hard', core: true },
      { title: 'Final review and confidence building', diff: 'Easy', core: false }
    ]
  },
  {
    name: 'project_build',
    label: 'Project Build',
    pattern: /\b(project|build|deploy|app|application|website|prototype|hackathon|mvp|portfolio|software)\b/i,
    templates: [
      { title: 'Define project requirements & scope', diff: 'Medium', core: true },
      { title: 'Design architecture and database schema', diff: 'Hard', core: true },
      { title: 'Implement core functionality / MVP', diff: 'Hard', core: true },
      { title: 'Develop frontend / UI', diff: 'Medium', core: false },
      { title: 'Test and fix critical bugs', diff: 'Medium', core: true },
      { title: 'Prepare deployment & host the project', diff: 'Hard', core: true },
      { title: 'Write documentation and prepare demo', diff: 'Easy', core: false }
    ]
  },
  {
    name: 'presentation',
    label: 'Presentation',
    pattern: /\b(presentation|speech|talk|pitch|deck|slides|seminar|keynote)\b/i,
    templates: [
      { title: 'Research and collect key content', diff: 'Medium', core: true },
      { title: 'Structure the presentation flow', diff: 'Hard', core: true },
      { title: 'Create draft slides', diff: 'Medium', core: true },
      { title: 'Add diagrams, visuals, and examples', diff: 'Medium', core: false },
      { title: 'Practice delivery and timing', diff: 'Hard', core: true },
      { title: 'Final review and refine slides', diff: 'Easy', core: false }
    ]
  },
  {
    name: 'general_learning',
    label: 'Learning',
    pattern: /\b(learn|basics|tutorial|course|beginner|fundamentals|study)\b/i,
    templates: [
      { title: 'Understand basic concepts and syntax', diff: 'Medium', core: true },
      { title: 'Follow guided tutorials / documentation', diff: 'Medium', core: true },
      { title: 'Build a small beginner project', diff: 'Hard', core: true },
      { title: 'Study advanced topics', diff: 'Hard', core: false },
      { title: 'Complete practice exercises', diff: 'Medium', core: true },
      { title: 'Review and summarize learnings', diff: 'Easy', core: false }
    ]
  }
];

const GENERIC_INTENT = {
  name: 'generic_goal',
  label: 'General Goal',
  templates: [
    { title: 'Research and gather requirements', diff: 'Medium', core: true },
    { title: 'Draft initial outline or plan', diff: 'Medium', core: false },
    { title: 'Execute core work phase 1', diff: 'Hard', core: true },
    { title: 'Execute core work phase 2', diff: 'Hard', core: true },
    { title: 'Review progress and adjust', diff: 'Medium', core: false },
    { title: 'Finalize and complete objective', diff: 'Easy', core: true }
  ]
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'about',
  'want', 'need', 'have', 'will', 'days', 'hours', 'today', 'tomorrow', 'done',
  'skip', 'task', 'plan', 'longer', 'because', 'after', 'before', 'only', 'work',
  'prepare', 'preparing', 'make', 'sure'
]);

const classifyGoalIntent = (goalText) => {
  for (const rule of INTENT_RULES) {
    if (rule.pattern.test(goalText)) {
      return rule;
    }
  }
  return GENERIC_INTENT;
};

const extractKeywords = (goalLower) => {
  const words = goalLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 2 && !STOP_WORDS.has(word));
  return [...new Set(words)].slice(0, 5).join(', ') || 'general goal';
};

const applyNaturalLanguageConstraints = (goalLower, basePrefs) => {
  const prefs = { ...basePrefs };
  if (/\bafter\s+(6\s*pm|18:00)\b/i.test(goalLower)) prefs.workStart = '18:00';
  if (/\bmorning\b/i.test(goalLower)) prefs.productivityPreference = 'Morning';
  if (/\blunch\b/i.test(goalLower) && /\b(1\s*(pm)?\s*to\s*2\s*(pm)?)\b/i.test(goalLower)) {
    prefs.lunchStart = '13:00';
    prefs.lunchEnd = '14:00';
  }
  if (/\b(9\s*(am)?\s*to\s*4\s*(pm)?)\b/i.test(goalLower)) {
    prefs.workStart = '09:00';
    prefs.workEnd = '16:00';
  }
  if (/\b(no sunday|no sundays|don'?t work on sunday|exclude sunday)\b/i.test(goalLower)) {
    prefs.excludeSundays = true;
  }
  if (/\b(only work for 2 hours|2 hours today|max 2 hours)\b/i.test(goalLower)) {
    prefs.maxDailyWorkMinutes = 120;
  }
  return prefs;
};

const formatDiffLine = (t) => {
  const slot = t.date && t.date !== 'Unscheduled' && t.startTime
    ? ` @ ${t.date} ${t.startTime}-${t.endTime}`
    : t.date === 'Unscheduled'
      ? ' @ Unscheduled'
      : '';
  return `${t.title} (${t.duration}m) [${t.priority}]${slot}`;
};

export const fallbackProvider = {
  classifyGoalIntent,

  // Phase 2: Word-boundary intent understanding + deadline/capacity-aware distribution
  generatePlan: async (goal, deadline, prefs = {}, now = new Date()) => {
    await new Promise(resolve => setTimeout(resolve, 400));

    const goalLower = goal.toLowerCase();
    const constrainedPrefs = applyNaturalLanguageConstraints(goalLower, prefs);
    const resolvedPrefs = analysisPipeline.normalizePrefs(constrainedPrefs);

    const totalMinutesAvailable = analysisPipeline.calculateTotalAvailableMinutes(deadline, resolvedPrefs, now);
    const dailyCap = analysisPipeline.calculateDailyCapacity(resolvedPrefs);

    const intent = classifyGoalIntent(goal);
    const keywords = extractKeywords(goalLower);
    const taskTemplates = intent.templates;

    // Choose number of tasks proportionally to available time without overflowing tight deadlines
    let numTasks;
    if (totalMinutesAvailable <= 0) {
      numTasks = 0;
    } else if (totalMinutesAvailable < 90) {
      numTasks = Math.max(1, Math.min(2, taskTemplates.length));
    } else {
      numTasks = Math.max(3, Math.floor(totalMinutesAvailable / 50));
      numTasks = Math.min(numTasks, taskTemplates.length);
    }

    const selectedTemplates = taskTemplates.slice(0, numTasks);
    const buildRawTasks = (taskDuration) =>
      selectedTemplates.map((t, i) => ({
        id: `t${i + 1}`,
        title: t.title,
        description: `Dedicated session to work on ${t.title}.`,
        duration: taskDuration,
        isCore: t.core,
        difficulty: t.diff,
        dependency: i > 0 ? `t${i}` : null
      }));

    let tasks = [];
    if (selectedTemplates.length > 0) {
      const perTaskCap = Math.min(120, dailyCap || 120);
      const baseDuration = Math.floor(totalMinutesAvailable / selectedTemplates.length);
      const minTaskDuration = totalMinutesAvailable < selectedTemplates.length * 30 ? 15 : 30;
      let candidateDuration = Math.max(minTaskDuration, Math.min(perTaskCap, baseDuration));

      // Guard against multi-day bin-packing fragmentation (e.g. a task barely misses remaining day cap)
      while (candidateDuration >= 15) {
        tasks = analysisPipeline.validateAndEnhanceTasks(buildRawTasks(candidateDuration), deadline, resolvedPrefs, { now });
        const hasUnscheduled = tasks.some(t => t.date === 'Unscheduled');
        if (!hasUnscheduled || candidateDuration === 15) break;
        candidateDuration = Math.max(15, candidateDuration - 5);
      }

      tasks = analysisPipeline.ensureFullDurationCoverage(tasks, deadline, resolvedPrefs, {
        now,
        planType: 'goal',
        intent: intent.name
      });
    }

    const coveredDays = new Set(tasks.filter(t => t.date && t.date !== 'Unscheduled').map(t => t.date)).size;
    const log = [
      `Goal analyzed: Detected intent "${intent.label}" (keywords: "${keywords}").`,
      `Capacity calculated: ${dailyCap} min/day max (${totalMinutesAvailable} min total available before deadline).`,
      `Tasks identified: Distributed work across ${tasks.length} session(s) covering ${coveredDays} day(s).`,
      `Buffer applied: Reserved ${resolvedPrefs.bufferPercentage}% capacity for recovery and breaks.`,
      `Dependencies detected: Sequential progression mapped across the timeline.`,
      `Priorities mapped: Critical paths highlighted.`
    ];

    return {
      type: 'goal',
      intent: intent.name,
      goal,
      deadline,
      prefs: resolvedPrefs,
      tasks,
      decisionLog: log,
      createdAt: new Date().toISOString()
    };
  },

  // Syllabus -> Automatic Study Plan
  generateSyllabusPlan: async (syllabus, examDate, prefs = {}, subjectName, now = new Date()) => {
    await new Promise(resolve => setTimeout(resolve, 400));

    const resolvedPrefs = analysisPipeline.normalizePrefs(prefs);
    const lines = syllabus.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    const topics = [];

    let currentUnit = 'General';
    lines.forEach(line => {
      if (line.toLowerCase().startsWith('unit') || line.toLowerCase().startsWith('module') || line.toLowerCase().startsWith('chapter')) {
        currentUnit = line;
      } else if (line.length > 3 && line.length < 50) {
        topics.push({ unit: currentUnit, name: line });
      }
    });

    if (topics.length === 0) {
      topics.push({ unit: 'General', name: 'Study Core Materials' });
      topics.push({ unit: 'General', name: 'Review Syllabus' });
    }

    const totalMinutesAvailable = analysisPipeline.calculateTotalAvailableMinutes(examDate, resolvedPrefs, now);
    const dailyCap = analysisPipeline.calculateDailyCapacity(resolvedPrefs);
    const maxSingleSession = Math.max(15, Math.min(120, dailyCap || 120));

    const rawTasks = [];
    const totalTopics = topics.length;
    const rawTimePerTopic = totalMinutesAvailable > 0
      ? Math.floor((totalMinutesAvailable * 0.7) / totalTopics)
      : 30;
    const timePerTopic = Math.max(15, Math.min(maxSingleSession, rawTimePerTopic || 30));

    topics.forEach((t, index) => {
      let diff = 'Medium';
      if (index > totalTopics * 0.2 && index < totalTopics * 0.8) diff = 'Hard';

      rawTasks.push({
        id: `t${index + 1}`,
        title: `Study: ${t.name} (${t.unit})`,
        topic: t.name,
        description: `Focus session on ${t.name}. Read materials, take notes, and summarize.`,
        duration: timePerTopic,
        isCore: diff === 'Hard',
        difficulty: diff,
        dependency: index > 0 ? `t${index}` : null
      });
    });

    const lastTopicId = `t${topics.length}`;
    const practiceDuration = Math.max(
      15,
      Math.min(maxSingleSession, Math.floor(totalMinutesAvailable * 0.15) || 30)
    );
    const revisionDuration = Math.max(
      15,
      Math.min(maxSingleSession, Math.floor(totalMinutesAvailable * 0.15) || 30)
    );

    rawTasks.push({
      id: `t${topics.length + 1}`,
      title: 'Practice & Problem Solving',
      topic: 'Practice',
      description: 'Apply concepts learned across all units.',
      duration: practiceDuration,
      isCore: true,
      difficulty: 'Hard',
      dependency: lastTopicId
    });
    rawTasks.push({
      id: `t${topics.length + 2}`,
      title: 'Final Revision & Mock Test',
      topic: 'Revision',
      description: 'Complete review of all materials and mock assessment.',
      duration: revisionDuration,
      isCore: false,
      difficulty: 'Medium',
      dependency: `t${topics.length + 1}`
    });

    const baseTasks = analysisPipeline.validateAndEnhanceTasks(rawTasks, examDate, resolvedPrefs, { now });
    const tasks = analysisPipeline.ensureFullDurationCoverage(baseTasks, examDate, resolvedPrefs, {
      now,
      planType: 'syllabus',
      intent: 'exam_preparation'
    });
    const coveredDays = new Set(tasks.filter(t => t.date && t.date !== 'Unscheduled').map(t => t.date)).size;

    const log = [
      `Syllabus analyzed: Extracted ${topics.length} topics from ${new Set(topics.map(t => t.unit)).size} units.`,
      `Capacity calculated: ${dailyCap} minutes/day available (${totalMinutesAvailable} min total before exam).`,
      `Study scheduled: Spread ${tasks.length} sessions across ${coveredDays} day(s), placing foundational topics first.`,
      `Difficulty mapped: Estimated core concepts as Hard priority.`,
      `Revision added: Filled remaining days with purposeful revision, practice, mock tests, and weak-topic review.`
    ];

    return {
      type: 'syllabus',
      goal: subjectName || 'Syllabus Study Plan',
      syllabus,
      examDate,
      deadline: examDate,
      prefs: resolvedPrefs,
      tasks,
      decisionLog: log,
      createdAt: new Date().toISOString()
    };
  },

  // Replan ONLY pending tasks; preserve completed and skipped tasks (including date & time).
  replan: async (currentPlan, disruptionMsg, now = new Date()) => {
    await new Promise(resolve => setTimeout(resolve, 400));

    const clonedTasks = JSON.parse(JSON.stringify(currentPlan.tasks || []));
    const planPrefs = analysisPipeline.normalizePrefs(currentPlan.prefs);
    const originalDeadline = currentPlan.deadline;
    let updatedDeadline = currentPlan.deadline;
    const msg = disruptionMsg.toLowerCase();

    const lockedTasks = clonedTasks.filter(t => t.status === 'completed' || t.status === 'skipped');
    let pendingTasks = clonedTasks.filter(t => t.status !== 'completed' && t.status !== 'skipped');

    const log = [`Event detected: "${disruptionMsg}"`];
    let explanation = 'Adjusted pending tasks based on the reported disruption.';

    let timeChange = 0;
    const lostMatch = msg.match(/\b(lost|took|wasted|delayed|overran)\b.*?(\d+)\s*(min|minute|minutes|hour|hours|hr|hrs)\b/);
    const gainMatch = msg.match(/\b(finished|completed|saved|earlier|early)\b.*?(\d+)\s*(min|minute|minutes|hour|hours|hr|hrs)\b/);
    const earlierMatch = msg.match(/\b(submit|due|deadline|exam)\b.*?(\d+)\s*(min|minute|minutes|hour|hours|hr|hrs)\b.*?\bearlier\b/);

    const affectedTasks = [];

    if (earlierMatch) {
      let amount = parseInt(earlierMatch[2], 10);
      if (earlierMatch[3].startsWith('h')) amount *= 60;
      timeChange = -amount;
      log.push(`Impact analyzed: Deadline moved forward by ${amount} minutes.`);
      explanation = `The deadline is sooner by ${amount} minutes. Compressed pending tasks while preserving completed/skipped history.`;
      const parsedDeadline = analysisPipeline.parseDeadline(updatedDeadline);
      if (parsedDeadline) {
        updatedDeadline = new Date(parsedDeadline.getTime() - amount * 60000).toISOString();
      }
    } else if (lostMatch) {
      let amount = parseInt(lostMatch[2], 10);
      if (lostMatch[3].startsWith('h')) amount *= 60;
      timeChange = -amount;
      log.push(`Impact analyzed: Detected loss of ${amount} minutes.`);
      explanation = `Since you lost ${amount} minutes, I have compressed lower-priority pending tasks to preserve your deadline.`;
    } else if (gainMatch) {
      let amount = parseInt(gainMatch[2], 10);
      if (gainMatch[3].startsWith('h')) amount *= 60;
      timeChange = amount;
      log.push(`Impact analyzed: Detected gain of ${amount} minutes.`);
      explanation = `Since you saved ${amount} minutes, I have added buffer time to upcoming pending tasks.`;
    } else if (/\b(no longer need|teammate completed|skip)\b/i.test(msg)) {
      const meaningfulWords = msg
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter(w => w.length > 3 && !STOP_WORDS.has(w));

      const taskToSkip = pendingTasks.find(t =>
        meaningfulWords.some(w => new RegExp(`\\b${w}\\b`, 'i').test(t.title))
      );

      if (taskToSkip) {
        taskToSkip.status = 'skipped';
        pendingTasks = pendingTasks.filter(t => t.id !== taskToSkip.id);
        lockedTasks.push(taskToSkip);
        log.push(`Affected tasks identified: Marked "${taskToSkip.title}" as skipped.`);
        explanation = `Marked "${taskToSkip.title}" as skipped and rescheduled remaining pending tasks.`;
        affectedTasks.push(taskToSkip.title);
      } else {
        log.push('Impact analyzed: Could not identify a specific task to skip.');
        explanation = 'I understood that some work is no longer needed, but could not match a specific pending task.';
      }
    }

    if (timeChange < 0) {
      let timeToCut = Math.abs(timeChange);
      const priorityRank = { Low: 1, Medium: 2, High: 3, Critical: 4 };
      const sortedByLowPriority = [...pendingTasks].sort((a, b) =>
        (priorityRank[a.priority] || 2) - (priorityRank[b.priority] || 2)
      );

      sortedByLowPriority.forEach(t => {
        if (timeToCut > 0 && t.duration > 15) {
          const cut = Math.min(timeToCut, t.duration - 15);
          t.duration -= cut;
          timeToCut -= cut;
          affectedTasks.push(t.title);
        }
      });
      log.push('Priorities recalculated: Low-priority pending tasks were reduced after capacity became constrained.');
    } else if (timeChange > 0 && pendingTasks.length > 0) {
      pendingTasks[0].duration += timeChange;
      affectedTasks.push(pendingTasks[0].title);
      log.push(`Priorities recalculated: Added ${timeChange} minutes to "${pendingTasks[0].title}".`);
    }

    // Preserve dependencies pointing to completed/skipped tasks
    const lockedIds = new Set(lockedTasks.map(t => t.id));
    const scheduledPending = analysisPipeline.validateAndEnhanceTasks(
      pendingTasks,
      updatedDeadline,
      planPrefs,
      { now, externalValidIds: lockedIds }
    );

    log.push(`History preserved: Kept ${lockedTasks.length} completed/skipped task(s) unchanged.`);
    log.push(`Schedule regenerated: Rescheduled ${scheduledPending.length} pending task(s) within deadline and capacity.`);

    const mergedTasks = [...lockedTasks, ...scheduledPending];

    const diff = {
      before: currentPlan.tasks
        .filter(t => t.status !== 'completed' && t.status !== 'skipped')
        .map(formatDiffLine),
      after: scheduledPending.map(formatDiffLine)
    };

    const scheduleRisk = analysisPipeline.calculateRisk(
      { ...currentPlan, deadline: updatedDeadline, prefs: planPrefs, tasks: mergedTasks },
      now
    );

    return {
      ...currentPlan,
      deadline: updatedDeadline,
      prefs: planPrefs,
      event: disruptionMsg,
      affectedTasks,
      changes: timeChange,
      newPriorities: mergedTasks,
      scheduleRisk,
      preservedDeadline: originalDeadline,
      reasoning: explanation,
      tasks: mergedTasks,
      diff,
      decisionLog: log,
      replannedAt: new Date().toISOString()
    };
  }
};
