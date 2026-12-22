import * as workoutService from '../services/workoutService.js';

export async function template(req, res) {
  const data = await workoutService.getWorkoutTemplate(req.userId, req.validated.params.splitDay);
  res.json({ data });
}

export async function recovery(req, res) {
  const data = await workoutService.getMuscleRecovery(req.userId);
  res.json({ data });
}

export async function list(req, res) {
  const requested = Number.parseInt(String(req.query?.limit ?? ''), 10);
  const limit = Number.isInteger(requested) ? Math.min(Math.max(requested, 1), 100) : 20;
  const data = await workoutService.listWorkoutSessions(req.userId, { limit });
  res.json({ data });
}

export async function active(req, res) {
  const data = await workoutService.getOpenWorkoutSession(req.userId, req.validated.params.splitDay);
  res.json({ data });
}

export async function create(req, res) {
  const data = await workoutService.createWorkoutSession(req.userId, req.validated.body);
  res.status(201).json({ data });
}

export async function complete(req, res) {
  const data = await workoutService.completeWorkoutSession(req.userId, req.validated.params.id, req.validated.body);
  res.json({ data });
}

export async function logSet(req, res) {
  const data = await workoutService.logWorkoutSet(req.userId, req.validated.body);
  res.status(200).json({ data });
}

export async function exerciseHistory(req, res) {
  const data = await workoutService.getExerciseHistory(req.userId, req.validated.query);
  res.json({ data });
}

export async function defaultSplit(req, res) {
  res.json({ data: { splitDay: workoutService.defaultSplitForDate(new Date()) } });
}
