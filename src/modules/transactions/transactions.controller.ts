import { Body,Controller,Get,Header,HttpCode,Param,ParseUUIDPipe,Post,Query } from '@nestjs/common';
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
import { TransactionLifecycleService } from './transaction-lifecycle.service.js';
import { TransactionReceiptService } from './transaction-receipt.service.js';
import { LifecycleAssigneeQueryDto } from './dto/lifecycle-assignee-query.dto.js';
import { EventQueryDto } from './dto/event-query.dto.js';
import { TransactionHistoryService } from './transaction-history.service.js';
import { CommandDto,AssignCommandDto,TransferCommandDto,RedirectCommandDto,ReasonCommandDto,ReopenCommandDto,NoteCommandDto } from './dto/transaction-command.dto.js';
@Controller('transactions')
export class TransactionsController{
  constructor(private readonly reads:TransactionReadService,private readonly writes:TransactionCreateService,private readonly options:TransactionOptionsService,private readonly lifecycle:TransactionLifecycleService,private readonly history:TransactionHistoryService,private readonly receipts:TransactionReceiptService){}
  @RequirePermission('transaction.view') @Get() list(@CurrentStaff() actor:StaffPrincipal,@Query() q:TransactionQueryDto){return this.reads.list(actor,q)}
  @RequirePermission('transaction.view') @Get('inbox') inbox(@CurrentStaff() actor:StaffPrincipal,@Query() q:TransactionQueryDto){return this.reads.list(actor,q,'inbox')}
  @RequirePermission('transaction.view') @Get('mine') mine(@CurrentStaff() actor:StaffPrincipal,@Query() q:TransactionQueryDto){return this.reads.list(actor,q,'mine')}
  @RequirePermission('transaction.create') @Get('options/assignees') assignees(@CurrentStaff() actor:StaffPrincipal,@Query() q:AssigneeQueryDto){return this.options.assignees(actor,q)}
  @RequirePermission('transaction.view') @Get('options/current-users') currentUsers(@CurrentStaff() actor:StaffPrincipal,@Query() q:PageQueryDto){return this.options.currentUsers(actor,q)}
  @SessionOnly() @Get('options/types') types(@CurrentStaff() actor:StaffPrincipal,@Query() q:PageQueryDto){return this.options.types(actor,q)}
  @SessionOnly() @Get('options/departments') departments(@CurrentStaff() actor:StaffPrincipal,@Query() q:PageQueryDto){return this.options.departments(actor,q)}
  @RequirePermission('transaction.view') @Get(':id') async get(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.reads.get(actor,id))}
  @RequirePermission('transaction.create') @Post() @Header('Cache-Control','no-store') async create(@CurrentStaff() actor:StaffPrincipal,@Body() dto:CreateTransactionDto){return success(await this.writes.create(actor,dto),'تم تسجيل المعاملة بنجاح.')}
  @RequirePermission('transaction.receive') @Post(':id/receive') @HttpCode(200)
  async receive(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CommandDto){return success(await this.lifecycle.run(actor,id,'receive',dto),'تم استلام المعاملة.')}
  @RequirePermission('transaction.assign') @Post(':id/assign') @HttpCode(200)
  async assign(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:AssignCommandDto){return success(await this.lifecycle.run(actor,id,'assign',dto),'تم توجيه المعاملة.')}
  @RequirePermission('transaction.redirect') @Post(':id/redirect') @HttpCode(200)
  async redirect(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:RedirectCommandDto){return success(await this.lifecycle.run(actor,id,'redirect',dto),'تمت إعادة توجيه المعاملة.')}
  @RequirePermission('transaction.transfer') @Post(':id/finish-and-transfer') @HttpCode(200)
  async finishAndTransfer(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:TransferCommandDto){return success(await this.lifecycle.run(actor,id,'finish-and-transfer',dto),'تم إنهاء المرحلة وتحويل المعاملة.')}
  @RequirePermission('transaction.transfer') @Post(':id/return') @HttpCode(200)
  async returnToWindow(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CommandDto){return success(await this.lifecycle.run(actor,id,'return',dto),'تمت إعادة المعاملة للنافذة الواحدة.')}
  @RequirePermission('transaction.change_status') @Post(':id/wait-citizen') @HttpCode(200)
  async waitCitizen(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReasonCommandDto){return success(await this.lifecycle.run(actor,id,'wait-citizen',dto),'تم وضع المعاملة بانتظار المواطن.')}
  @RequirePermission('transaction.change_status') @Post(':id/resume') @HttpCode(200)
  async resume(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CommandDto){return success(await this.lifecycle.run(actor,id,'resume',dto),'تم استئناف المعاملة.')}
  @RequirePermission('transaction.complete') @Post(':id/close') @HttpCode(200)
  async close(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CommandDto){return success(await this.lifecycle.run(actor,id,'close',dto),'تم إنجاز المعاملة.')}
  @RequirePermission('transaction.reject') @Post(':id/reject') @HttpCode(200)
  async reject(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReasonCommandDto){return success(await this.lifecycle.run(actor,id,'reject',dto),'تم رفض المعاملة.')}
  @RequirePermission('transaction.cancel') @Post(':id/cancel') @HttpCode(200)
  async cancel(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReasonCommandDto){return success(await this.lifecycle.run(actor,id,'cancel',dto),'تم إلغاء المعاملة.')}
  @RequirePermission('transaction.reopen') @Post(':id/reopen') @HttpCode(200)
  async reopen(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReopenCommandDto){return success(await this.lifecycle.run(actor,id,'reopen',dto),'تمت إعادة فتح المعاملة.')}
  @RequirePermission('transaction.add_note') @Post(':id/notes') @HttpCode(200)
  async addNote(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:NoteCommandDto){return success(await this.lifecycle.run(actor,id,'notes',dto),'تمت إضافة الملاحظة.')}
  @RequirePermission('transaction.view') @Get(':id/actions') async actions(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.lifecycle.available(actor,id))}
  @RequirePermission('transaction.view') @Get(':id/assignee-options') async assigneeOptions(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:LifecycleAssigneeQueryDto){return success(await this.lifecycle.assignees(actor,id,q.departmentId,q.action))}
  @RequirePermission('transaction.view') @Get(':id/events') events(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:EventQueryDto){return this.history.events(actor,id,q)}
  @RequirePermission('transaction.view') @Get(':id/assignments') assignments(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.history.assignmentList(actor,id,q)}
  @RequirePermission('transaction.view') @Get(':id/time-summary') async time(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string){return success(await this.history.time(actor,id))}
  @RequirePermission('transaction.view') @Get(':id/visits') visits(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Query() q:PageQueryDto){return this.history.visits(actor,id,q)}
  @RequirePermission('access_token.issue') @Post(':id/receipt/reissue') @HttpCode(200) @Header('Cache-Control','no-store')
  async reissue(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:CommandDto){return success(await this.receipts.change(actor,id,dto,true),'تم إصدار وصل جديد وإبطال الرمز السابق.')}
  @RequirePermission('access_token.issue') @Post(':id/tracking/revoke') @HttpCode(200)
  async revoke(@CurrentStaff() actor:StaffPrincipal,@Param('id',ParseUUIDPipe) id:string,@Body() dto:ReasonCommandDto){const result=await this.receipts.change(actor,id,dto,false);return success(result.transaction,'تم إبطال رمز التتبع.')}
}
