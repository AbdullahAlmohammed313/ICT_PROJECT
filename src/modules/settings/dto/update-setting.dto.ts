import { IsInt,Max,Min } from 'class-validator';
export class UpdateSettingDto{
  @IsInt() @Min(1) @Max(1000000) value!:number;
}
