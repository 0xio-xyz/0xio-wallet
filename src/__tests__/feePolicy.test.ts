import { describe, expect, it } from 'vitest';
import {
  FEE_FLOORS,
  MAX_FEE_RAW,
  feeAllowed,
  feeFloorFor,
  feeOpType,
  parseFeeQuote,
  parseOu,
  reviewedFeeError,
  siteFeeOu,
  siteTxFeeOp,
  validFeeQuote,
} from 'src/utils/octra/feePolicy';

const quote = { minimum: '1000', recommended: '3000', fast: '5000' };

describe('one fee policy', () => {
  it('names the op the node quotes for a send', () => {
    expect(feeOpType(false, false)).toBe('standard');
    expect(feeOpType(false, true)).toBe('call');
    expect(feeOpType(true, false)).toBe('stealth');
  });

  it('quotes a site write at its own op', () => {
    expect(siteTxFeeOp('circle_call')).toBe('circle_call');
    expect(siteTxFeeOp('call')).toBe('call');
    expect(siteTxFeeOp('standard')).toBe('standard');
    expect(siteTxFeeOp(undefined)).toBe('standard');
  });

  it('keeps the webcli floors and the fee limit', () => {
    expect(FEE_FLOORS).toEqual({
      key_switch: 5000,
      encrypt: 5000,
      decrypt: 5000,
      stealth: 5000,
      claim: 3000,
    });
    expect(feeFloorFor('standard')).toBe(0);
    expect(feeAllowed('key_switch', 4999)).toBe(false);
    expect(feeAllowed('key_switch', 5000)).toBe(true);
    expect(feeAllowed('standard', MAX_FEE_RAW + 1)).toBe(false);
  });

  it('lifts a quote to the op floor and refuses an invalid one', () => {
    expect(parseFeeQuote(quote, 'key_switch')).toEqual({
      minimum: '5000',
      recommended: '5000',
      fast: '5000',
    });
    expect(parseFeeQuote({ minimum: '1000', recommended: '900' })).toBeNull();
    expect(validFeeQuote({ base_fee: '2000', minimum: '1000' })).toEqual({
      minimum: '1000',
      recommended: '2000',
    });
  });

  it('keeps a valid site fee the node takes, else the live recommendation', () => {
    expect(siteFeeOu('5000', quote)).toBe(5000n);
    expect(siteFeeOu('999', quote)).toBe(3000n);
    expect(siteFeeOu(undefined, quote)).toBe(3000n);
    expect(siteFeeOu('5000', null)).toBeNull();
  });

  it('signs the reviewed fee unless the live minimum rose above it', () => {
    expect(reviewedFeeError(3000n, quote)).toBeNull();
    expect(reviewedFeeError(999n, quote)).toBe('The network fee changed. Review again.');
    expect(reviewedFeeError(3000n, null)).toBe('Network fee unavailable. Try again.');
  });

  it('reads a fee in OU only inside the limit', () => {
    expect(parseOu('1000')).toBe(1000n);
    expect(parseOu('0')).toBeNull();
    expect(parseOu('10000001')).toBeNull();
  });
});
