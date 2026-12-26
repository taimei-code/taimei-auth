import { DurableObject } from "cloudflare:workers";
import {
  type Change,
  type Entry,
  liveEntry,
  type Step,
  ttlRules,
  type WindowFrom,
} from "./ttl-rules";

const ENTRY = "e";

export class KvStore<Env = unknown> extends DurableObject<Env> {
  private async commit({ next, value }: Step): Promise<string | null> {
    if (next === null) await this.ctx.storage.deleteAll();
    else if (next !== "keep") {
      await this.ctx.storage.put<Entry>(ENTRY, next);
      if (next.expiresAt === null) await this.ctx.storage.deleteAlarm();
      else await this.ctx.storage.setAlarm(next.expiresAt);
    }
    return value;
  }

  private async transact(change: Change): Promise<string | null> {
    return this.commit(change(await this.ctx.storage.get<Entry>(ENTRY), Date.now()));
  }

  async get(): Promise<string | null> {
    return this.transact(ttlRules.get);
  }

  async set(value: string, ttlSec?: number): Promise<void> {
    await this.commit(ttlRules.set(value, ttlSec)(null, Date.now()));
  }

  async delete(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }

  async getAndDelete(): Promise<string | null> {
    return this.transact(ttlRules.getAndDelete);
  }

  async writeSession(value: string, ttlSec?: number): Promise<void> {
    await this.transact(ttlRules.writeSession(value, ttlSec));
  }

  async endSession(): Promise<void> {
    await this.commit(ttlRules.endSession(null, Date.now()));
  }

  async mergeSessionIndex(value: string): Promise<void> {
    await this.transact(ttlRules.mergeSessionIndex(value));
  }

  async incrementWindow(windowSec: number, windowFrom: WindowFrom): Promise<number> {
    return Number(await this.transact(ttlRules.incrementWindow(windowSec, windowFrom)));
  }

  async alarm(): Promise<void> {
    const entry = liveEntry(await this.ctx.storage.get<Entry>(ENTRY), Date.now());
    if (!entry) return this.delete();
    if (entry.expiresAt !== null) await this.ctx.storage.setAlarm(entry.expiresAt);
  }
}
