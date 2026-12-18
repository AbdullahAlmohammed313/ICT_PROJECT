import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../database/database.module.js';
import { DirectorateController } from './directorate.controller.js';
import { DirectorateService } from './directorate.service.js';
import { DepartmentController } from './department.controller.js';
import { DepartmentService } from './department.service.js';
@Module({imports:[DatabaseModule],controllers:[DirectorateController,DepartmentController],providers:[DirectorateService,DepartmentService]})
export class OrganizationModule {}
