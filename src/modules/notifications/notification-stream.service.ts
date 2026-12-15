import { Injectable,OnModuleInit,OnModuleDestroy,Logger } from '@nestjs/common';
import { Subject } from 'rxjs';
import { DatabaseService } from '../../database/database.service.js';
@Injectable()
export class NotificationStreamService implements OnModuleInit,OnModuleDestroy{
 private readonly logger=new Logger(NotificationStreamService.name);
 readonly updates=new Subject<string>();
 private stop?:()=>void;
 constructor(private readonly database:DatabaseService){}
 async onModuleInit(){try{this.stop=await this.database.listenStaffUpdates(id=>this.updates.next(id))}catch{this.logger.warn('Notification listener unavailable; reconnect refresh remains active')}}
 onModuleDestroy(){this.stop?.();this.updates.complete()}
}
