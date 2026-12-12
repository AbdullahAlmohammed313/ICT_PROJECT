import type { AdminTx } from '../../common/auth/admin-transaction.js';
import { notifications } from '../../database/schema/index.js';
export async function createTransactionNotification(tx:AdminTx,input:{recipientUserId:string|null|undefined;type:string;transactionId:string;eventId:number;trackingNo:string}){
  if(!input.recipientUserId)return;
  const dedupeKey=input.type+':'+input.eventId+':'+input.recipientUserId;
  await tx.insert(notifications).values({recipientUserId:input.recipientUserId,type:input.type,transactionId:input.transactionId,eventId:input.eventId,dedupeKey,payload:{trackingNo:input.trackingNo}}).onConflictDoNothing({target:notifications.dedupeKey});
}
