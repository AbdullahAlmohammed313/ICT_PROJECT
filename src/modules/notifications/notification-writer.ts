import { sql } from 'drizzle-orm';
import type { AdminTx } from '../../common/auth/admin-transaction.js';
import { notifications } from '../../database/schema/index.js';
export async function createTransactionNotification(tx:AdminTx,input:{recipientUserId:string|null|undefined;type:string;transactionId:string;eventId:number;trackingNo:string}){
  if(!input.recipientUserId)return;
  const dedupeKey=input.type+':'+input.eventId+':'+input.recipientUserId;
  const inserted=await tx.insert(notifications).values({recipientUserId:input.recipientUserId,type:input.type,transactionId:input.transactionId,eventId:input.eventId,dedupeKey,payload:{trackingNo:input.trackingNo}}).onConflictDoNothing({target:notifications.dedupeKey}).returning({id:notifications.id});
  if(inserted.length)await tx.execute(sql`select pg_notify('masar_staff_updates', ${input.recipientUserId})`);
}
export async function createStaffNotification(tx:AdminTx,recipientUserId:string,type:'admin.placement_changed'|'admin.permissions_changed'|'security.password_reset'){
 await tx.insert(notifications).values({recipientUserId,type,payload:{}});
 await tx.execute(sql`select pg_notify('masar_staff_updates', ${recipientUserId})`);
}
