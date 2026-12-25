import type { TtlKey } from "./ttl-key";
import { type Change, type Entry, liveEntry, ttlRules } from "./ttl-rules";

export class MemoryKvStore {
  private readonly entries = new Map<TtlKey, Entry>();

  private live(key: TtlKey): Entry | null {
    const entry = liveEntry(this.entries.get(key), Date.now());
    if (!entry) this.entries.delete(key);
    return entry;
  }

  transact(key: TtlKey, change: Change): string | null {
    const { next, value } = change(this.live(key), Date.now());
    if (next === null) this.entries.delete(key);
    else if (next !== "keep") this.entries.set(key, next);
    return value;
  }

  get(key: TtlKey): string | null {
    return this.transact(key, ttlRules.get);
  }

  set(key: TtlKey, value: string, ttlSec?: number): void {
    this.transact(key, ttlRules.set(value, ttlSec));
  }

  delete(key: TtlKey): void {
    this.entries.delete(key);
  }

  keys(prefix: string): TtlKey[] {
    return [...this.entries.keys()].filter((k) => k.startsWith(prefix) && this.live(k) !== null);
  }

  ttl(key: TtlKey): number {
    const entry = this.live(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.ceil((entry.expiresAt - Date.now()) / 1000);
  }
}
