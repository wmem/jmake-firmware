import assert from 'node:assert/strict';
import {asBytes,readU32,crc32,layout,encodeHeader,decodeHeader,decodeProduct} from './format.js';
import {compressLz4,decompressLz4,maxDistance} from './lz4.js';
import {diffBsdiff,patchBsdiff,validateBsdiff} from './bsdiff.js';
export function platformInfo(run={},info={}) {
 const identifier=info.identifier??run.identifier,platform=info.platform??run.platform;
 assert.ok(typeof platform==='string'&&platform.length&&!platform.includes('\0')&&!platform.startsWith(';')&&!platform.endsWith(';')&&!platform.includes(';;'),'platform list must contain nonempty items');assert.ok(typeof identifier==='string'&&Buffer.byteLength(identifier)<=15&&!identifier.includes('\0'),'identifier exceeds 15 bytes or contains NUL');return {identifier,platform};
}
export function locateRun(data,options={},filled=true) {
 data=asBytes(data);const candidates=[];
 if(options.headerOffset!==undefined) {assert.ok(Number.isInteger(options.headerOffset)&&options.headerOffset>=0&&options.headerOffset%1024===0,'run header offset must be 1 KiB aligned');assert.equal(readU32(data,options.headerOffset),layout('run').magic,'specified offset is not a run header');candidates.push(options.headerOffset)}
 else for(let offset=0;offset<=data.length-44;offset+=1024)if(readU32(data,offset)===layout('run').magic)candidates.push(offset);
 assert.equal(candidates.length,1,`expected exactly one run header candidate, found ${candidates.length}`);const offset=candidates[0];assert.ok(offset>=8,'run header overlaps vectors');if(!filled)return {offset};
 const header=decodeHeader(data,offset);assert.ok(header.size===data.length&&header.addr%1024===0&&header.addr+data.length<=0x100000000,'invalid run size or address');const reset=readU32(data,4);assert.ok(reset%2===1&&reset-1>=header.addr&&reset-1<header.addr+header.size,'reset vector is outside run image');return {offset,header};
}
export function fillRunImage(data,info,options={}) {
 data=asBytes(data);const {offset}=locateRun(data,options,false),capacity=options.headerCapacity;assert.ok(Number.isInteger(capacity)&&capacity>=45&&offset+capacity<=data.length,'explicit valid headerCapacity required');const header=encodeHeader('run',{...info,...platformInfo({},info),size:data.length});assert.ok(header.length<=capacity,'run header exceeds reserved capacity');const output=Buffer.from(data);output.fill(0,offset,offset+capacity);header.copy(output,offset);locateRun(output,{headerOffset:offset});return output;
}
export function makeUpgradeImage(data,options={}) {
 data=asBytes(data);const {header:run}=locateRun(data,options),mode=options.compression??'raw';assert.ok(['raw','none','lz4'].includes(mode),'compression must be raw/none/lz4');const limit=mode==='lz4'?maxDistance(options.maxDistance):0,payload=mode==='lz4'?compressLz4(data,limit):data;
 const header={addr:run.addr,size:data.length,crc:crc32(data),version:run.version,dat_size:payload.length,dat_crc:crc32(payload),dat_type:mode==='lz4'?1:0,type_arg:limit,...platformInfo(run,options.info)};
 return Buffer.concat([encodeHeader('upgrade',header),payload]);
}
export function makeDiffImage(old,data,options={}) {
 old=asBytes(old);data=asBytes(data);const {header:source}=locateRun(old,options.old),{header:target}=locateRun(data,options.new),patch=diffBsdiff(old,data);assert.ok(patchBsdiff(old,patch,data.length).equals(data),'bsdiff round trip failed');
 const fields={src_addr:source.addr,src_size:old.length,src_crc:crc32(old),src_version:source.version,dst_addr:target.addr,dst_size:data.length,dst_crc:crc32(data),dst_version:target.version,dat_size:patch.length,dat_crc:crc32(patch),...platformInfo(target,options.info)},inner=Buffer.concat([encodeHeader('diff',fields),patch]),mode=options.compression??'lz4';assert.ok(['raw','none','lz4'].includes(mode),'compression must be raw/none/lz4');
 if(mode!=='lz4')return inner;const packed=compressLz4(inner,maxDistance(options.maxDistance));return Buffer.concat([encodeHeader('encrypt',{src_size:inner.length,dat_size:packed.length,dat_crc:crc32(packed),dat_crypto:0}),packed]);
}
export function addHeaderImage(data,info,options={}) {
 data=asBytes(data);assert.ok(['upgrade','diff','encrypt'].includes(info?.kind),'addHeader supports upgrade/diff/encrypt');const fields={...info,dat_size:data.length,dat_crc:crc32(data)};
 if(info.kind==='upgrade') {
  fields.dat_type??=0;assert.ok(fields.dat_type===0||fields.dat_type===1,'unsupported upgrade algorithm');
  if(fields.dat_type===0) {fields.size=data.length;fields.crc=crc32(data);fields.type_arg=0}
  else {assert.notEqual(fields.type_arg,undefined,'LZ4 requires type_arg');fields.type_arg=maxDistance(fields.type_arg);const restored=decompressLz4(data,fields.size,fields.type_arg);assert.equal(crc32(restored),fields.crc,'restored firmware CRC mismatch')}
 }
 if(info.kind==='encrypt')fields.dat_crypto??=0;
 const output=Buffer.concat([encodeHeader(info.kind,fields),data]);inspectBytes(output,options);return output;
}
export function unwrap(bytes) {
 bytes=asBytes(bytes);const header=decodeHeader(bytes),payload=bytes.subarray(header.magic.size);assert.equal(payload.length,header.dat_size,'payload length mismatch');assert.equal(crc32(payload),header.dat_crc,'payload CRC mismatch');
 if(header.kind!=='encrypt')return bytes;assert.equal(header.dat_crypto,0,'unsupported outer algorithm');const inner=decompressLz4(payload,header.src_size);const kind=decodeHeader(inner).kind;assert.ok(kind==='upgrade'||kind==='diff','invalid nested outer content');return inner;
}
export function applyDiffImage(old,bytes,options={}) {
 old=asBytes(old);bytes=unwrap(bytes);const header=decodeHeader(bytes);assert.equal(header.kind,'diff','not a diff package');const source=locateRun(old,options.old).header;assert.ok(source.addr===header.src_addr&&old.length===header.src_size&&crc32(old)===header.src_crc&&source.version===header.src_version,'diff baseline identity mismatch');
 const restored=patchBsdiff(old,bytes.subarray(header.magic.size),header.dst_size),target=locateRun(restored,options.new).header;assert.ok(target.addr===header.dst_addr&&target.version===header.dst_version&&crc32(restored)===header.dst_crc,'diff restored identity or CRC mismatch');return restored;
}
export function inspectBytes(bytes,options={}) {
 bytes=asBytes(bytes);const flag=readU32(bytes);if(flag===0x50524454)return {kind:'product',size:bytes.length,values:decodeProduct(bytes),crcValid:true};
 if(!['upgrade','diff','encrypt'].some(kind=>layout(kind).magic===flag)){const {offset,header}=locateRun(bytes,options);return {kind:'run',header,headerOffset:offset,size:bytes.length}}
 const header=decodeHeader(bytes),payload=bytes.subarray(header.magic.size);assert.equal(payload.length,header.dat_size,'payload length mismatch');assert.equal(crc32(payload),header.dat_crc,'payload CRC mismatch');const result={kind:header.kind,header,size:bytes.length,payloadCrcValid:true};
 if(header.kind==='encrypt') {const inner=unwrap(bytes);result.inner=inspectBytes(inner,options);assert.ok(['diff','upgrade'].includes(result.inner.kind),'invalid nested outer content')}
 else if(header.kind==='upgrade') {assert.ok(header.dat_type===0||header.dat_type===1,'unsupported upgrade algorithm');if(header.dat_type===0)assert.equal(header.type_arg,0,'RAW type_arg must be zero');const restored=header.dat_type===1?decompressLz4(payload,header.size,header.type_arg):payload;assert.ok(restored.length===header.size&&crc32(restored)===header.crc,'firmware length or CRC mismatch');const run=locateRun(restored,options).header;assert.ok(run.addr===header.addr&&run.version===header.version,'upgrade and APP identities differ');result.restoredCrcValid=true}
 else {validateBsdiff(payload,header.dst_size);if(options.baseline){applyDiffImage(options.baseline,bytes,options);result.restoredCrcValid=true}else result.baselineRequired=true}
 return result;
}
