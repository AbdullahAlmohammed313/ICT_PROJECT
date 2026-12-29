import { Injectable,OnModuleInit,OnModuleDestroy,Logger } from '@nestjs/common';
import { Subject } from 'rxjs';
import { DatabaseService } from '../../database/database.service.js';
const MIN_DELAY=1000,MAX_DELAY=30000;
@Injectable()
export class NotificationStreamService implements OnModuleInit,OnModuleDestroy{
 private readonly logger=new Logger(NotificationStreamService.name);
 readonly updates=new Subject<string>();
 private stop?:()=>void;
 private timer?:ReturnType<typeof setTimeout>;
 private destroyed=false;
 private delay=MIN_DELAY;
 constructor(private readonly database:DatabaseService){}
 async onModuleInit(){await this.connect()}
 onModuleDestroy(){this.destroyed=true;clearTimeout(this.timer);this.stop?.();this.updates.complete()}
 private async connect(){
  try{
   const stop=await this.database.listenStaffUpdates(id=>this.updates.next(id),()=>this.retry('Notification listener lost'));
   if(this.destroyed){stop();return}
   this.stop=stop;this.delay=MIN_DELAY;
  }catch{this.retry('Notification listener unavailable')}
 }
 /** Reconnect with exponential backoff (1 s to 30 s). Clients keep refreshing over REST meanwhile. */
 private retry(reason:string){
  if(this.destroyed)return;
  this.logger.warn(reason+'; retrying in '+this.delay/1000+'s');
  clearTimeout(this.timer);
  this.timer=setTimeout(()=>void this.connect(),this.delay);
  this.timer.unref();
  this.delay=Math.min(this.delay*2,MAX_DELAY);
 }
}
