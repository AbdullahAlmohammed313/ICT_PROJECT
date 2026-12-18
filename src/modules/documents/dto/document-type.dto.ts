import { Transform } from 'class-transformer';
import { IsString, Length, ValidateIf, MaxLength, IsArray, ArrayMinSize, ArrayMaxSize, ArrayUnique, IsIn, IsInt, Min, Max, IsBoolean } from 'class-validator';
export class CreateDocumentTypeDto {
  @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name!: string;
  @ValidateIf((_o,v)=>v!==null) @IsString() @MaxLength(2000)
  description!: string|null;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsIn(['application/pdf','image/jpeg','image/png'],{each:true})
  allowedMimeTypes!: string[];
  @IsInt() @Min(1) @Max(104857600)
  maxSizeBytes!: number;
  @IsBoolean()
  isActive!: boolean;
}
export class UpdateDocumentTypeDto {
  @ValidateIf((_o,v)=>v!==undefined) @Transform(({value})=>typeof value==='string'?value.trim():value) @IsString() @Length(1,200)
  name?: string;
  @ValidateIf((_o,v)=>v!==undefined&&v!==null) @IsString() @MaxLength(2000)
  description?: string|null;
  @ValidateIf((_o,v)=>v!==undefined) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(3) @ArrayUnique() @IsIn(['application/pdf','image/jpeg','image/png'],{each:true})
  allowedMimeTypes?: string[];
  @ValidateIf((_o,v)=>v!==undefined) @IsInt() @Min(1) @Max(104857600)
  maxSizeBytes?: number;
  @ValidateIf((_o,v)=>v!==undefined) @IsBoolean()
  isActive?: boolean;
}
