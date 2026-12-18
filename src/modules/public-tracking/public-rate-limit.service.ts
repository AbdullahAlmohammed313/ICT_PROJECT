import { Injectable,HttpException } from '@nestjs/common';
// Bounded in-process protection for a single API instance. Production ingress
// must additionally rate-limit the public route across replicas.
@Injectable()
export class PublicRateLimitService{
  private readonly buckets=new Map<string,{count:number;until:number}>();
  private global={count:0,until:0};
  check(ip:string){
    const now=Date.now();
    if(now>=this.global.until)this.global={count:0,until:now+60000};
    if(++this.global.count>600)throw new HttpException('TOO_MANY_REQUESTS',429);
    let b=this.buckets.get(ip);
    if(!b||now>=b.until){
      if(this.buckets.size>=10000){for(const [key,value] of this.buckets)if(value.until<=now)this.buckets.delete(key)}
      if(!b&&this.buckets.size>=10000)throw new HttpException('TOO_MANY_REQUESTS',429);
      b={count:0,until:now+60000};this.buckets.set(ip,b);
    }
    if(++b.count>60)throw new HttpException('TOO_MANY_REQUESTS',429);
  }
}
