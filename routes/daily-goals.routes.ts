import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticateToken } from '../middleware/auth.js';
import {
    DailyGoalIneligibleError, dailyGoalAccountSchema, dailyGoalInputSchema, deleteDailyGoal, getDailyGoals,
    getDailySchedule, saveDailyGoal,
} from '../services/daily-goals.js';
import { RoutinesContextChangedError, RoutinesIntegrationMissingError, RoutinesUpstreamError } from '../services/routines-habitica.js';
import type { AuthenticatedRequest } from '../types/authenticated-request.js';

export const dailyGoalsRouter = Router();
dailyGoalsRouter.use(authenticateToken);

function endpoint(handler: (owner: string, request: Request) => Promise<unknown>) {
    return async (request: Request, response: Response) => {
        const owner = (request as AuthenticatedRequest).user?.userId;
        response.set('Cache-Control', 'no-store');
        if (!owner) return response.status(401).json({ error: 'Zaloguj się ponownie.' });
        try { return response.json(await handler(owner, request)); }
        catch (error) {
            if (error instanceof z.ZodError) return response.status(400).json({ code: 'INVALID_INPUT', error: 'Podaj liczbę całkowitą od 1 do 7.' });
            if (error instanceof RoutinesIntegrationMissingError) return response.status(409).json({ code: 'INTEGRATION_MISSING', error: error.message });
            if (error instanceof RoutinesContextChangedError) return response.status(409).json({ code: 'CONTEXT_CHANGED', error: error.message });
            if (error instanceof DailyGoalIneligibleError) return response.status(409).json({ code: 'DAILY_INELIGIBLE', error: error.message });
            if (error instanceof RoutinesUpstreamError) return response.status(502).json({ code: 'INTEGRATION_ERROR', error: 'Nie udało się potwierdzić danych Habitica.' });
            return response.status(500).json({ code: 'DAILY_GOALS_ERROR', error: 'Nie udało się odczytać lub zapisać minimum.' });
        }
    };
}

const taskIdOf = (request: Request) => z.uuid().parse(request.params.taskId);

dailyGoalsRouter.get('/', endpoint(owner => getDailyGoals(owner)));
dailyGoalsRouter.get('/:taskId/schedule', endpoint((owner, request) => getDailySchedule(owner, taskIdOf(request))));
dailyGoalsRouter.put('/:taskId', endpoint((owner, request) =>
    saveDailyGoal(owner, taskIdOf(request), dailyGoalInputSchema.parse(request.body))));
dailyGoalsRouter.delete('/:taskId', endpoint((owner, request) =>
    deleteDailyGoal(owner, taskIdOf(request), dailyGoalAccountSchema.parse(request.body).habiticaUserId)));
