import { Modality, Type } from '@google/genai';
import { WebSocketServer } from 'ws';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { getGeminiClient } from '../config/gemini.js';
import { verifyToken } from './auth.service.js';

const STAGE_MEAL_DRAFT_DECLARATION = {
  name: 'stage_meal_draft',
  description:
    'Calculates and sends a structured meal macro breakdown to the user interface so they can inspect calories, protein, carbs, and fat and click Record Meal to save it. Call this whenever the user tells you what they ate or drank.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      mealTitle: {
        type: Type.STRING,
        description: 'Short readable name for the meal, e.g. "2 Masala Dosas & Whey Shake".',
      },
      suggestedMealType: {
        type: Type.STRING,
        description: 'One of: breakfast, lunch, dinner, snack.',
      },
      items: {
        type: Type.ARRAY,
        description: 'Individual food items with calculated macros.',
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            quantity: { type: Type.STRING, description: 'Portion size, e.g. "200 g" or "2 eggs"' },
            calories: { type: Type.NUMBER, description: 'Whole kilocalories' },
            protein: { type: Type.NUMBER, description: 'Protein in grams' },
            carbs: { type: Type.NUMBER, description: 'Carbs in grams' },
            fat: { type: Type.NUMBER, description: 'Fat in grams' },
          },
          required: ['name', 'calories', 'protein', 'carbs', 'fat'],
        },
      },
    },
    required: ['mealTitle', 'suggestedMealType', 'items'],
  },
};

const GET_DAILY_SUMMARY_DECLARATION = {
  name: 'get_daily_summary',
  description:
    'Fetches the user’s live TrackFit nutrition totals logged today, daily calorie and protein targets, remaining budget, and latest recorded weight.',
  // No `parameters`: Gemini rejects an OBJECT schema with empty `properties`, which closed the
  // whole Live session during setup.
};

const round1 = (val) => Math.round((Number(val) || 0) * 10) / 10;

function normalizeMealDraft(args) {
  const validTypes = new Set(['breakfast', 'lunch', 'dinner', 'snack']);
  const rawType = String(args?.suggestedMealType ?? 'lunch').toLowerCase();
  const suggestedMealType = validTypes.has(rawType) ? rawType : 'lunch';
  const items = (Array.isArray(args?.items) ? args.items : [])
    .filter((item) => item?.name)
    .slice(0, 20)
    .map((item) => ({
      name: String(item.name).trim().slice(0, 80),
      quantity: String(item.quantity || '1 serving').trim().slice(0, 40),
      calories: Math.max(0, Math.min(5000, Math.round(Number(item.calories) || 0))),
      protein: Math.max(0, Math.min(500, round1(item.protein))),
      carbs: Math.max(0, Math.min(500, round1(item.carbs))),
      fat: Math.max(0, Math.min(500, round1(item.fat))),
    }));

  const totalCalories = items.reduce((s, i) => s + i.calories, 0);
  const totalProtein = round1(items.reduce((s, i) => s + i.protein, 0));
  const totalCarbs = round1(items.reduce((s, i) => s + i.carbs, 0));
  const totalFat = round1(items.reduce((s, i) => s + i.fat, 0));

  return {
    mealTitle:
      String(args?.mealTitle || '')
        .trim()
        .slice(0, 120) ||
      items
        .map((i) => i.name)
        .join(', ')
        .slice(0, 120) ||
      'Voice Logged Meal',
    suggestedMealType,
    items,
    totalCalories,
    totalProtein,
    totalCarbs,
    totalFat,
    sources: [],
    grounded: false,
    fromLiveVoice: true,
  };
}

const MAX_TZ_OFFSET_MIN = 14 * 60;

/** Start/end of the user's local calendar day. `tzOffsetMin` is `Date#getTimezoneOffset()` from the client. */
function userDayBounds(tzOffsetMin = 0, now = new Date()) {
  const offset = Number.isFinite(tzOffsetMin) ? Math.max(-MAX_TZ_OFFSET_MIN, Math.min(MAX_TZ_OFFSET_MIN, tzOffsetMin)) : 0;
  const localNow = new Date(now.getTime() - offset * 60_000);
  localNow.setUTCHours(0, 0, 0, 0);
  const startOfDay = new Date(localNow.getTime() + offset * 60_000);
  return { startOfDay, endOfDay: new Date(startOfDay.getTime() + 86_400_000) };
}

async function fetchUserSummary(userId, tzOffsetMin = 0) {
  const { startOfDay, endOfDay } = userDayBounds(tzOffsetMin);

  const [user, todayFoods, latestWeight] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        dailyCalories: true,
        dailyProtein: true,
        baselineWeight: true,
        targetWeightMin: true,
        targetWeightMax: true,
      },
    }),
    prisma.foodEntry.findMany({
      where: { userId, loggedAt: { gte: startOfDay, lt: endOfDay } },
      select: { name: true, calories: true, proteinG: true, carbsG: true, fatG: true, mealType: true },
    }),
    prisma.weightEntry.findFirst({
      where: { userId },
      orderBy: { loggedAt: 'desc' },
      select: { weightKg: true, loggedAt: true },
    }),
  ]);

  const totals = todayFoods.reduce(
    (acc, item) => ({
      calories: acc.calories + (Number(item.calories) || 0),
      proteinG: round1(acc.proteinG + (Number(item.proteinG) || 0)),
      carbsG: round1(acc.carbsG + (Number(item.carbsG) || 0)),
      fatG: round1(acc.fatG + (Number(item.fatG) || 0)),
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
  );

  const dailyCalories = user?.dailyCalories ?? 1800;
  const dailyProtein = user?.dailyProtein ?? 135;

  return {
    name: user?.name ?? 'Athlete',
    dailyTargets: { calories: dailyCalories, proteinG: dailyProtein },
    loggedToday: {
      mealCount: todayFoods.length,
      ...totals,
      meals: todayFoods.map((f) => `${f.name} (${f.calories} kcal)`),
    },
    remaining: {
      calories: Math.max(0, dailyCalories - totals.calories),
      proteinG: Math.max(0, round1(dailyProtein - totals.proteinG)),
    },
    latestWeightKg: latestWeight?.weightKg ?? user?.baselineWeight ?? null,
    targetWeightRangeKg: user ? [user.targetWeightMin, user.targetWeightMax] : null,
  };
}

function sendJson(ws, payload) {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function authenticateWsRequest(req) {
  const url = new URL(req.url || '/', 'http://localhost');
  const token = url.searchParams.get('token');
  if (!token) return null;
  try {
    const payload = verifyToken(token);
    if (payload.scope) return null;
    const user = await prisma.user.findUnique({ where: { id: payload.userId }, select: { id: true, name: true } });
    return user;
  } catch {
    return null;
  }
}

const SETUP_TIMEOUT_MS = 20_000;
const MAX_SESSIONS_PER_USER = 2;
const ALLOWED_INPUT_RATES = new Set([8000, 16000, 22050, 24000, 32000, 44100, 48000]);
const activeSessionsByUser = new Map();

/** Turns a Gemini close/error event into a message the user can act on. */
function describeGeminiFailure(event, fallback) {
  const reason = String(event?.reason || event?.message || '').trim();
  const code = event?.code;
  if (/api[_ ]?key|permission|unauth|forbidden|PERMISSION_DENIED/i.test(reason)) {
    return 'The Gemini API key on the server was rejected. Check GEMINI_API_KEY on the server.';
  }
  if (/quota|rate|RESOURCE_EXHAUSTED/i.test(reason)) {
    return 'Gemini voice quota is used up for now. Try again in a little while.';
  }
  if (/not found|not supported|model/i.test(reason)) {
    return `The voice model isn't available for this API key (${reason.slice(0, 160)}). Set GEMINI_LIVE_MODEL on the server.`;
  }
  if (reason) return `Voice coach stopped: ${reason.slice(0, 200)}`;
  if (code && code !== 1000) return `${fallback} (code ${code}).`;
  return fallback;
}

export function attachLiveCoachWebSocket(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  httpServer.on('upgrade', async (req, socket, head) => {
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      return;
    }
    if (pathname !== '/api/live') return;

    const user = await authenticateWsRequest(req);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, user);
    });
  });

  wss.on('connection', async (clientWs, req, user) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const tzOffsetMin = Number.parseInt(url.searchParams.get('tz') ?? '0', 10) || 0;

    let session = null;
    let closed = false;
    let ready = false;
    let setupTimer = null;
    const pendingInput = [];

    const userSessions = activeSessionsByUser.get(user.id) ?? new Set();
    activeSessionsByUser.set(user.id, userSessions);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(setupTimer);
      userSessions.delete(clientWs);
      if (userSessions.size === 0) activeSessionsByUser.delete(user.id);
      try {
        session?.close?.();
      } catch {
        // ignore close errors
      }
      session = null;
    };

    const failAndClose = (message) => {
      if (closed) return;
      sendJson(clientWs, { type: 'error', message });
      cleanup();
      try {
        clientWs.close(1011, 'live-error');
      } catch {
        // ignore
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    if (userSessions.size >= MAX_SESSIONS_PER_USER) {
      failAndClose('You already have a live voice session open. End it before starting another.');
      return;
    }
    userSessions.add(clientWs);

    const forwardInput = (msg) => {
      if (!session) return;
      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        const rate = ALLOWED_INPUT_RATES.has(Number(msg.rate)) ? Number(msg.rate) : 16000;
        session.sendRealtimeInput({ audio: { data: msg.data, mimeType: `audio/pcm;rate=${rate}` } });
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        session.sendRealtimeInput({ text: msg.text.trim().slice(0, 1000) });
      } else if (msg.type === 'audio_end') {
        session.sendRealtimeInput({ audioStreamEnd: true });
      }
    };

    // Listen straight away: audio that arrives while Gemini is still setting up is buffered
    // (a few seconds at most) instead of being dropped.
    clientWs.on('message', (raw) => {
      if (closed) return;
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!ready) {
        if (pendingInput.length < 200) pendingInput.push(msg);
        return;
      }
      try {
        forwardInput(msg);
      } catch (err) {
        console.error('[live] Failed to forward client input:', err?.message ?? err);
      }
    });

    try {
      const ai = getGeminiClient();
      const summary = await fetchUserSummary(user.id, tzOffsetMin);
      if (closed) return;

      const systemInstruction = `You are TrackFit's live voice nutrition and fitness coach speaking with ${summary.name}.
Current daily context:
- Calorie target: ${summary.dailyTargets.calories} kcal (logged so far: ${summary.loggedToday.calories} kcal, remaining: ${summary.remaining.calories} kcal)
- Protein target: ${summary.dailyTargets.proteinG} g (logged so far: ${summary.loggedToday.proteinG} g, remaining: ${summary.remaining.proteinG} g)
- Latest weight: ${summary.latestWeightKg ?? 'not recorded yet'} kg

Your job:
1. Have natural, concise, energetic spoken conversations about what the user ate today, their macros, and their fitness progress.
2. Whenever the user tells you any food or meal they ate or plan to log, call the \`stage_meal_draft\` tool with accurate calories, protein, carbs, and fat for each item, and the meal time (morning food is breakfast). It appears in the "Log a meal" section, grouped by meal time. Use one call per meal time. If they add to or correct a meal you already staged, call it again with the full updated list for that meal time; it replaces the earlier one. Tell them the totals aloud and that it is ready in Log a meal to record.
3. Whenever the user asks about today's intake, remaining calories/protein, or progress, call \`get_daily_summary\` for fresh live numbers.
4. Keep spoken answers crisp (2-3 short sentences) unless asked for deeper advice. Reply in English unless the user asks otherwise.`;

      setupTimer = setTimeout(() => {
        if (!ready) failAndClose('The voice coach took too long to start. Check your connection and try again.');
      }, SETUP_TIMEOUT_MS);

      const sessionPromise = ai.live.connect({
        model: env.liveModel || 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: [STAGE_MEAL_DRAFT_DECLARATION, GET_DAILY_SUMMARY_DECLARATION] }],
          systemInstruction,
        },
        callbacks: {
          onopen: () => {},
          onmessage: async (message) => {
            if (closed) return;

            const content = message?.serverContent;
            if (content?.inputTranscription?.text) {
              sendJson(clientWs, { type: 'input_transcript', text: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              sendJson(clientWs, { type: 'output_transcript', text: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part?.inlineData?.data) {
                sendJson(clientWs, { type: 'audio', data: part.inlineData.data });
              }
            }
            if (content?.interrupted) {
              sendJson(clientWs, { type: 'interrupted' });
            }
            if (content?.turnComplete) {
              sendJson(clientWs, { type: 'turn_complete' });
            }
            if (message?.goAway) {
              sendJson(clientWs, { type: 'notice', message: 'Voice session is about to time out. Start again to keep talking.' });
            }

            const calls = message?.toolCall?.functionCalls ?? [];
            if (calls.length === 0) return;
            const functionResponses = [];
            for (const call of calls) {
              try {
                if (call.name === 'stage_meal_draft') {
                  const draft = normalizeMealDraft(call.args);
                  sendJson(clientWs, { type: 'meal_draft', draft });
                  functionResponses.push({
                    id: call.id,
                    name: call.name,
                    response: {
                      status: 'staged_in_ui',
                      mealTitle: draft.mealTitle,
                      totalCalories: draft.totalCalories,
                      totalProtein: draft.totalProtein,
                      totalCarbs: draft.totalCarbs,
                      totalFat: draft.totalFat,
                      note: 'Shown in the Log a meal section under its meal time. Waiting for the user to tap Record.',
                    },
                  });
                } else if (call.name === 'get_daily_summary') {
                  functionResponses.push({ id: call.id, name: call.name, response: await fetchUserSummary(user.id, tzOffsetMin) });
                } else {
                  functionResponses.push({ id: call.id, name: call.name, response: { error: 'Unknown tool' } });
                }
              } catch (err) {
                console.error(`[live] Tool ${call.name} failed:`, err?.message ?? err);
                functionResponses.push({ id: call.id, name: call.name, response: { error: 'Tool failed on the server' } });
              }
            }
            try {
              if (session && !closed) session.sendToolResponse({ functionResponses });
            } catch (err) {
              console.error('[live] sendToolResponse failed:', err?.message ?? err);
            }
          },
          onerror: (err) => {
            console.error('[live] Gemini Live error:', err?.message ?? err);
            failAndClose(describeGeminiFailure(err, 'The voice coach hit an error'));
          },
          onclose: (event) => {
            if (closed) return;
            const normal = ready && (event?.code === 1000 || !event?.code) && !event?.reason;
            if (normal) {
              sendJson(clientWs, { type: 'closed' });
              cleanup();
              clientWs.close();
              return;
            }
            console.warn('[live] Gemini closed the session:', event?.code, event?.reason);
            failAndClose(describeGeminiFailure(event, 'The voice coach disconnected'));
          },
        },
      });

      session = await sessionPromise;
      if (closed) {
        try {
          session.close();
        } catch {
          // ignore
        }
        return;
      }

      // `connect` resolves only after Gemini's setupComplete, so it's safe to stream now.
      ready = true;
      clearTimeout(setupTimer);
      sendJson(clientWs, { type: 'ready' });
      for (const msg of pendingInput.splice(0)) {
        try {
          forwardInput(msg);
        } catch (err) {
          console.error('[live] Failed to flush buffered input:', err?.message ?? err);
        }
      }
    } catch (err) {
      console.error('[live] Failed to start Gemini Live session:', err);
      failAndClose(
        err?.status === 503 || /api key/i.test(err?.message ?? '')
          ? 'Voice coach is not set up on the server yet: GEMINI_API_KEY is missing.'
          : describeGeminiFailure(err, 'Could not start the voice coach'),
      );
    }
  });

  return wss;
}
