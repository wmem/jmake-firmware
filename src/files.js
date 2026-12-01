import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {crc32,decodeProduct,encodeProduct} from './format.js';
import {compressLz4,decompressLz4,maxDistance} from './lz4.js';
import {diffBsdiff,patchBsdiff} from './bsdiff.js';
import {fillRunImage,makeUpgradeImage,makeDiffImage,addHeaderImage,inspectBytes,locateRun} from './images.js';
export async function atomicWrite(filename,bytes,{signal,onStage}={}) {
 signal?.throwIfAborted();const directory=path.dirname(filename),prefix='.jmake-firmware-'+createHash('sha256').update(filename).digest('hex').slice(0,16)+'-';await fs.mkdir(directory,{recursive:true});
 // All writers hold the Core project lock. Remove only this destination's
 // abandoned temporary files, never another output's or the published file.
 for(const name of await fs.readdir(directory))if(name.startsWith(prefix)&&name.endsWith('.tmp'))await fs.rm(path.join(directory,name),{force:true});
 const temporary=path.join(directory,prefix+randomUUID()+'.tmp');
 try {await onStage?.('beforeWrite',{filename,temporary});signal?.throwIfAborted();await fs.writeFile(temporary,bytes,{flag:'wx'});await onStage?.('afterWrite',{filename,temporary});signal?.throwIfAborted();const actual=await fs.readFile(temporary);if(!actual.equals(bytes))throw new Error('temporary artifact differs from validated bytes');await onStage?.('beforePublish',{filename,temporary});signal?.throwIfAborted();await fs.rename(temporary,filename);await onStage?.('afterPublish',{filename,temporary})}
 finally {await fs.rm(temporary,{force:true})}
}
export async function perform(operation,config,runtime={}) {
 const options={...config.options,...config},read=key=>fs.readFile(config[key]);let bytes,result;
 if(operation==='app') {bytes=fillRunImage(await read('input'),config.info,options);result=inspectBytes(bytes,options)}
 else if(operation==='upgrade') {bytes=makeUpgradeImage(await read('input'),options);result=inspectBytes(bytes,options)}
 else if(operation==='diff') {const old=await read('old'),data=await read('new'),offsets={old:config.oldOptions??config.options?.old,new:config.newOptions??config.options?.new};bytes=makeDiffImage(old,data,{...options,...offsets});result=inspectBytes(bytes,{baseline:old,...offsets})}
 else if(operation==='header') {bytes=addHeaderImage(await read('input'),config.info,options);result=inspectBytes(bytes,options)}
 else if(operation==='product') {bytes=encodeProduct(config.values);result={kind:'product',values:decodeProduct(bytes)}}
 else if(operation==='compress') {const data=await read('input'),limit=maxDistance(options.maxDistance);bytes=compressLz4(data,limit);if(!decompressLz4(bytes,data.length,limit).equals(data))throw new Error('LZ4 round trip failed');result={kind:'lz4',sourceSize:data.length,sourceCrc:crc32(data),dataCrc:crc32(bytes),typeArg:limit}}
 else if(operation==='bsdiff') {const old=await read('old'),data=await read('new');bytes=diffBsdiff(old,data);if(!patchBsdiff(old,bytes,data.length).equals(data))throw new Error('bsdiff round trip failed');result={kind:'bsdiff',sourceSize:old.length,sourceCrc:crc32(old),targetSize:data.length,targetCrc:crc32(data),dataCrc:crc32(bytes)}}
 else throw new Error(`unknown firmware operation ${operation}`);
 if(typeof config.output!=='string'||!config.output.length)throw new Error('output path required');await runtime.onStage?.('afterValidate',{filename:config.output});await atomicWrite(config.output,bytes,runtime);return {...result,path:config.output,size:bytes.length};
}
