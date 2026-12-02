import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import * as f from '../src/index.js';
const root=path.resolve(import.meta.dirname,'..'),gold=path.join(root,'tests/golden');
const golden=name=>fs.readFile(path.join(gold,name));
async function exec(program,args){return new Promise((resolve,reject)=>{const child=spawn(program,args,{cwd:root});let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.once('error',reject);child.once('close',code=>resolve({code,stdout,stderr}));});}
const success=result=>{assert.equal(result.code,0,JSON.stringify(result));return result};

// 直接编译仓内固定 Boot 副本，验证生成包在真实 C 实现中的安装结果。
test('FW2 仓内 Boot C 宿主/ARM 编译及 RAW/LZ4/差分安装',async t=>{
 const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'jmake-firmware-boot-'));t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
 const common=path.join(root,'tests/reference/boot'),include=['-I',f.includeDir,...['boot','codec','flash'].flatMap(name=>['-I',path.join(common,name)])],sources=['boot','codec','flash'].map(name=>path.join(common,name,name+'.c')),binary=path.join(scratch,'actual-boot');
 success(await exec('cc',['-std=c11','-Wall','-Wextra','-Werror','-O2',...include,...sources,'tests/reference/boot_consumer.c','-o',binary]));
 const objects=[];for(const source of sources){const output=path.join(scratch,path.basename(source,'.c')+'-arm.o');success(await exec('arm-none-eabi-gcc',['-std=c11','-Wall','-Wextra','-Werror','-mcpu=cortex-m4','-mthumb',...include,'-c',source,'-o',output]));objects.push(output);}
 const linked=path.join(scratch,'boot-reference-arm.o');success(await exec('arm-none-eabi-gcc',['-mcpu=cortex-m4','-mthumb','-nostdlib','-r',...objects,'-o',linked]));const elf=await fs.readFile(linked);assert.equal(elf.toString('ascii',1,4),'ELF');assert.equal(elf.readUInt16LE(18),40);
 const next=await golden('new.bin'),old=await golden('old.bin');for(const [name,bytes] of [['raw',f.makeUpgradeImage(next)],['lz4',f.makeUpgradeImage(next,{compression:'lz4'})],['diff',f.makeDiffImage(old,next)]]){const filename=path.join(scratch,'boot-'+name);await fs.writeFile(filename,bytes);success(await exec(binary,[path.join(gold,'old.bin'),filename,path.join(gold,'new.bin')]))}
 const provenance=JSON.parse(await fs.readFile(path.join(common,'source.json'),'utf8'));t.diagnostic('Boot 参考副本：'+provenance.baseCommit+'，提供者修订 '+provenance.providerRevision+'；宿主安装3种包，ARM编译3个C单元并链接通过');
});
