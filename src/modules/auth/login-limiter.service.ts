import { HttpException, Injectable } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';

@Injectable()
export class LoginLimiter {
  private readonly key = randomBytes(32);
  private readonly buckets = new Map<string,{ count: number; until: number }>();
  private keys(ip: string, username: string) {
    return ([['ip:'+ip,30], ['user:'+username.toLowerCase(),10]] as const).map(([value,max]) => ({ key: createHmac('sha256',this.key).update(value).digest('hex'), max }));
  }
  // Single-process bounded limiter. Production multi-replica requires shared limiter / gateway.
  check(ip: string, username: string): void {
    const now = Date.now();
    for (const [key,entry] of this.buckets) if (entry.until <= now) this.buckets.delete(key);
    for (const { key,max } of this.keys(ip,username)) {
      const entry = this.buckets.get(key);
      if (entry && entry.count >= max) throw new HttpException('Rate limited',429);
      if (!entry && this.buckets.size >= 10000) throw new HttpException('Rate limited',429);
      this.buckets.set(key, entry ? { ...entry,count:entry.count+1 } : {count:1,until:now+15*60_000});
    }
  }
  /** Give back the attempt taken by `check`, so only failures consume the budget. Earlier failures stay counted. */
  succeeded(ip: string, username: string): void {
    for (const { key } of this.keys(ip,username)) {
      const entry = this.buckets.get(key);
      if (!entry) continue;
      if (entry.count <= 1) this.buckets.delete(key);
      else this.buckets.set(key,{ ...entry,count:entry.count-1 });
    }
  }
}
