/** Cache API en memoria para tests (jsdom no la trae). Solo lo que usa la app. */
export class FakeCacheStorage {
  readonly stores = new Map<string, Map<string, Response>>();

  async open(name: string) {
    let store = this.stores.get(name);
    if (!store) {
      store = new Map();
      this.stores.set(name, store);
    }
    const entries = store;
    const key = (input: RequestInfo | URL) => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return {
      match: async (input: RequestInfo | URL) => entries.get(key(input))?.clone(),
      put: async (input: RequestInfo | URL, response: Response) => {
        entries.set(key(input), response);
      },
      delete: async (input: RequestInfo | URL) => entries.delete(key(input)),
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
    };
  }

  async has(name: string) {
    return this.stores.has(name);
  }

  async delete(name: string) {
    return this.stores.delete(name);
  }

  async keys() {
    return [...this.stores.keys()];
  }
}
