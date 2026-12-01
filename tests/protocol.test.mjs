import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as f from '../src/index.js';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),scratch=path.join(root,'evidence/scratch/protocol'),gold=path.join(root,'tests/golden'),reference=path.join(scratch,'reference');
const golden=name=>fs.readFile(path.join(gold,name));
async function exec(program,args,cwd=root) {const result=await new Promise((resolve,reject)=>{const child=spawn(program,args,{cwd});let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.once('error',reject);child.once('close',code=>resolve({code,stdout,stderr}))});await fs.appendFile(path.join(root,'evidence/native-commands.jsonl'),JSON.stringify({program,args,cwd,...result})+'\n');return result}
const success=result=>{assert.equal(result.code,0,JSON.stringify(result));return result};
before(async()=>{await fs.mkdir(scratch,{recursive:true});success(await exec('cc',['-O2','-I','tests/reference','tests/reference/driver.c','tests/reference/bsdiff.c','tests/reference/bspatch.c','-o',reference]))});

test('FW1 header layouts, CRC streaming, product encoding and fixed v0.2.0 C golden vectors',async()=>{
 assert.equal(f.crc32(Buffer.from('123456789')),0xcbf43926);assert.equal(f.crc32(Buffer.alloc(0)),0);assert.equal(f.crcFinish(f.crcUpdate(Buffer.from('56789'),f.crcUpdate(Buffer.from('1234')))),0xcbf43926);
 const samples={run:{version:7,addr:0x08004000,size:98304},upgrade:{addr:0x08004000,size:98304,crc:0x11223344,version:7,dat_size:65432,dat_crc:0xdeadbeef,dat_type:1,type_arg:16384},diff:{src_addr:0x08004000,src_size:80000,src_crc:0x10203040,src_version:6,dst_addr:0x08004000,dst_size:98304,dst_crc:0x11223344,dst_version:7,dat_size:50123,dat_crc:0xdeadbeef},encrypt:{src_size:50195,dat_size:23456,dat_crc:0xaabbccdd,dat_crypto:0}};
 for(const [kind,fields] of Object.entries(samples)) {
  const info=kind==='encrypt'?fields:{...fields,identifier:'sample',platform:'KY3133_B00;TEST'},bytes=f.encodeHeader(kind,info);assert.deepEqual(bytes,await golden('header-'+kind+'.bin'));assert.equal(f.decodeHeader(bytes).kind,kind);assert.equal(f.decodeHeader(Buffer.concat([Buffer.from('prefix'),bytes,Buffer.from('suffix')]),6).kind,kind);await fs.writeFile(path.join(scratch,'lua-'+kind+'.bin'),bytes);
  assert.throws(()=>f.decodeHeader(bytes.subarray(0,-1)));const corrupt=Buffer.from(bytes);corrupt[12]^=1;assert.throws(()=>f.decodeHeader(corrupt),/CRC/);
 }
 const product=f.encodeProduct({name:'test',platform:'KY3133_B00'});assert.deepEqual(product,await golden('product.bin'));await fs.writeFile(path.join(scratch,'lua-product.bin'),product);
 const binary=path.join(scratch,'protocol-reference');success(await exec('cc',['-std=c11','-Wall','-Wextra','-Werror','-I',f.includeDir,'tests/reference/protocol_reference.c','-o',binary]));success(await exec(binary,[scratch]));
 success(await exec('arm-none-eabi-gcc',['-std=c11','-Wall','-Wextra','-Werror','-mcpu=cortex-m4','-mthumb','-I',f.includeDir,'-c','tests/reference/protocol_reference.c','-o',path.join(scratch,'protocol-arm.o')]));
 assert.equal(f.layout('upgrade').fixedSize,64);assert.equal((await golden('header-upgrade.bin')).readUInt32LE(40),16384);
 for(const value of [-1,1.5,0x100000000,NaN])assert.throws(()=>f.u32(value));assert.throws(()=>f.readU32(Buffer.alloc(3)));assert.throws(()=>f.encodeProduct({'bad=key':'value'}));assert.throws(()=>f.encodeProduct({key:'bad\0value'}));assert.throws(()=>f.encodeHeader('run',{...samples.run,identifier:'1234567890123456',platform:'TEST'}));
 const unicode={'\u{10000}':'astral','\ue000':'bmp','__proto__':'safe'};assert.deepEqual(f.decodeProduct(f.encodeProduct(unicode)),unicode);
 const duplicate=Buffer.from('key=1\0key=2\0');assert.throws(()=>f.decodeProduct(Buffer.concat([f.u32(0x50524454),f.u32(f.crc32(duplicate)),f.u32(duplicate.length),duplicate])),/duplicate/);
 const huge={name:'test',platform:'TEST',huge:'中'.repeat(100000)},hugeBytes=f.encodeProduct(huge);assert.deepEqual(f.decodeProduct(hugeBytes),huge);const productFile=path.join(scratch,'huge-product.bin'),reader=path.join(scratch,'product-reader');await fs.writeFile(productFile,hugeBytes);success(await exec('cc',['-std=c11','-Wall','-Wextra','-Werror','-I',f.includeDir,'tests/reference/product_reader.c','-o',reader]));assert.match(success(await exec(reader,[productFile])).stdout,/entries=3 bytes=300/);const corruptProduct=Buffer.from(hugeBytes);corruptProduct[20]^=1;assert.throws(()=>f.decodeProduct(corruptProduct),/CRC/);
});

test('FW1 filling changes only reserved bytes and rejects capacity/alignment/ambiguity/vector errors',async()=>{
 const raw=await golden('new.raw'),expected=await golden('new.bin'),info={version:2,addr:0x08004000,identifier:'GOLDEN',platform:'KY3133_B00;TEST'},actual=f.fillRunImage(raw,info,{headerCapacity:128});assert.deepEqual(actual,expected);assert.deepEqual(actual.subarray(0,1024),raw.subarray(0,1024));assert.deepEqual(actual.subarray(1152),raw.subarray(1152));
 for(const capacity of [undefined,44,45,raw.length])assert.throws(()=>f.fillRunImage(raw,info,{headerCapacity:capacity}));assert.throws(()=>f.fillRunImage(raw,info,{headerCapacity:128,headerOffset:1}),/aligned/);
 const ambiguous=Buffer.from(raw);f.u32(f.layout('run').magic).copy(ambiguous,2048);assert.throws(()=>f.fillRunImage(ambiguous,info,{headerCapacity:128}),/candidate/);const selected=f.fillRunImage(ambiguous,info,{headerCapacity:128,headerOffset:1024});assert.equal(f.inspectBytes(selected,{headerOffset:1024}).header.version,2);
 const vector=Buffer.from(raw);vector.writeUInt32LE(0x08000001,4);assert.throws(()=>f.fillRunImage(vector,info,{headerCapacity:128}),/reset vector/);assert.throws(()=>f.fillRunImage(raw,{...info,platform:'TEST;;OTHER'},{headerCapacity:128}),/platform/);
});

test('FW2 RAW/LZ4 upgrade and legacy outer/diff remain byte-identical to tag and reject malformed data',async()=>{
 const old=await golden('old.bin'),next=await golden('new.bin');
 for(const mode of ['none','lz4']) {const up=f.makeUpgradeImage(next,{compression:mode});assert.deepEqual(up,await golden('upgrade-'+mode+'.bin'));assert.ok(f.inspectBytes(up).restoredCrcValid);const diff=f.makeDiffImage(old,next,{compression:mode});assert.deepEqual(diff,await golden('diff-'+mode+'.bin'));assert.deepEqual(f.applyDiffImage(old,diff),next);assert.ok((mode==='lz4'?f.inspectBytes(diff,{baseline:old}).inner:f.inspectBytes(diff,{baseline:old})).restoredCrcValid)}
 const raw=await golden('upgrade-none.bin'),header=f.decodeHeader(raw),payload=raw.subarray(header.magic.size);assert.deepEqual(f.addHeaderImage(payload,{...header,kind:'upgrade'}),raw);
 const wrongType={...header,type_arg:1};assert.throws(()=>f.inspectBytes(Buffer.concat([f.encodeHeader('upgrade',wrongType),payload])),/type_arg/);
 const lz=await golden('upgrade-lz4.bin'),lh=f.decodeHeader(lz);assert.throws(()=>f.inspectBytes(Buffer.concat([f.encodeHeader('upgrade',{...lh,type_arg:0}),lz.subarray(lh.magic.size)])),/distance/);
 const broken=Buffer.from(lz);broken[broken.length-1]^=1;assert.throws(()=>f.inspectBytes(broken),/CRC/);assert.throws(()=>f.inspectBytes(lz.subarray(0,-1)),/length/);
 const outer=await golden('diff-lz4.bin'),packed=f.compressLz4(outer);assert.throws(()=>f.inspectBytes(Buffer.concat([f.encodeHeader('encrypt',{src_size:outer.length,dat_size:packed.length,dat_crc:f.crc32(packed),dat_crypto:0}),packed])),/nested/);
 const baseline=f.fillRunImage(await golden('old.raw'),{version:9,addr:0x08004000,identifier:'GOLDEN',platform:'KY3133_B00;TEST'},{headerCapacity:128});assert.throws(()=>f.applyDiffImage(baseline,outer),/baseline/);
});

test('FW2 seven restricted LZ4 distances match tag and interoperate independently with liblz4',async()=>{
 const input=await golden('algorithm-input.bin'),source=path.join(scratch,'lz-source');await fs.writeFile(source,input);
 for(const limit of [0,1,256,1000,16384,32768,65535]) {const packed=f.compressLz4(input,limit);assert.deepEqual(packed,await golden('lz4-'+limit+'.bin'));assert.deepEqual(f.decompressLz4(packed,input.length,limit),input);const filename=path.join(scratch,'lz-'+limit);await fs.writeFile(filename,packed);success(await exec('python3',['tests/reference/lz4_reference.py',source,filename]));assert.deepEqual(f.decompressLz4(await fs.readFile(filename+'.reference'),input.length),input)}
 for(const limit of [-1,1.5,65536,'16384'])assert.throws(()=>f.compressLz4(input,limit));for(const bytes of [Buffer.alloc(0),Buffer.from([0x10]),Buffer.from([0,0,0])])assert.throws(()=>f.decompressLz4(bytes,10));
});

test('FW3 complete bsdiff matches golden and independently restores 26 vectors with C bspatch',async()=>{
 const old=await golden('algorithm-old.bin'),next=await golden('algorithm-new.bin');assert.deepEqual(f.diffBsdiff(old,next),await golden('algorithm.patch'));
 const cases=[[Buffer.alloc(0),Buffer.alloc(0)],[Buffer.alloc(0),Buffer.from('new')],[Buffer.from('old'),Buffer.alloc(0)],[Buffer.from('a'),Buffer.from('b')],[Buffer.from('abc\0'.repeat(1000)),Buffer.from('abc\0'.repeat(1001))],[Buffer.from('prefix'+'ABC'.repeat(1000)),Buffer.from('ABC'.repeat(500)+'change'+'ABC'.repeat(600))]];
 let seed=3;const random=size=>Buffer.from(Array.from({length:size},()=>{seed=seed*16807%2147483647;return seed%256}));for(let n=1;n<=20;n++){const before=random(n*131);cases.push([before,Buffer.concat([before.subarray(0,n*40),random(n*13),before.subarray(n*60)])])}
 for(let i=0;i<cases.length;i++) {const [before,after]=cases[i],patch=f.diffBsdiff(before,after);assert.deepEqual(f.patchBsdiff(before,patch,after.length),after);const oldfile=path.join(scratch,'old'),newfile=path.join(scratch,'new'),patchfile=path.join(scratch,'patch'),restored=path.join(scratch,'restored'),cpatch=path.join(scratch,'cpatch');await fs.writeFile(oldfile,before);await fs.writeFile(newfile,after);await fs.writeFile(patchfile,patch);success(await exec(reference,['patch',oldfile,patchfile,restored,String(after.length)]));assert.deepEqual(await fs.readFile(restored),after);success(await exec(reference,['diff',oldfile,newfile,cpatch]));assert.deepEqual(f.patchBsdiff(before,await fs.readFile(cpatch),after.length),after)}
 const large=Buffer.from(random(1024).toString('hex').repeat(256),'hex'),changed=Buffer.concat([large.subarray(0,100000),random(1000),large.subarray(101000),Buffer.from('TAIL')]);const patch=f.diffBsdiff(large,changed);assert.deepEqual(f.patchBsdiff(large,patch,changed.length),changed);
 assert.throws(()=>f.patchBsdiff(old,Buffer.alloc(8),10));assert.throws(()=>f.patchBsdiff(old,Buffer.concat([f.offtout(-1),f.offtout(0),f.offtout(0)]),10));assert.throws(()=>f.offtout(Number.MAX_SAFE_INTEGER+1));await fs.writeFile(path.join(root,'evidence/bsdiff-size.json'),JSON.stringify({vectors:cases.length,largeBytes:large.length,patchBytes:patch.length,lz4PatchBytes:f.compressLz4(patch).length},null,2));
});

test('FW2 actual selected Boot C compiles host/ARM and installs new JS RAW/LZ4/diff bytes',async()=>{
 const boot=process.env.BOOT_SOURCE??'/home/mem/work/project/kunyi/ky3134-sdio-bringup/dependencies/mcu/gd32-provider.EQourA89/mcu_boot';const common=path.join(boot,'src/common'),include=['-I',f.includeDir,...['boot','codec','flash'].flatMap(name=>['-I',path.join(common,name)])],sources=['boot','codec','flash'].map(name=>path.join(common,name,name+'.c')),binary=path.join(scratch,'actual-boot');
 success(await exec('cc',['-std=c11','-Wall','-Wextra','-Werror','-O2',...include,...sources,'tests/reference/boot_consumer.c','-o',binary]));success(await exec('arm-none-eabi-gcc',['-std=c11','-Wall','-Wextra','-Werror','-mcpu=cortex-m4','-mthumb',...include,'-c',sources[0],'-o',path.join(scratch,'actual-boot-arm.o')]));
 const next=await golden('new.bin'),old=await golden('old.bin');for(const [name,bytes] of [['raw',f.makeUpgradeImage(next)],['lz4',f.makeUpgradeImage(next,{compression:'lz4'})],['diff',f.makeDiffImage(old,next)]]){const filename=path.join(scratch,'boot-'+name);await fs.writeFile(filename,bytes);success(await exec(binary,[path.join(gold,'old.bin'),filename,path.join(gold,'new.bin')]))}
 const sourceBytes=await fs.readFile(sources[0]);await fs.writeFile(path.join(root,'evidence/boot-source.json'),JSON.stringify({path:sources[0],sha256:createHash('sha256').update(sourceBytes).digest('hex'),upgradeSize:64,typeArgOffset:40,sourceCommit:'x-firmware v0.2.0 d9e85852833845c8d4da2a72903c431e346bbe18',runs:['RAW','LZ4','LZ4 outer diff'],noHardware:true},null,2));
});
