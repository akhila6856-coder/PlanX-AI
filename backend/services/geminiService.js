import { GoogleGenAI, Type } from '@google/genai';
import {
  ValidationError,
  extractJsonObject,
  validatePlanResponse,
  validateReplanResponse
} from '../utils/aiResponseValidator.js';

const PLAN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    intent: {
      type: Type.STRING,
      enum: [
        'exam_preparation',
        'interview_preparation',
        'project_build',
        'presentation',
        'general_learning',
        'generic_goal'
      ],
      description: 'One of: exam_preparation, interview_preparation, project_build, presentation, general_learning, generic_goal'
    },
    reasoning: { type: Type.STRING },
    decisionLog: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    },
    tasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          topic: { type: Type.STRING },
          duration: { type: Type.NUMBER, description: 'Minutes between 5 and 480' },
          difficulty: { type: Type.STRING, description: 'Easy, Medium, or Hard' },
          isCore: { type: Type.BOOLEAN },
          dependency: { type: Type.STRING, nullable: true }
        },
        required: ['id', 'title', 'description', 'duration', 'difficulty', 'isCore']
      }
    }
  },
  required: ['intent', 'reasoning', 'decisionLog', 'tasks']
};

const REPLAN_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reasoning: { type: Type.STRING },
    decisionLog: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    },
    skipTaskIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
    },
    deadlineAdjustmentMinutes: {
      type: Type.NUMBER,
      description: 'Negative minutes if deadline moved earlier, 0 if unchanged'
    },
    tasks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          topic: { type: Type.STRING },
          duration: { type: Type.NUMBER },
          difficulty: { type: Type.STRING },
          isCore: { type: Type.BOOLEAN },
          dependency: { type: Type.STRING, nullable: true }
        },
        required: ['id', 'title', 'description', 'duration', 'difficulty', 'isCore']
      }
    }
  },
  required: ['reasoning', 'decisionLog', 'tasks']
};

const withTimeout = (promise, timeoutMs) => {
  let timer;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new ValidationError('Gemini request timed out.', 'AI_TIMEOUT', 504));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timer));
};

const sanitizeText = (text, secret) => {
  if (!text) return '';
  let out = String(text);
  if (secret) out = out.split(secret).join('[REDACTED]');
  return out.slice(0, 400);
};

const extractUpstreamMessage = (err, secret) => {
  const raw = err?.message || '';
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) return sanitizeText(parsed.error.message, secret);
  } catch {
    // Plain text message
  }
  return sanitizeText(raw, secret) || 'Unknown upstream error.';
};

const mapUpstreamError = (err, model, secret) => {
  const status = Number(err?.status ?? err?.statusCode) || 0;
  const detail = extractUpstreamMessage(err, secret);

  console.error('[PlanX Gemini Error]', {
    model,
    status: status || 'NETWORK',
    name: sanitizeText(err?.name, secret),
    message: detail
  });

  if (status === 404) {
    return new ValidationError(
      `Configured Gemini model "${model}" is unavailable: ${detail}`,
      'AI_MODEL_NOT_FOUND',
      404
    );
  }
  if (status === 401 || status === 403) {
    return new ValidationError(
      `Gemini API authentication/permission error: ${detail}`,
      'AI_AUTH_ERROR',
      status
    );
  }
  if (status === 429) {
    return new ValidationError(
      `Gemini API rate limit or quota exceeded: ${detail}`,
      'AI_RATE_LIMITED',
      429
    );
  }
  if (status === 400) {
    return new ValidationError(
      `Gemini API rejected the request: ${detail}`,
      'AI_BAD_REQUEST',
      400
    );
  }
  if (status === 503) {
    return new ValidationError(
      `Gemini AI service is temporarily overloaded: ${detail}`,
      'AI_OVERLOADED',
      503
    );
  }

  return new ValidationError(
    `Failed to reach Gemini AI service: ${detail}`,
    'AI_UPSTREAM_ERROR',
    502
  );
};

const isTransientUpstreamError = (err) => {
  const status = Number(err?.status ?? err?.statusCode) || 0;
  return status === 503 || status === 500;
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export const createGeminiService = ({
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  timeoutMs = Number(process.env.AI_REQUEST_TIMEOUT_MS) || 30000,
  maxRetries = 2,
  retryBaseDelayMs = 800,
  client = null
} = {}) => {
  const getClient = () => {
    if (client) return client;
    if (!apiKey || apiKey === 'your_gemini_api_key_here') {
      throw new ValidationError(
        'Gemini API key is not configured on the server.',
        'AI_UNAVAILABLE',
        503
      );
    }
    return new GoogleGenAI({ apiKey });
  };

  const generateJson = async (prompt, schema) => {
    const ai = getClient();
    const deadlineAt = Date.now() + timeoutMs;
    let response;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 0) {
        throw new ValidationError('Gemini request timed out.', 'AI_TIMEOUT', 504);
      }

      try {
        response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: schema,
              temperature: 0.3
            }
          }),
          remainingMs
        );
        break;
      } catch (err) {
        if (err instanceof ValidationError) throw err;
        const canRetry = attempt < maxRetries && isTransientUpstreamError(err);
        const delayMs = retryBaseDelayMs * (attempt + 1);
        if (canRetry && deadlineAt - Date.now() > delayMs + 1000) {
          console.warn('[PlanX Gemini Retry]', {
            model,
            status: Number(err?.status ?? err?.statusCode),
            attempt: attempt + 1,
            delayMs
          });
          await sleep(delayMs);
          continue;
        }
        throw mapUpstreamError(err, model, apiKey);
      }
    }

    const rawText = typeof response?.text === 'string'
      ? response.text
      : response?.candidates?.[0]?.content?.parts?.[0]?.text || '';

    return extractJsonObject(rawText);
  };

  return {
    isConfigured: () => Boolean(client || (apiKey && apiKey !== 'your_gemini_api_key_here')),

    generateGoalPlan: async ({ goal, deadline, prefs, availableMinutes, dailyCap }) => {
      const prompt = [
        'You are PlanX AI, an expert productivity planner.',
        'Decompose the user goal into concrete, actionable tasks.',
        'STRICT RULES:',
        '- Return ONLY valid JSON matching the schema.',
        '- Do NOT include dates, start times, or end times. The scheduling engine calculates all timestamps.',
        '- Every task duration must be an integer between 15 and 120 minutes.',
        '- Total duration of all tasks should fit within the available minutes if provided.',
        '- Pace tasks meaningfully across the full selected duration, adding revision, practice, weak-area review, and final preparation when primary work finishes early.',
        '- Use sequential or DAG dependencies referencing exact task IDs ("t1", "t2", ...). Never create cycles.',
        '- Classify intent accurately (e.g., "machine learning exam" is exam_preparation, NOT general_learning).',
        '',
        `User goal: ${goal}`,
        `Deadline: ${deadline}`,
        `Available productive minutes before deadline: ${availableMinutes ?? 'unknown'}`,
        `Daily productive capacity cap (minutes): ${dailyCap ?? 'unknown'}`,
        `User preferences summary: work ${prefs?.workStart || '09:00'}-${prefs?.workEnd || '18:00'}, lunch ${prefs?.lunchStart || '13:00'}-${prefs?.lunchEnd || '14:00'}, excludeSundays=${Boolean(prefs?.excludeSundays)}`
      ].join('\n');

      const parsed = await generateJson(prompt, PLAN_RESPONSE_SCHEMA);
      return validatePlanResponse(parsed);
    },

    generateSyllabusPlan: async ({ syllabus, examDate, prefs, subjectName, availableMinutes, dailyCap }) => {
      const prompt = [
        'You are PlanX AI, an expert academic study planner.',
        'Convert the pasted syllabus into a logical, prerequisite-ordered study plan.',
        'STRICT RULES:',
        '- Return ONLY valid JSON matching the schema.',
        '- Set intent to "exam_preparation".',
        '- Do NOT include dates, start times, or end times. The scheduling engine assigns all timestamps.',
        '- Group foundational topics first, core difficult topics in the middle, and finish with practice and mock revision.',
        '- Spread sessions across the full duration up to the exam date with distinct revision, practice, weak-topic improvement, and mock test sessions rather than ending early.',
        '- Every task duration must be between 15 and 120 minutes and fit within available minutes when provided.',
        '- Use valid acyclic dependencies referencing exact task IDs ("t1", "t2", ...).',
        '',
        `Subject: ${subjectName || 'General Exam Prep'}`,
        `Exam date (study must finish before this day): ${examDate}`,
        `Available productive minutes before exam: ${availableMinutes ?? 'unknown'}`,
        `Daily productive capacity cap (minutes): ${dailyCap ?? 'unknown'}`,
        `User preferences summary: work ${prefs?.workStart || '09:00'}-${prefs?.workEnd || '18:00'}, excludeSundays=${Boolean(prefs?.excludeSundays)}`,
        'Syllabus:',
        syllabus
      ].join('\n');

      const parsed = await generateJson(prompt, PLAN_RESPONSE_SCHEMA);
      return validatePlanResponse(parsed);
    },

    replan: async ({ currentPlan, lockedTasks, pendingTasks, disruptionMsg, availableMinutes, dailyCap }) => {
      const lockedIds = new Set(lockedTasks.map(t => t.id));
      const pendingIds = new Set(pendingTasks.map(t => t.id));

      const prompt = [
        'You are PlanX AI, an adaptive replanning agent.',
        'A disruption happened. Update ONLY the pending tasks to adapt to the disruption.',
        'STRICT RULES:',
        '- Return ONLY valid JSON matching the schema.',
        '- NEVER modify, delete, or reuse any ID from lockedTasks (completed/skipped history).',
        '- Do NOT include dates, start times, or end times. The scheduling engine computes all timestamps.',
        '- If the disruption asks to skip a pending task, include its ID in skipTaskIds and omit it from tasks.',
        '- If the deadline moved earlier, set deadlineAdjustmentMinutes to a negative number (e.g., -120 for 2 hours earlier); otherwise 0.',
        '- Pending tasks may depend on locked task IDs or other returned pending task IDs. Never create cycles.',
        '- Every task duration must be between 15 and 480 minutes.',
        '',
        `Goal: ${currentPlan.goal || 'Plan'}`,
        `Current deadline: ${currentPlan.deadline || 'unspecified'}`,
        `Available remaining productive minutes: ${availableMinutes ?? 'unknown'}`,
        `Daily productive capacity cap: ${dailyCap ?? 'unknown'}`,
        `Disruption: ${disruptionMsg}`,
        `lockedTasks (DO NOT INCLUDE OR MODIFY): ${JSON.stringify(lockedTasks.map(t => ({ id: t.id, title: t.title, status: t.status })))}`,
        `pendingTasks (YOU MAY ADJUST): ${JSON.stringify(pendingTasks.map(t => ({ id: t.id, title: t.title, description: t.description, duration: t.duration, difficulty: t.difficulty, isCore: Boolean(t.isCore), dependency: t.dependency || null })))}`
      ].join('\n');

      const parsed = await generateJson(prompt, REPLAN_RESPONSE_SCHEMA);
      return validateReplanResponse(parsed, { lockedIds, pendingIds });
    }
  };
};
