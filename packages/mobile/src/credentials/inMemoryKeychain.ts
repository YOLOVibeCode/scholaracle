import type { IKeychain } from './portalLoginStore';

export interface IInMemoryKeychain extends IKeychain {
  keys(): string[];
}

export function createInMemoryKeychain(initial?: Record<string, string>): IInMemoryKeychain {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    get: async (key): Promise<string | null> => map.get(key) ?? null,
    set: async (key, value): Promise<void> => {
      map.set(key, value);
    },
    remove: async (key): Promise<void> => {
      map.delete(key);
    },
    keys: () => [...map.keys()],
  };
}
