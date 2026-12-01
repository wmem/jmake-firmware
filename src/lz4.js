// Adapted from x-firmware v0.2.0 (MIT). Standard raw block, no frame header.
import assert from 'node:assert/strict';
import {asBytes,uint32} from './format.js';
export function maxDistance(value=65535) {assert.ok(Number.isInteger(value)&&value>=0&&value<=65535,'maxDistance must be 0..65535');return value}
export function compressLz4(data,limit=65535) {
 data=asBytes(data);limit=maxDistance(limit);const parts=[],dictionary=new Map();let anchor=0,cursor=0;
 const extension=value=>{while(value>=255){parts.push(Buffer.from([255]));value-=255}parts.push(Buffer.from([value]))};
 const sequence=(start,end,distance,length=4)=>{const literals=end-start,match=length-4;parts.push(Buffer.from([(Math.min(literals,15)<<4)|Math.min(match,15)]));if(literals>=15)extension(literals-15);parts.push(data.subarray(start,end));if(distance!==undefined){parts.push(Buffer.from([distance&255,distance>>>8]));if(match>=15)extension(match-15)}};
 while(cursor<=data.length-12) {
  const key=data.readUInt32LE(cursor),previous=dictionary.get(key);dictionary.set(key,cursor);
  if(previous!==undefined&&cursor-previous<=limit) {let count=4;while(cursor+count<data.length-5&&data[previous+count]===data[cursor+count])count++;sequence(anchor,cursor,cursor-previous,count);for(let index=cursor+1;index<cursor+count;index++)dictionary.set(data.readUInt32LE(index),index);cursor+=count;anchor=cursor}else cursor++;
 }
 sequence(anchor,data.length);return Buffer.concat(parts);
}
export function decompressLz4(data,size,limit=65535) {
 data=asBytes(data);uint32(size);limit=maxDistance(limit);assert.ok(data.length>=1,'LZ4 block requires a token');
 const process=output=>{let cursor=0,position=0;const byte=()=>{assert.ok(cursor<data.length,'LZ4 truncated');return data[cursor++]};const length=value=>{if(value===15){let extra;do {extra=byte();value+=extra}while(extra===255)}assert.ok(value<=size,'LZ4 length exceeds output');return value};
  while(cursor<data.length) {const token=byte(),literals=length(token>>>4);assert.ok(cursor+literals<=data.length&&position+literals<=size,'LZ4 literal out of bounds');if(output)data.copy(output,position,cursor,cursor+literals);cursor+=literals;position+=literals;if(cursor===data.length)break;const distance=byte()+byte()*256;assert.ok(distance>0&&distance<=position&&distance<=limit,'LZ4 distance out of bounds');const count=length(token&15)+4;assert.ok(position+count<=size,'LZ4 match out of bounds');if(output)for(let i=0;i<count;i++)output[position+i]=output[position+i-distance];position+=count}
  assert.equal(position,size,'LZ4 output length mismatch');
 };
 process();const output=Buffer.allocUnsafe(size);process(output);return output;
}
