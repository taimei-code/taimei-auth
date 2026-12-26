import type { StoredKey } from "./ttl-key";
import { type Change, type Entry, liveEntry, ttlRules } from "./ttl-rules";

export class MemoryKvStore {
  private readonly entries = new Map<StoredKey, Entry>();

  private live(key: StoredKey): Entry | null {
    const entry = liveEntry(this.entries.get(key), Date.now());
    if (!entry) this.entries.delete(key);
    return entry;
  }

  transact(key: StoredKey, change: Change): string | null {
    const { next, value } = change(this.live(key), Date.now());
    if (next === null) this.entries.delete(key);
    else if (next !== "keep") this.entries.set(key, next);
    return value;
  }

  get(key: StoredKey): string | null {
    return this.transact(key, ttlRules.get);
  }

  set(key: StoredKey, value: string, ttlSec?: number): void {
    this.transact(key, ttlRules.set(value, ttlSec));
  }

  delete(key: StoredKey): void {
    this.entries.delete(key);
  }

  keys(prefix: string): StoredKey[] {
    return [...this.entries.keys()].filter((k) => k.startsWith(prefix) && this.live(k) !== null);
  }

  ttl(key: StoredKey): number {
    const entry = this.live(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.ceil((entry.expiresAt - Date.now()) / 1000);
  }
}
