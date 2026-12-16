'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useAuth } from './use-auth';

type Memory = Map<string, unknown>;
const Context = createContext<Memory | null>(null);

/**
 * Remembers what each screen last showed, for one user in one account and
 * only in memory: it is customer data, so it never reaches the disk.
 */
export function ScreenMemoryProvider({ children }: { children: ReactNode }) {
  const { user, accountId } = useAuth();
  const userId = user?.id;
  const memory = useMemo<Memory | null>(
    () => (userId && accountId ? new Map() : null),
    [userId, accountId]
  );
  return <Context.Provider value={memory}>{children}</Context.Provider>;
}

/**
 * useState whose value is still there when the screen is opened again, so it
 * can paint at once and refresh behind. `known` tells whether it was there.
 */
export function useRememberedState<T>(
  key: string,
  initial: T
): [value: T, setValue: Dispatch<SetStateAction<T>>, known: boolean] {
  const current = useContext(Context);
  // Bound for this mount: after an account change, a screen still showing the
  // previous one must not write into the new one's memory.
  const [memory] = useState(current);
  const [known] = useState(() => memory?.has(key) ?? false);
  const [value, setValue] = useState<T>(() =>
    memory?.has(key) ? (memory.get(key) as T) : initial
  );
  useEffect(() => {
    // Nothing to remember until the screen has changed it.
    if (memory && (value !== initial || memory.has(key))) memory.set(key, value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `initial` is only the starting point
  }, [memory, key, value]);
  return [value, setValue, known];
}
