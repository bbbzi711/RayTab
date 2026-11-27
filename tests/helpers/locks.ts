import { vi } from 'vitest';

// Test only: production code always delegates ownership and lifetime to Web Locks.
export function createTestLockManager() {
  const lastRequest = new Map<string, Promise<void>>();
  return {
    request: vi.fn(
      async <T>(
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => T | PromiseLike<T>,
      ): Promise<T> => {
        if (options.mode !== 'exclusive')
          throw new Error('This test fixture only models exclusive requests');
        const previous = lastRequest.get(name);
        if (previous && options.ifAvailable) return await callback(null);
        let release!: () => void;
        const finished = new Promise<void>((resolve) => {
          release = resolve;
        });
        lastRequest.set(name, finished);
        if (previous) await previous;
        try {
          return await callback({ name, mode: 'exclusive' });
        } finally {
          if (lastRequest.get(name) === finished) lastRequest.delete(name);
          release();
        }
      },
    ),
  };
}
