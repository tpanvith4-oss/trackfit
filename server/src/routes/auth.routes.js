import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { loginSchema, registerSchema, updateProfileSchema } from '../validators/auth.schema.js';

const router = Router();
const authAttempts = rateLimit({ windowMs: 15 * 60_000, max: 20, message: 'Too many sign-in attempts. Wait a few minutes and try again.' });

router.post('/register', authAttempts, validate({ body: registerSchema }), authController.register);
router.post('/login', authAttempts, validate({ body: loginSchema }), authController.login);
router.get('/me', requireAuth, authController.me);
router.patch('/me', requireAuth, validate({ body: updateProfileSchema }), authController.updateMe);

export default router;
