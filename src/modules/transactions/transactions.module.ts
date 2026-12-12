import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { TransactionsController } from './transactions.controller.js';
import { TransactionReadService } from './transaction-read.service.js';
import { TransactionCreateService } from './transaction-create.service.js';
import { TransactionOptionsService } from './transaction-options.service.js';
import { TransactionLifecycleService } from './transaction-lifecycle.service.js';
import { TransactionHistoryService } from './transaction-history.service.js';
import { TransactionReceiptService } from './transaction-receipt.service.js';
@Module({imports:[DatabaseModule],controllers:[TransactionsController],providers:[TransactionReadService,TransactionCreateService,TransactionOptionsService,TransactionLifecycleService,TransactionHistoryService,TransactionReceiptService]})
export class TransactionsModule{}
