import assert from 'node:assert/strict';
const table=Uint32Array.from({length:256},(_,byte)=>{let value=byte;for(let i=0;i<8;i++)value=(value>>>1)^((value&1)?0xedb88320:0);return value>>>0});
export function crcUpdate(bytes,seed=0xffffffff) {let value=uint32(seed);for(const byte of asBytes(bytes))value=(value>>>8)^table[(value^byte)&255];return value>>>0}
export const crcFinish=state=>(uint32(state)^0xffffffff)>>>0;
export const crc32=bytes=>crcFinish(crcUpdate(bytes));
export function uint32(value) {assert.ok(Number.isInteger(value)&&value>=0&&value<=0xffffffff,'field must be uint32');return value}
export function asBytes(value) {assert.ok(value instanceof Uint8Array,'expected Buffer or Uint8Array');return Buffer.from(value.buffer,value.byteOffset,value.byteLength)}
export function u32(value) {const bytes=Buffer.alloc(4);bytes.writeUInt32LE(uint32(value));return bytes}
export function readU32(data,offset=0) {data=asBytes(data);assert.ok(Number.isInteger(offset)&&offset>=0&&offset+4<=data.length,'uint32 truncated or invalid offset');return data.readUInt32LE(offset)}
const layouts={run:{magic:0x464d524e,fields:['version','addr','size'],platform:true},upgrade:{magic:0x464d5550,fields:['addr','size','crc','version','dat_size','dat_crc','dat_type','type_arg'],platform:true},diff:{magic:0x464d4446,fields:['src_addr','src_size','src_crc','src_version','dst_addr','dst_size','dst_crc','dst_version','dat_size','dat_crc'],platform:true},encrypt:{magic:0x464d4554,fields:['src_size','dat_size','dat_crc','dat_crypto']}};
export function layout(kind) {const desc=layouts[kind];assert.ok(desc,'unknown firmware kind');return {magic:desc.magic,fixedSize:12+desc.fields.length*4+(desc.platform?20:0)}}
function cstring(value,field) {assert.equal(typeof value,'string',`${field} must be a string`);assert.ok(!value.includes('\0'),`${field} cannot contain NUL`);return Buffer.from(value+'\0')}
export function encodeHeader(kind,info) {
 const desc=layouts[kind];assert.ok(desc&&info,'unknown firmware kind or missing info');const parts=desc.fields.map(field=>u32(info[field]));
 if(desc.platform) {const identifier=cstring(info.identifier,'identifier');assert.ok(identifier.length<=16,'identifier exceeds 15 bytes');const padded=Buffer.alloc(16);identifier.copy(padded);const platform=cstring(info.platform,'platform');parts.push(padded,u32(platform.length),platform)}
 const body=Buffer.concat(parts);return Buffer.concat([u32(desc.magic),u32(crc32(body)),u32(12+body.length),body]);
}
export function decodeHeader(data,offset=0) {
 data=asBytes(data);const flag=readU32(data,offset),entry=Object.entries(layouts).find(([,desc])=>desc.magic===flag);assert.ok(entry,'unknown firmware magic');const [kind,desc]=entry,size=readU32(data,offset+8),fixed=layout(kind).fixedSize;
 assert.ok(size>=fixed&&size<=data.length-offset,'header truncated or too small');assert.equal(crc32(data.subarray(offset+12,offset+size)),readU32(data,offset+4),'header CRC mismatch');
 const result={kind,magic:{flag,size,crc32:readU32(data,offset+4)}};let cursor=offset+12;
 for(const field of desc.fields) {result[field]=readU32(data,cursor);cursor+=4}
 if(desc.platform) {
  const identifier=data.subarray(cursor,cursor+16),term=identifier.indexOf(0);assert.ok(term>=0,'identifier missing NUL');result.identifier=identifier.subarray(0,term).toString();
  const count=readU32(data,cursor+16);assert.ok(count>=1&&size===fixed+count,'platform/header lengths differ');const platform=data.subarray(cursor+20,offset+size);assert.ok(platform.at(-1)===0&&!platform.subarray(0,-1).includes(0),'invalid platform NUL');result.platform=platform.subarray(0,-1).toString();result.platform_len=count;
 } else assert.equal(size,fixed,'outer header has extra bytes');
 return result;
}
export function encodeProduct(values) {
 assert.ok(values&&typeof values==='object'&&!Array.isArray(values),'product values must be an object');const parts=[];
 for(const key of Object.keys(values).sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b)))) {assert.ok(key.length&&!/[=\0]/.test(key),'invalid product key');assert.equal(typeof values[key],'string','product value must be a string');assert.ok(!values[key].includes('\0'),'invalid product value');parts.push(Buffer.from(key+'='+values[key]+'\0'))}
 const data=Buffer.concat(parts);return Buffer.concat([u32(0x50524454),u32(crc32(data)),u32(data.length),data]);
}
export function decodeProduct(data,offset=0) {
 data=asBytes(data);assert.equal(readU32(data,offset),0x50524454,'invalid product magic');const size=readU32(data,offset+8);assert.ok(size<=data.length-offset-12,'product truncated');const bytes=data.subarray(offset+12,offset+12+size);assert.equal(crc32(bytes),readU32(data,offset+4),'product CRC mismatch');const entries=[],keys=new Set();
 for(let cursor=0;cursor<bytes.length;) {const end=bytes.indexOf(0,cursor);assert.ok(end>=0,'product entry missing NUL');const text=bytes.subarray(cursor,end).toString(),equal=text.indexOf('=');assert.ok(equal>0,'invalid product entry');const key=text.slice(0,equal);assert.ok(!keys.has(key),'duplicate product key');keys.add(key);entries.push([key,text.slice(equal+1)]);cursor=end+1}
 return Object.fromEntries(entries);
}
