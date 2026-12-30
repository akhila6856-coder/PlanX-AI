const VALID_DIFFICULTIES = new Map([
  ['easy', 'Easy'],
  ['medium', 'Medium'],
  ['hard', 'Hard']
]);

const VALID_INTENTS = new Set([
  'exam_preparation',
  'interview_preparation',
  'project_build',
  'presentation',
  'general_learning',
  'generic_goal'
]);

export class ValidationError extends Error {
  constructor(message, code = 'VALIDATION_ERROR', status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
    this.status = status;
  }
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const hasDependencyCycle = (tasks) => {
  const map = new Map(tasks.map(t => [t.id, t]));
  for (const task of tasks) {
    const visited = new Set([task.id]);
    let cursor = task.dependency;
    while (cursor && map.has(cursor)) {
      if (visited.has(cursor)) return true;
      visited.add(cursor);
      cursor = map.get(cursor).dependency;
    }
  }
  return false;
};

export const extractJsonObject = (rawText) => {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new ValidationError('AI returned an empty response.', 'INVALID_AI_RESPONSE', 502);
  }

  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new ValidationError('AI response was not valid JSON.', 'INVALID_AI_RESPONSE', 502);
  }

  if (!isPlainObject(parsed)) {
    throw new ValidationError('AI response must be a JSON object.', 'INVALID_AI_RESPONSE', 502);
  }

  return parsed;
};

export const validateGoalRequest = (body) => {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  const goal = typeof body.goal === 'string' ? body.goal.trim() : '';
  const deadline = typeof body.deadline === 'string' ? body.deadline.trim() : '';

  if (!goal) throw new ValidationError('Goal is required.');
  if (goal.length > 1000) throw new ValidationError('Goal must be 1000 characters or fewer.');

  if (!deadline || deadline.length > 64) throw new ValidationError('A valid deadline string is required.');
  if (Number.isNaN(new Date(deadline).getTime()) && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) {
    throw new ValidationError('Deadline must be a valid date or ISO datetime string.');
  }

  const prefs = isPlainObject(body.prefs) ? body.prefs : {};
  const availableMinutes = Number.isFinite(Number(body.availableMinutes)) && Number(body.availableMinutes) >= 0
    ? Math.round(Number(body.availableMinutes))
    : null;
  const dailyCap = Number.isFinite(Number(body.dailyCap)) && Number(body.dailyCap) > 0
    ? Math.round(Number(body.dailyCap))
    : null;

  return { goal, deadline, prefs, availableMinutes, dailyCap };
};

export const validateSyllabusRequest = (body) => {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  const syllabus = typeof body.syllabus === 'string' ? body.syllabus.trim() : '';
  const examDate = typeof body.examDate === 'string' ? body.examDate.trim() : '';
  const subjectName = typeof body.subjectName === 'string' ? body.subjectName.trim().slice(0, 120) : '';

  if (!syllabus) throw new ValidationError('Syllabus text is required.');
  if (syllabus.length > 15000) throw new ValidationError('Syllabus must be 15,000 characters or fewer.');

  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
    throw new ValidationError('Exam date must be in YYYY-MM-DD format.');
  }

  const prefs = isPlainObject(body.prefs) ? body.prefs : {};
  const availableMinutes = Number.isFinite(Number(body.availableMinutes)) && Number(body.availableMinutes) >= 0
    ? Math.round(Number(body.availableMinutes))
    : null;
  const dailyCap = Number.isFinite(Number(body.dailyCap)) && Number(body.dailyCap) > 0
    ? Math.round(Number(body.dailyCap))
    : null;

  return { syllabus, examDate, subjectName, prefs, availableMinutes, dailyCap };
};

export const validateReplanRequest = (body) => {
  if (!isPlainObject(body)) {
    throw new ValidationError('Request body must be a JSON object.');
  }

  const disruptionMsg = typeof body.disruptionMsg === 'string' ? body.disruptionMsg.trim() : '';
  if (!disruptionMsg) throw new ValidationError('Disruption message is required.');
  if (disruptionMsg.length > 1000) throw new ValidationError('Disruption message must be 1000 characters or fewer.');

  const currentPlan = body.currentPlan;
  if (!isPlainObject(currentPlan) || !Array.isArray(currentPlan.tasks)) {
    throw new ValidationError('currentPlan with a tasks array is required.');
  }
  if (currentPlan.tasks.length > 100) {
    throw new ValidationError('Too many tasks in currentPlan (max 100).');
  }

  const lockedTasks = [];
  const pendingTasks = [];
  for (const t of currentPlan.tasks) {
    if (!isPlainObject(t) || typeof t.id !== 'string' || typeof t.title !== 'string') {
      throw new ValidationError('Each task in currentPlan must have string id and title.');
    }
    if (t.status === 'completed' || t.status === 'skipped') {
      lockedTasks.push(t);
    } else {
      pendingTasks.push(t);
    }
  }

  const availableMinutes = Number.isFinite(Number(body.availableMinutes)) && Number(body.availableMinutes) >= 0
    ? Math.round(Number(body.availableMinutes))
    : null;
  const dailyCap = Number.isFinite(Number(body.dailyCap)) && Number(body.dailyCap) > 0
    ? Math.round(Number(body.dailyCap))
    : null;

  return { currentPlan, lockedTasks, pendingTasks, disruptionMsg, availableMinutes, dailyCap };
};

export const validateTaskList = (rawTasks, { allowedExternalIds = new Set(), maxTasks = 30, allowEmpty = false } = {}) => {
  if (!Array.isArray(rawTasks)) {
    throw new ValidationError('AI response "tasks" must be an array.', 'INVALID_AI_RESPONSE', 502);
  }
  if (!allowEmpty && rawTasks.length === 0) {
    throw new ValidationError('AI returned zero tasks.', 'INVALID_AI_RESPONSE', 502);
  }
  if (rawTasks.length > maxTasks) {
    throw new ValidationError(`AI returned too many tasks (max ${maxTasks}).`, 'INVALID_AI_RESPONSE', 502);
  }

  const seenIds = new Set();
  const staged = [];

  for (let i = 0; i < rawTasks.length; i++) {
    const item = rawTasks[i];
    if (!isPlainObject(item)) {
      throw new ValidationError(`AI task at index ${i} is not an object.`, 'INVALID_AI_RESPONSE', 502);
    }

    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `t${i + 1}`;
    if (seenIds.has(id)) {
      throw new ValidationError(`AI returned duplicate task id "${id}".`, 'INVALID_AI_RESPONSE', 502);
    }
    if (allowedExternalIds.has(id)) {
      throw new ValidationError(`AI attempted to modify locked task id "${id}".`, 'INVALID_AI_RESPONSE', 502);
    }
    seenIds.add(id);

    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title || title.length > 140) {
      throw new ValidationError(`AI task "${id}" has an invalid title.`, 'INVALID_AI_RESPONSE', 502);
    }

    const description = typeof item.description === 'string' && item.description.trim()
      ? item.description.trim().slice(0, 500)
      : `Dedicated session to work on ${title}.`;

    const duration = Number(item.duration);
    if (!Number.isFinite(duration) || duration < 5 || duration > 480) {
      throw new ValidationError(`AI task "${id}" has an invalid duration (${item.duration}).`, 'INVALID_AI_RESPONSE', 502);
    }

    const diffKey = typeof item.difficulty === 'string' ? item.difficulty.trim().toLowerCase() : '';
    const difficulty = VALID_DIFFICULTIES.get(diffKey);
    if (!difficulty) {
      throw new ValidationError(`AI task "${id}" has invalid difficulty "${item.difficulty}".`, 'INVALID_AI_RESPONSE', 502);
    }

    if (item.isCore !== undefined && typeof item.isCore !== 'boolean') {
      throw new ValidationError(`AI task "${id}" has non-boolean isCore.`, 'INVALID_AI_RESPONSE', 502);
    }

    const dependency = item.dependency === null || item.dependency === undefined || item.dependency === ''
      ? null
      : typeof item.dependency === 'string'
        ? item.dependency.trim()
        : (() => {
            throw new ValidationError(`AI task "${id}" has invalid dependency type.`, 'INVALID_AI_RESPONSE', 502);
          })();

    const topic = typeof item.topic === 'string' && item.topic.trim()
      ? item.topic.trim().slice(0, 120)
      : undefined;

    // Deliberately drop any AI-generated date, startTime, endTime, priority, or status.
    // The frontend analysisPipeline is the single source of truth for scheduling.
    const cleanTask = {
      id,
      title,
      description,
      duration: Math.round(duration),
      difficulty,
      isCore: Boolean(item.isCore),
      dependency
    };
    if (topic) cleanTask.topic = topic;
    staged.push(cleanTask);
  }

  for (const task of staged) {
    if (!task.dependency) continue;
    if (task.dependency === task.id) {
      throw new ValidationError(`AI task "${task.id}" depends on itself.`, 'INVALID_AI_RESPONSE', 502);
    }
    if (!seenIds.has(task.dependency) && !allowedExternalIds.has(task.dependency)) {
      throw new ValidationError(
        `AI task "${task.id}" references unknown dependency "${task.dependency}".`,
        'INVALID_AI_RESPONSE',
        502
      );
    }
  }

  if (hasDependencyCycle(staged)) {
    throw new ValidationError('AI returned tasks with a circular dependency.', 'INVALID_AI_RESPONSE', 502);
  }

  return staged;
};

const sanitizeDecisionLog = (rawLog, fallbackMsg) => {
  if (!Array.isArray(rawLog)) return [fallbackMsg];
  const cleaned = rawLog
    .filter(item => typeof item === 'string' && item.trim())
    .map(item => item.trim().slice(0, 300))
    .slice(0, 12);
  return cleaned.length > 0 ? cleaned : [fallbackMsg];
};

export const validatePlanResponse = (parsed, { maxTasks = 30 } = {}) => {
  const tasks = validateTaskList(parsed.tasks, { maxTasks });
  const rawIntent = typeof parsed.intent === 'string' ? parsed.intent.trim() : 'generic_goal';
  const intent = VALID_INTENTS.has(rawIntent) ? rawIntent : 'generic_goal';
  const reasoning = typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
    ? parsed.reasoning.trim().slice(0, 500)
    : 'Structured action plan generated by Gemini AI.';
  const decisionLog = sanitizeDecisionLog(parsed.decisionLog, reasoning);

  return { intent, reasoning, decisionLog, tasks };
};

export const validateReplanResponse = (parsed, { lockedIds = new Set(), pendingIds = new Set() } = {}) => {
  const reasoning = typeof parsed.reasoning === 'string' && parsed.reasoning.trim()
    ? parsed.reasoning.trim().slice(0, 600)
    : '';
  if (!reasoning) {
    throw new ValidationError('AI replan response is missing reasoning.', 'INVALID_AI_RESPONSE', 502);
  }

  const tasks = validateTaskList(parsed.tasks, {
    allowedExternalIds: lockedIds,
    maxTasks: 50,
    allowEmpty: pendingIds.size === 0
  });

  let skipTaskIds = [];
  if (parsed.skipTaskIds !== undefined) {
    if (!Array.isArray(parsed.skipTaskIds)) {
      throw new ValidationError('AI "skipTaskIds" must be an array.', 'INVALID_AI_RESPONSE', 502);
    }
    for (const id of parsed.skipTaskIds) {
      if (typeof id !== 'string' || !pendingIds.has(id) || lockedIds.has(id)) {
        throw new ValidationError(`AI tried to skip invalid or locked task id "${id}".`, 'INVALID_AI_RESPONSE', 502);
      }
      if (!skipTaskIds.includes(id)) skipTaskIds.push(id);
    }
  }

  let deadlineAdjustmentMinutes = 0;
  if (parsed.deadlineAdjustmentMinutes !== undefined && parsed.deadlineAdjustmentMinutes !== null) {
    const adj = Number(parsed.deadlineAdjustmentMinutes);
    if (!Number.isFinite(adj) || adj < -10080 || adj > 10080) {
      throw new ValidationError('AI returned an invalid deadlineAdjustmentMinutes value.', 'INVALID_AI_RESPONSE', 502);
    }
    deadlineAdjustmentMinutes = Math.round(adj);
  }

  const decisionLog = sanitizeDecisionLog(parsed.decisionLog, reasoning);

  return {
    reasoning,
    decisionLog,
    tasks,
    skipTaskIds,
    deadlineAdjustmentMinutes
  };
};
