import { MEMO_MAX_BYTES, memoBytes } from './memo';
import { toUnits } from '../amount';

export function parseBaseUnits(value: unknown): bigint | null {
  if (value == null || value === '') return 0n;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'string' && /^\d{1,30}$/.test(value.trim())) return BigInt(value.trim());
  return null;
}

/**
 * A site's call arguments as the exact text it sent, when that text is a JSON array. Signed as
 * is: a parse and re-stringify would round integers above 2^53.
 */
export function rawCallMessage(message: unknown): string | null {
  if (typeof message !== 'string') return null;
  try {
    return Array.isArray(JSON.parse(message)) ? message : null;
  } catch {
    return null;
  }
}

const NUMBER_RE = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/**
 * JSON.parse for display: an integer too large for a float stays its exact digit text, so a
 * review never shows a rounded value. Throws on text JSON.parse refuses.
 */
export function parseJsonExact(text: string): unknown {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '-' || (c >= '0' && c <= '9')) {
      NUMBER_RE.lastIndex = i;
      const token = NUMBER_RE.exec(text)?.[0] ?? c;
      const unsafe = /^-?\d+$/.test(token) && !Number.isSafeInteger(Number(token));
      out += unsafe ? `"${token}"` : token;
      i += token.length;
      continue;
    }
    out += c;
    i++;
  }
  return JSON.parse(out);
}

export {
  MIN_OU,
  MAX_OU,
  FEE_UNAVAILABLE,
  FEE_CHANGED,
  FeeUnavailableError,
  parseOu,
  feeFloor,
  siteFeeOu,
  reviewedFeeError,
  type FeeQuote,
} from './feePolicy';

/** A private transfer: amount_raw in micro-OCT, or a decimal OCT amount. */
export function parsePrivateAmount(params: {
  amount?: unknown;
  amount_raw?: unknown;
}): bigint | null {
  if (params.amount_raw != null && params.amount_raw !== '') {
    const raw = parseBaseUnits(params.amount_raw);
    return raw != null && raw > 0n ? raw : null;
  }
  const a = params.amount;
  if (typeof a !== 'number' && typeof a !== 'string') return null;
  try {
    const units = toUnits(typeof a === 'string' ? a.trim() : a, 6);
    return units > 0n ? units : null;
  } catch {
    return null;
  }
}

export type MemoResult = { memo: string } | { error: string };

/** A request may carry `memo` or `message`. Two different texts are refused, never picked from. */
export function resolveTxMemo(params: { memo?: unknown; message?: unknown }): MemoResult {
  const memo = params.memo == null ? '' : params.memo;
  const message = params.message == null ? '' : params.message;
  if (typeof memo !== 'string' || typeof message !== 'string') {
    return { error: 'Memo must be text' };
  }
  if (memo && message && memo !== message) {
    return { error: 'Request has two different memos' };
  }
  const text = memo || message;
  if (memoBytes(text) > MEMO_MAX_BYTES) return { error: 'Memo is too long' };
  return { memo: text };
}
