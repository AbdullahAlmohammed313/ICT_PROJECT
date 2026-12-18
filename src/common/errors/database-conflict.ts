import { ApiException } from './api-exception.js';
export function databaseConflict(error:unknown):never{
  const e=error as {code?:string;cause?:{code?:string}};
  switch(e?.cause?.code??e?.code){
    case '23505':throw new ApiException('DUPLICATE_RECORD');
    case '23503':case '23001':case '23514':throw new ApiException('RELATED_RECORD_CONFLICT');
    default:throw error;
  }
}
