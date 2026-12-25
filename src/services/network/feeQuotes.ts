import { RpcHttpError, RpcResponseError } from './txOutcome';
import type { NetworkPin } from './txScope';
import { parseFeeQuote, type FeeQuote } from 'src/utils/octra/feePolicy';

export {
  FEE_FLOORS,
  MAX_FEE_RAW,
  feeFloorFor,
  parseFeeQuote,
  validFeeQuote,
  type FeeQuote,
} from 'src/utils/octra/feePolicy';

export const FEE_LIVE_MS = 30_000;
export const FEE_SIGN_MS = 60_000;
export const FEE_SHOW_MS = 5 * 60_000;
export const FEE_READ_MS = 8_000;
const BACKOFF_MS = [600, 1_500];

export type FeeRead =
  | { kind: 'quote'; quote: FeeQuote; at: number }
  | { kind: 'unsupported' }
  | { kind: 'failed'; kept: { quote: FeeQuote; at: number } | null };

export interface FeeQuotesDeps {
  call: (op: string, pin: NetworkPin, timeoutMs: number) => Promise<unknown>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const UNSUPPORTED = /method not found|unknown method|not supported|unsupported|not implemented/i;

export const feeMethodMissing = (e: unknown): boolean =>
  e instanceof RpcResponseError && UNSUPPORTED.test(e.message);

export const feeReadBusy = (e: unknown): boolean => {
  if (e instanceof RpcHttpError) return [429, 502, 503, 504].includes(e.status);
  return !(e instanceof RpcResponseError);
};

export function createFeeQuotes(deps: FeeQuotesDeps) {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = deps.random ?? Math.random;
  const kept = new Map<string, { quote: FeeQuote; at: number }>();
  const unsupported = new Map<string, number>();
  const runs = new Map<string, Promise<FeeRead>>();

  const keyOf = (op: string, pin: NetworkPin) => `${pin.networkId}|${pin.rpcUrl}|${op}`;

  const keptFor = (key: string, maxAgeMs: number) => {
    const k = kept.get(key);
    return k && now() - k.at <= maxAgeMs ? k : null;
  };

  async function readOnce(key: string, op: string, pin: NetworkPin, timeoutMs: number) {
    for (let attempt = 0; ; attempt++) {
      try {
        const quote = parseFeeQuote(await deps.call(op, pin, timeoutMs), op);
        if (!quote) return { kind: 'failed', kept: keptFor(key, FEE_SHOW_MS) } as const;
        const fresh = { quote, at: now() };
        kept.set(key, fresh);
        unsupported.delete(key);
        return { kind: 'quote', ...fresh } as const;
      } catch (e) {
        if (feeMethodMissing(e)) {
          unsupported.set(key, now());
          return { kind: 'unsupported' } as const;
        }
        if (attempt >= BACKOFF_MS.length || !feeReadBusy(e)) {
          return { kind: 'failed', kept: keptFor(key, FEE_SHOW_MS) } as const;
        }
        await sleep(Math.round(BACKOFF_MS[attempt] * (0.75 + random() * 0.5)));
      }
    }
  }

  function read(
    op: string,
    pin: NetworkPin,
    opts: { maxAgeMs?: number; timeoutMs?: number } = {}
  ): Promise<FeeRead> {
    const key = keyOf(op, pin);
    const hit = keptFor(key, opts.maxAgeMs ?? FEE_LIVE_MS);
    if (hit) return Promise.resolve({ kind: 'quote', ...hit });
    const since = unsupported.get(key);
    if (since !== undefined && now() - since < FEE_SHOW_MS) {
      return Promise.resolve({ kind: 'unsupported' });
    }
    const running = runs.get(key);
    if (running) return running;
    const run = readOnce(key, op, pin, opts.timeoutMs ?? FEE_READ_MS);
    runs.set(key, run);
    const done = () => {
      if (runs.get(key) === run) runs.delete(key);
    };
    run.then(done, done);
    return run;
  }

  function last(op: string, pin: NetworkPin, maxAgeMs = FEE_SHOW_MS) {
    return keptFor(keyOf(op, pin), maxAgeMs);
  }

  function forget(): void {
    kept.clear();
    unsupported.clear();
    runs.clear();
  }

  return { read, last, forget };
}

export type FeeQuotes = ReturnType<typeof createFeeQuotes>;

export const signable = (at: number, now = Date.now()): boolean => now - at <= FEE_SIGN_MS;
