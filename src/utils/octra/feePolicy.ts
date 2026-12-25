export const MIN_OU = 1n;
export const MAX_OU = 10_000_000n;
export const MAX_FEE_RAW = 10_000_000;
export const DEPLOY_MAX_OU = 50_000_000n;

export const FEE_UNAVAILABLE = 'Network fee unavailable. Try again.';
export const FEE_CHANGED = 'The network fee changed. Review again.';

export class FeeUnavailableError extends Error {
  constructor() {
    super(FEE_UNAVAILABLE);
    this.name = 'FeeUnavailableError';
  }
}

export interface FeeQuote {
  minimum: string;
  recommended: string;
  fast?: string;
}

export type FeeOpType =
  | 'standard'
  | 'call'
  | 'circle_call'
  | 'stealth'
  | 'claim'
  | 'deploy'
  | 'encrypt'
  | 'decrypt'
  | 'key_switch';

export type SiteFeeOp = Extract<
  FeeOpType,
  'standard' | 'call' | 'circle_call' | 'stealth' | 'claim' | 'deploy'
>;

export const feeOpType = (isPrivate: boolean, isToken: boolean): FeeOpType =>
  isPrivate ? 'stealth' : isToken ? 'call' : 'standard';

/** The fee op a site transaction is quoted at: its own op, else standard. */
export const siteTxFeeOp = (op: string | undefined): SiteFeeOp =>
  op === 'circle_call' ? 'circle_call' : op === 'call' ? 'call' : 'standard';

/** Per-op fee floors in raw OU, the webcli's: the node refuses less. */
export const FEE_FLOORS: Readonly<Record<string, number>> = {
  key_switch: 5_000,
  encrypt: 5_000,
  decrypt: 5_000,
  stealth: 5_000,
  claim: 3_000,
};

export const feeFloorFor = (op: string | undefined): number => (op && FEE_FLOORS[op]) || 0;

const MAX = BigInt(MAX_FEE_RAW);

const quoteDigits = (v: unknown): bigint | null => {
  const text =
    typeof v === 'string' ? v : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : '';
  if (!/^[1-9]\d{0,7}$/.test(text)) return null;
  const n = BigInt(text);
  return n <= MAX ? n : null;
};

/**
 * The node's quote checked the webcli's way: the recommended fee is the first of recommended,
 * base_fee and minimum that is whole OU from 1 to 10,000,000, never below a valid minimum. fast is
 * kept only when valid and not below the recommended fee. Anything else is no quote.
 */
export function validFeeQuote(result: unknown): FeeQuote | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as Record<string, unknown>;
  const recommended =
    quoteDigits(r.recommended) ?? quoteDigits(r.base_fee) ?? quoteDigits(r.minimum);
  if (recommended === null) return null;
  const minimum = quoteDigits(r.minimum);
  if (minimum !== null && minimum > recommended) return null;
  const fast = quoteDigits(r.fast);
  return {
    minimum: String(minimum ?? recommended),
    recommended: String(recommended),
    ...(fast !== null && fast >= recommended ? { fast: String(fast) } : {}),
  };
}

/**
 * The quote for `op` with its floor applied, or null when the node gave no valid quote. A
 * key_switch needs a valid recommended fee itself, as the webcli's pvac_key_switch_fee does.
 */
export function parseFeeQuote(result: unknown, op?: string): FeeQuote | null {
  const q = validFeeQuote(result);
  if (!q) return null;
  if (
    op === 'key_switch' &&
    quoteDigits((result as Record<string, unknown>).recommended) === null
  ) {
    return null;
  }
  const floor = BigInt(feeFloorFor(op));
  const lift = (v: string) => String(BigInt(v) < floor ? floor : BigInt(v));
  return {
    minimum: lift(q.minimum),
    recommended: lift(q.recommended),
    ...(q.fast ? { fast: lift(q.fast) } : {}),
  };
}

const baseUnits = (value: unknown): bigint | null => {
  if (value == null || value === '') return 0n;
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  }
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'string' && /^\d{1,30}$/.test(value.trim())) return BigInt(value.trim());
  return null;
};

export function parseOu(value: unknown): bigint | null {
  const ou = baseUnits(value);
  if (ou == null || ou < MIN_OU || ou > MAX_OU) return null;
  return ou;
}

const quoteOu = (value: string): bigint | null => {
  const ou = baseUnits(value);
  return ou != null && ou > 0n ? ou : null;
};

/** The lowest fee the node takes now. A missing minimum makes the recommendation the floor. */
export function feeFloor(quote: FeeQuote): bigint | null {
  const rec = quoteOu(quote.recommended);
  if (rec == null) return null;
  const min = quoteOu(quote.minimum);
  return min != null && min < rec ? min : rec;
}

/**
 * The fee a site request is reviewed and signed at: the site's own fee when it is valid and the
 * node takes it, else the node's recommendation. null when the quote holds no fee.
 */
export function siteFeeOu(requested: unknown, quote: FeeQuote | null): bigint | null {
  if (!quote) return null;
  const floor = feeFloor(quote);
  const rec = quoteOu(quote.recommended);
  if (floor == null || rec == null) return null;
  const own = parseOu(requested);
  return own != null && own >= floor ? own : rec;
}

export function reviewedFeeError(reviewedOu: bigint, live: FeeQuote | null): string | null {
  const floor = live ? feeFloor(live) : null;
  if (floor == null) return FEE_UNAVAILABLE;
  return reviewedOu >= floor ? null : FEE_CHANGED;
}

/** Whether a fee in OU is one the wallet signs for this op: at its floor and inside the limit. */
export function feeAllowed(op: string, raw: number): boolean {
  return Number.isSafeInteger(raw) && raw >= Math.max(feeFloorFor(op), 1) && raw <= MAX_FEE_RAW;
}

/** webcli's size-based deploy fee: 200000 OU plus 1000 OU per started KiB of payload. */
export function deployBaseOu(payloadChars: number): bigint {
  return 200_000n + BigInt(Math.ceil(payloadChars / 1024)) * 1000n;
}

export function parseDeployOu(value: unknown): bigint | null {
  const ou = baseUnits(value);
  if (ou == null || ou < MIN_OU || ou > DEPLOY_MAX_OU) return null;
  return ou;
}
