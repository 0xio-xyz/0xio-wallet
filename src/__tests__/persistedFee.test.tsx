import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePersistedOU } from 'src/hooks/transactions/usePersistedOU';

const quote = { minimum: '1000', recommended: '3000', fast: '5000' };

beforeEach(() => localStorage.clear());

describe('a fee choice kept per key', () => {
  it('tracks the live quote for a preset and freezes a typed custom value', () => {
    const { result, rerender } = renderHook(
      ({ fees }) => usePersistedOU('mainnet:standard', fees),
      {
        initialProps: { fees: quote },
      }
    );
    expect(result.current.ou).toBe('3000');
    expect(result.current.custom).toBe(false);

    act(() => result.current.setOU('5000', 'fast'));
    expect(result.current.ou).toBe('5000');
    rerender({ fees: { ...quote, fast: '6000' } });
    expect(result.current.ou).toBe('6000');

    act(() => result.current.setOU('4200', 'custom'));
    expect(result.current.ou).toBe('4200');
    expect(result.current.custom).toBe(true);
    rerender({ fees: { ...quote, recommended: '9000' } });
    expect(result.current.ou).toBe('4200');
  });

  it('keeps the custom value across a remount and never guesses without a quote', () => {
    const first = renderHook(() => usePersistedOU('mainnet:call', quote));
    act(() => first.result.current.setOU('4200', 'custom'));
    first.unmount();

    const second = renderHook(() => usePersistedOU('mainnet:call', null));
    expect(second.result.current.ou).toBe('4200');
    expect(second.result.current.custom).toBe(true);

    const preset = renderHook(() => usePersistedOU('mainnet:stealth', null));
    expect(preset.result.current.ou).toBeNull();
  });

  it('keeps one key apart from another', () => {
    const a = renderHook(() => usePersistedOU('mainnet:standard', quote));
    act(() => a.result.current.setOU('4200', 'custom'));
    const b = renderHook(() => usePersistedOU('devnet:standard', quote));
    expect(b.result.current.ou).toBe('3000');
    expect(b.result.current.custom).toBe(false);
  });
});
