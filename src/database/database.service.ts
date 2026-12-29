import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

@Injectable()
export class DatabaseService implements OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;
  readonly db;

  constructor(config: ConfigService) {
    this.pool = new Pool({ connectionString: config.getOrThrow<string>('DATABASE_URL'), connectionTimeoutMillis: 5000 });
    this.pool.on('error', () => this.logger.warn('Idle database connection failed'));
    this.db = drizzle(this.pool, { schema });
  }

  /** `onLost` fires once if an established listener drops; it does not fire after `release()`. */
  async listenStaffUpdates(onUpdate:(recipient:string)=>void,onLost?:()=>void){
    const client=await this.pool.connect();
    let released=false,listening=false;
    const release=()=>{if(!released){released=true;client.release(true)}};
    const lost=()=>{if(released)return;release();if(listening)onLost?.()};
    client.on('error',lost);client.on('end',lost);
    client.on('notification',message=>{if(message.channel==='masar_staff_updates'&&message.payload)onUpdate(message.payload)});
    try{await client.query('LISTEN masar_staff_updates');listening=true}catch(e){release();throw e}
    return release;
  }
  async ping(): Promise<void> { await this.pool.query('SELECT 1'); }
  async onApplicationShutdown(): Promise<void> { await this.pool.end(); }
}