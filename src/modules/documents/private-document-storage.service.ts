import { Injectable,PayloadTooLargeException,UnsupportedMediaTypeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash,randomUUID } from 'node:crypto';
import { writeFile,unlink,realpath,stat,open } from 'node:fs/promises';
import { isAbsolute,join,relative,basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ApiException } from '../../common/errors/api-exception.js';
const execute=promisify(execFile);
export const MAX_UPLOAD_BYTES=5*1024*1024;
export type IncomingFile={buffer:Buffer;originalname:string;size:number};
export type StoredFile={key:string;mimeType:string;sizeBytes:number;sha256:string;originalFilename:string};
const within=(parent:string,child:string)=>{const r=relative(parent,child);return r===''||(!r.startsWith('..')&&!isAbsolute(r))};
function detect(b:Buffer){
  if(b.subarray(0,5).toString('ascii')==='%PDF-'&&b.subarray(Math.max(0,b.length-1024)).includes(Buffer.from('%%EOF')))return 'application/pdf';
  if(b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255&&b[b.length-2]===255&&b[b.length-1]===217)return 'image/jpeg';
  if(b.length>=20&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&b.subarray(b.length-12,b.length-8).equals(Buffer.from([0,0,0,0]))&&b.subarray(b.length-8,b.length-4).toString()==='IEND')return 'image/png';
  throw new UnsupportedMediaTypeException();
}
@Injectable()
export class PrivateDocumentStorageService{
  private scans=0;
  constructor(private readonly config:ConfigService){}
  private async root(){
    const value=this.config.get<string>('PRIVATE_DOCUMENT_DIR')?.trim();
    if(!value||!isAbsolute(value))throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE');
    try{
      const root=await realpath(value),repo=await realpath(process.cwd());
      if(within(repo,root)||within(root,repo)||!(await stat(root)).isDirectory())throw new Error();
      return root;
    }catch{throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE')}
  }
  async store(file:IncomingFile):Promise<StoredFile>{
    if(!file?.buffer?.length||file.buffer.length!==file.size)throw new UnsupportedMediaTypeException();
    if(file.size>MAX_UPLOAD_BYTES)throw new PayloadTooLargeException();
    const mimeType=detect(file.buffer),root=await this.root();
    const scanner=this.config.get<string>('DOCUMENT_CLAMSCAN_PATH')?.trim();
    if(!scanner||!isAbsolute(scanner))throw new ApiException('DOCUMENT_SCAN_UNAVAILABLE');
    const key=randomUUID(),target=join(root,key);
    let created=false;
    try{
      await writeFile(target,file.buffer,{flag:'wx',mode:0o600});created=true;
      if(this.scans>=2)throw new ApiException('DOCUMENT_SCAN_UNAVAILABLE');
      this.scans++;
      try{await execute(scanner,['--no-summary','--alert-encrypted=yes','--alert-exceeds-max=yes','--',target],{shell:false,timeout:30000,maxBuffer:16384,windowsHide:true})}
      catch(e){if((e as {code?:number}).code===1)throw new ApiException('DOCUMENT_SCAN_BLOCKED');throw new ApiException('DOCUMENT_SCAN_UNAVAILABLE')}
      finally{this.scans--}
      const sha256=createHash('sha256').update(file.buffer).digest('hex');
      if(createHash('sha256').update(await this.read(key)).digest('hex')!==sha256)throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE');
      const originalFilename=Array.from(basename(file.originalname.replace(/\\/g,'/'))).filter(char=>{const code=char.charCodeAt(0);return code>=32&&code!==127}).join('').slice(0,200)||'document';
      return {key,mimeType,sizeBytes:file.size,sha256,originalFilename};
    }catch(e){if(created)await unlink(target).catch(()=>{});if(e instanceof ApiException)throw e;throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE')}
  }
  async discard(key:string){if(!/^[a-f0-9-]{36}$/.test(key))return;try{await unlink(join(await this.root(),key))}catch{/* orphan reconciliation is a deployment task */}}
  async read(key:string){
    if(!/^[a-f0-9-]{36}$/.test(key))throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE');
    try{
      const root=await this.root(),target=join(root,key),actual=await realpath(target);
      if(actual!==target)throw new Error();
      const handle=await open(actual,'r');
      try{
        const info=await handle.stat();
        if(!info.isFile()||info.size<1||info.size>MAX_UPLOAD_BYTES||await realpath(target)!==target)throw new Error();
        const bytes=Buffer.alloc(info.size);
        let offset=0;
        while(offset<bytes.length){const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);if(!bytesRead)throw new Error();offset+=bytesRead}
        if((await handle.stat()).size!==info.size)throw new Error();
        return bytes;
      }finally{await handle.close()}
    }
    catch{throw new ApiException('DOCUMENT_STORAGE_UNAVAILABLE')}
  }
}
