import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { RbacService } from './rbac.service.js';
import { RbacController } from './rbac.controller.js';
@Module({imports:[DatabaseModule],controllers:[RbacController],providers:[RbacService]})
export class RbacModule {}
