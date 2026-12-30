import express from 'express';
import {
  ValidationError,
  validateGoalRequest,
  validateSyllabusRequest,
  validateReplanRequest
} from '../utils/aiResponseValidator.js';

export const createPlanRouter = (geminiService) => {
  const router = express.Router();

  const handleError = (res, err) => {
    if (err instanceof ValidationError) {
      return res.status(err.status).json({
        error: err.message,
        code: err.code
      });
    }
    return res.status(500).json({
      error: 'Internal server error while processing plan request.',
      code: 'INTERNAL_ERROR'
    });
  };

  router.post('/goal', async (req, res) => {
    try {
      const payload = validateGoalRequest(req.body);
      const result = await geminiService.generateGoalPlan(payload);
      return res.json({ source: 'gemini', ...result });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/syllabus', async (req, res) => {
    try {
      const payload = validateSyllabusRequest(req.body);
      const result = await geminiService.generateSyllabusPlan(payload);
      return res.json({ source: 'gemini', ...result });
    } catch (err) {
      return handleError(res, err);
    }
  });

  router.post('/replan', async (req, res) => {
    try {
      const payload = validateReplanRequest(req.body);
      const result = await geminiService.replan(payload);
      return res.json({ source: 'gemini', ...result });
    } catch (err) {
      return handleError(res, err);
    }
  });

  return router;
};
