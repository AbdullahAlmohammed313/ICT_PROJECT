import { Transform,Type } from 'class-transformer';
import { IsBoolean,IsInt,Max,Min } from 'class-validator';
export class NotificationQueryDto{
  @Type(()=>Number) @IsInt() @Min(1) @Max(1000000) page=1;
  @Type(()=>Number) @IsInt() @Min(1) @Max(100) pageSize=20;
  @Transform(({value})=>value===undefined?false:value==='true'?true:value==='false'?false:value) @IsBoolean() unreadOnly=false;
}
