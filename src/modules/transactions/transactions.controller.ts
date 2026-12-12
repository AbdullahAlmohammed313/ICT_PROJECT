import { Body,Controller,Get,Header,Param,ParseUUIDPipe,Post,Query } from '@nestjs/common';
import { CurrentStaff,RequirePermission,SessionOnly } from '../../common/auth/access.decorators.js';
import type { StaffPrincipal } from '../../common/auth/principal.js';
import { success } from '../../common/http/api-response.js';
import { PageQueryDto } from '../../common/http/page-query.dto.js';
import { AssigneeQueryDto } from './dto/assignee-query.dto.js';
import { TransactionQueryDto } from './dto/transaction-query.dto.js';
import { CreateTransactionDto } from './dto/create-transaction.dto.js';
import { TransactionReadService } from './transaction-read.service.js';
import { TransactionCreateService } from './transaction-create.service.js';
import { TransactionOptionsService } from './transaction-options.service.js';
@Controller('transactions')
export class TransactionsController{
  constructor(private readonly reads:TransactionReadService,private readonly writes:TransactionCreateService,private readonly options:TransactionOptionsService){}
  @RequirePermission('transaction.view') @Get() list(@CurrentStaff() actor:StaffPrincipal,@Query() q:TransactionQueryDto){return this.reads.list(actor,q)}
  @RequirePermission('transaction.view') @Get('inbox') inbox(@CurrentStaff() actor:StaffPrincipal,@Query() q:TransactionQueryDto){return this.reads.list(actor,q,'inbox')}
  @RequirePermission('transaction.view') @Get('mine') mine(@CurrentStaff() actor:StaffPrincipal,@Query() q:TransactionQueryDto){return this.reads.list(actor,q,'mine')}
  @RequirePermission('transaction.create') @Get('options/assignees') assignees(@CurrentStaff() actor:StaffPrincipal,@Query() q:AssigneeQueryDto){return this.options.assignees(actor,q)}
  @SessionOnly() @Get('options/types') types(@CurrentStaff() actor:StaffPrincipal,@Query() q:PageQueryDto){return this.options.types(actor,q)}
  @SessionOnly() @Get('options/departments') departments(@CurrentStaff() actor:StaffPrincipal,@Query() q:PageQueryDto){return this.options.departments(actor,q)}
  @RequirePermission('transaction.view') @Get(':id') async get(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.reads.get(actor,id))}
  @RequirePermission('transaction.create') @Post() @Header('Cache-Control','no-store') async create(@CurrentStaff() actor:StaffPrincipal,@Body() dto:CreateTransactionDto){return success(await this.writes.create(actor,dto),'تم تسجيل المعاملة بنجاح.')}
}
