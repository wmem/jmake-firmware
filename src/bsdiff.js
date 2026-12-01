// Matching, scoring and overlap logic: Colin Percival / Matthew Endsley,
// BSD-2-Clause, licenses/bsdiff.txt. JS suffix counting sort follows the MIT
// x-firmware v0.2.0 port. Raw interleaved control/diff/extra, no BSDIFF40 header.
import assert from 'node:assert/strict';
import {asBytes,uint32} from './format.js';
export function offtout(value) {assert.ok(Number.isSafeInteger(value),'bsdiff offset exceeds exact integer range');let number=BigInt(Math.abs(value));const output=Buffer.alloc(8);for(let i=0;i<8;i++){output[i]=Number(number&255n);number>>=8n}if(value<0)output[7]|=128;return output}
export function offtin(data,offset=0) {assert.ok(Number.isInteger(offset)&&offset>=0&&offset+8<=data.length,'bsdiff control truncated');let value=BigInt(data[offset+7]&127);for(let i=6;i>=0;i--)value=value*256n+BigInt(data[offset+i]);assert.ok(value<=BigInt(Number.MAX_SAFE_INTEGER),'bsdiff offset exceeds exact integer range');return Number(value)*(data[offset+7]&128?-1:1)}
function suffixArray(data) {
 const n=data.length;let sa=Array.from({length:n+1},(_,i)=>i),rank=Int32Array.from({length:n+1},(_,i)=>i===n?0:data[i]+1),step=1,maxrank=256;
 const sort=(input,shift)=>{const counts=new Uint32Array(maxrank+1),output=new Array(n+1);for(const position of input)counts[rank[position+shift]??0]++;let next=0;for(let key=0;key<=maxrank;key++){const count=counts[key];counts[key]=next;next+=count}for(const position of input)output[counts[rank[position+shift]??0]++]=position;return output};
 while(n>0) {sa=sort(sort(sa,step),0);const next=new Int32Array(n+1);let group=0;next[sa[0]]=0;for(let i=1;i<sa.length;i++){const a=sa[i-1],b=sa[i];if(rank[a]!==rank[b]||(rank[a+step]??0)!==(rank[b+step]??0))group++;next[b]=group}rank=next;maxrank=group;if(group===n)break;step*=2}
 return sa;
}
function search(sa,old,data,start) {let low=0,high=sa.length-1;const common=position=>{let count=0,limit=Math.min(old.length-position,data.length-start);while(count<limit&&old[position+count]===data[start+count])count++;return [count,limit]};while(high-low>=2){const middle=Math.floor((low+high)/2),[count,limit]=common(sa[middle]);if(count<limit&&old[sa[middle]+count]<data[start+count])low=middle;else high=middle}const [a]=common(sa[low]),[b]=common(sa[high]);return a>b?[a,sa[low]]:[b,sa[high]]}
export function diffBsdiff(old,data) {
 old=asBytes(old);data=asBytes(data);const sa=suffixArray(old),parts=[];let scan=0,length=0,pos=0,lastscan=0,lastpos=0,lastoffset=0;
 const same=(a,b)=>a>=0&&a<old.length&&b>=0&&b<data.length&&old[a]===data[b];
 while(scan<data.length) {let score=0;scan+=length;let scsc=scan;while(scan<data.length){[length,pos]=search(sa,old,data,scan);while(scsc<scan+length){if(same(scsc+lastoffset,scsc))score++;scsc++}if((length===score&&length!==0)||length>score+8)break;if(same(scan+lastoffset,scan))score--;scan++}
  if(length!==score||scan===data.length) {let s=0,sf=0,lenf=0,i=0;while(lastscan+i<scan&&lastpos+i<old.length){if(same(lastpos+i,lastscan+i))s++;i++;if(s*2-i>sf*2-lenf){sf=s;lenf=i}}let lenb=0,sb=0;if(scan<data.length){s=0;i=1;while(scan>=lastscan+i&&pos>=i){if(same(pos-i,scan-i))s++;if(s*2-i>sb*2-lenb){sb=s;lenb=i}i++}}
   if(lastscan+lenf>scan-lenb){const overlap=lastscan+lenf-scan+lenb;let best=0,lens=0;s=0;for(let j=0;j<overlap;j++){if(same(lastpos+lenf-overlap+j,lastscan+lenf-overlap+j))s++;if(same(pos-lenb+j,scan-lenb+j))s--;if(s>best){best=s;lens=j+1}}lenf+=lens-overlap;lenb-=lens}
   const extra=scan-lenb-lastscan-lenf,delta=Buffer.allocUnsafe(lenf);for(let j=0;j<lenf;j++)delta[j]=(data[lastscan+j]-(old[lastpos+j]??0))&255;
   parts.push(offtout(lenf),offtout(extra),offtout(pos-lenb-lastpos-lenf),delta,data.subarray(lastscan+lenf,scan-lenb));lastscan=scan-lenb;lastpos=pos-lenb;lastoffset=pos-scan;
  }
 }
 return Buffer.concat(parts);
}
export function patchBsdiff(old,patch,size) {
 old=asBytes(old);patch=asBytes(patch);validateBsdiff(patch,size);const output=Buffer.allocUnsafe(size);let position=0,cursor=0,oldpos=0;const take=count=>{assert.ok(count>=0&&Number.isSafeInteger(count)&&cursor+count<=patch.length,'bsdiff data truncated');const result=patch.subarray(cursor,cursor+count);cursor+=count;return result};
 while(position<size){const ctrl=take(24),a=offtin(ctrl),b=offtin(ctrl,8),seek=offtin(ctrl,16);assert.ok(a>=0&&b>=0&&a+b<=size-position,'bsdiff output out of bounds');const delta=take(a);for(let i=0;i<a;i++)output[position+i]=(delta[i]+(old[oldpos+i]??0))&255;position+=a;take(b).copy(output,position);position+=b;oldpos+=a+seek;assert.ok(Number.isSafeInteger(oldpos),'bsdiff old offset overflow')}
 assert.equal(cursor,patch.length,'bsdiff trailing data');return output;
}
export function validateBsdiff(patch,size) {
 patch=asBytes(patch);uint32(size);let cursor=0,output=0,oldpos=0;
 while(output<size){assert.ok(cursor+24<=patch.length,'bsdiff control truncated');const a=offtin(patch,cursor),b=offtin(patch,cursor+8),seek=offtin(patch,cursor+16);cursor+=24;assert.ok(a>=0&&b>=0&&a+b<=size-output,'bsdiff output length invalid');assert.ok(cursor+a+b<=patch.length,'bsdiff payload truncated');cursor+=a+b;output+=a+b;oldpos+=a+seek;assert.ok(Number.isSafeInteger(oldpos),'bsdiff old offset overflow')}
 assert.equal(cursor,patch.length,'bsdiff trailing data');
}
