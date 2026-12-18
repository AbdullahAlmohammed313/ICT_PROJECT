import { HttpException, Injectable } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';

@Injectable()
export class LoginLimiter {
  private readonly key = randomBytes(32);
  private readonly buckets = new Map<string,{ count: number; until: number }>();
  // Single-process bounded limiter. Production multi-replica requires shared limiter / gateway.
  check(ip: string, username: string): void {
    const now = Date.now();
    for (const [key,entry] of this.buckets) if (entry.until <= now) this.buckets.delete(key);
    const keys = [['ip:'+ip,30], ['user:'+username.toLowerCase(),10]] as const;
    for (const [value,max] of keys) {
      const key = createHmac('sha256',this.key).update(value).digest('hex');
      const entry = this.buckets.get(key);
      if (entry && entry.count >= max) throw new HttpException('Rate limited',429);
      if (!entry && this.buckets.size >= 10000) throw new HttpException('Rate limited',429);
      this.buckets.set(key, entry ? { ...entry,count:entry.count+1 } : {count:1,until:now+15*60_000});
    }
  }
}
