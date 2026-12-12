import { Transform } from 'class-transformer';
import { IsIn,IsOptional,IsString,MaxLength } from 'class-validator';
import { communicationChannel,communicationOutcome } from '../../../database/schema/enums.js';
export class CreateCommunicationDto{
  @IsIn(communicationChannel.enumValues) channel!:typeof communicationChannel.enumValues[number];
  @IsIn(communicationOutcome.enumValues) outcome!:typeof communicationOutcome.enumValues[number];
  @IsOptional() @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @MaxLength(1000) note?:string|null;
}
