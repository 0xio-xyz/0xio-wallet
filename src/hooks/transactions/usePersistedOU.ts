import { useCallback, useMemo, useState } from 'react';

const STORAGE_PREFIX = '0xio_ou_';

export type FeeMode = 'slow' | 'normal' | 'fast' | 'custom';

type Fees = { minimum: string; recommended: string; fast?: string };

const read = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};

/**
 * A fee choice kept per key: a preset tracks the live quote, a typed Custom value is frozen.
 * Without a live quote a saved preset resolves to nothing, never to a guessed fee.
 */
export function usePersistedOU(
  key: string,
  fees?: Fees | null
): { ou: string | null; custom: boolean; setOU: (value: string, mode?: FeeMode) => void } {
  const storageKey = `${STORAGE_PREFIX}${key}`;
  const [stored, setStored] = useState<string>(() => read(storageKey));
  const [lastKey, setLastKey] = useState(storageKey);
  if (lastKey !== storageKey) {
    setLastKey(storageKey);
    setStored(read(storageKey));
  }

  const resolved = useMemo(() => {
    if (stored === 'slow') return fees?.minimum ?? null;
    if (stored === 'fast') return fees?.fast ?? fees?.recommended ?? null;
    if (stored === '' || stored === 'normal') return fees?.recommended ?? null;
    return /^\d+$/.test(stored) ? stored : null;
  }, [stored, fees]);

  const setOU = useCallback(
    (value: string, mode?: FeeMode) => {
      const next = mode && mode !== 'custom' ? mode : value;
      setStored(next);
      try {
        if (next === '' || next === 'normal') localStorage.removeItem(storageKey);
        else localStorage.setItem(storageKey, next);
      } catch {}
    },
    [storageKey]
  );

  return { ou: resolved, custom: /^\d+$/.test(stored), setOU };
}
