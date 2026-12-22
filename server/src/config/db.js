import net from 'node:net';
import { PrismaClient } from '@prisma/client';
import { env, isProduction } from './env.js';
import { createMemoryDb } from './memoryDb.js';
import { HttpError } from '../utils/HttpError.js';

// A sleeping managed Postgres can take a couple of seconds to accept TCP; 500 ms flipped real
// deployments onto the throwaway in-memory store, so logged meals vanished on the next restart.
const TCP_PROBE_TIMEOUT_MS = 3_000;
const CONNECT_RETRY_DELAY_MS = 1_500;
const CONNECT_ATTEMPTS = 3;
// The in-memory store is a local-development convenience only. Deployed servers must never use it.
const allowMemoryFallback = !isProduction && !process.env.RENDER;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let activeClient = null;
let initPromise = null;
let usingMemoryFallback = false;

function probeTcp(host, port, timeoutMs = TCP_PROBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (reachable) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function isDatabaseReachable(databaseUrl) {
  if (!databaseUrl) return false;
  try {
    const parsed = new URL(databaseUrl);
    if (!parsed.hostname) return false;
    const port = Number.parseInt(parsed.port || '5432', 10);
    return await probeTcp(parsed.hostname, port);
  } catch {
    return false;
  }
}

async function connectPostgres() {
  let lastError = null;
  for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt += 1) {
    const realClient = new PrismaClient({
      datasourceUrl: env.databaseUrl,
      log: isProduction ? ['error'] : ['warn', 'error'],
    });
    try {
      await realClient.$connect();
      return realClient;
    } catch (err) {
      lastError = err;
      await realClient.$disconnect().catch(() => {});
      if (attempt < CONNECT_ATTEMPTS) await wait(CONNECT_RETRY_DELAY_MS);
    }
  }
  throw lastError;
}

async function resolveClient() {
  if (activeClient) return activeClient;
  if (!initPromise) {
    initPromise = (async () => {
      if (!allowMemoryFallback) {
        if (!env.databaseUrl) throw new HttpError(503, 'Database is not configured (DATABASE_URL is missing)');
        try {
          activeClient = await connectPostgres();
          usingMemoryFallback = false;
          return activeClient;
        } catch (err) {
          console.error('[db] PostgreSQL connection failed:', err?.message ?? err);
          throw new HttpError(503, 'Database is unavailable. Try again in a moment.');
        }
      }

      if (await isDatabaseReachable(env.databaseUrl)) {
        try {
          activeClient = await connectPostgres();
          usingMemoryFallback = false;
          return activeClient;
        } catch {
          // fall through to the local in-memory store
        }
      }

      usingMemoryFallback = true;
      activeClient = createMemoryDb();
      console.log('[db] PostgreSQL unavailable — using local in-memory store (development only)');
      return activeClient;
    })();
    // A failed connect must not stick: the next request tries again.
    initPromise.catch(() => {
      initPromise = null;
    });
  }
  return initPromise;
}

function makeDelegateProxy(modelName) {
  return new Proxy(
    {},
    {
      get(_target, methodName) {
        return (...args) => {
          if (activeClient) {
            return activeClient[modelName][methodName](...args);
          }
          return resolveClient().then((client) => client[modelName][methodName](...args));
        };
      },
    },
  );
}

const delegateCache = new Map();

export const prisma = new Proxy(
  {},
  {
    get(_target, prop) {
      if (prop === 'then') return undefined;
      if (typeof prop === 'string' && prop.startsWith('$')) {
        return (...args) => {
          if (activeClient) {
            return activeClient[prop](...args);
          }
          return resolveClient().then((client) => client[prop](...args));
        };
      }
      if (!delegateCache.has(prop)) {
        delegateCache.set(prop, makeDelegateProxy(prop));
      }
      return delegateCache.get(prop);
    },
  },
);

export async function connectDb() {
  await resolveClient();
  return { mode: usingMemoryFallback ? 'memory' : 'postgres' };
}

export async function disconnectDb() {
  if (activeClient) {
    await activeClient.$disconnect();
  }
}

export async function pingDb() {
  const client = await resolveClient();
  await client.$queryRaw`SELECT 1`;
}
