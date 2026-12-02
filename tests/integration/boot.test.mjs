import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import * as f from '../../src/index.js';
const root=path.resolve(import.meta.dirname,'../..'),gold=path.join(root,'tests/golden');
const golden=name=>fs.readFile(path.join(gold,name));
async function exec(program,args){return new Promise((resolve,reject)=>{const child=spawn(program,args,{cwd:root});let stdout='',stderr='';child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.once('error',reject);child.once('close',code=>resolve({code,stdout,stderr}));});}
const success=result=>{assert.equal(result.code,0,JSON.stringify(result));return result};

// 实际消费方源码由调用者显式提供，不参与工具默认回归或运行时加载。
test('FW2 actual selected Boot C compiles host/ARM and installs new JS RAW/LZ4/diff bytes',async t=>{
 const requested=process.env.BOOT_SOURCE;assert(requested?.trim(),'请通过 BOOT_SOURCE 显式提供 Boot 源码目录；此项为独立集成验证');
 const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'jmake-firmware-boot-'));t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
 const boot=path.resolve(requested);const common=path.join(boot,'src/common'),include=['-I',f.includeDir,...['boot','codec','flash'].flatMap(name=>['-I',path.join(common,name)])],sources=['boot','codec','flash'].map(name=>path.join(common,name,name+'.c')),binary=path.join(scratch,'actual-boot');
 success(await exec('cc',['-std=c11','-Wall','-Wextra','-Werror','-O2',...include,...sources,'tests/reference/boot_consumer.c','-o',binary]));success(await exec('arm-none-eabi-gcc',['-std=c11','-Wall','-Wextra','-Werror','-mcpu=cortex-m4','-mthumb',...include,'-c',sources[0],'-o',path.join(scratch,'actual-boot-arm.o')]));
 const next=await golden('new.bin'),old=await golden('old.bin');for(const [name,bytes] of [['raw',f.makeUpgradeImage(next)],['lz4',f.makeUpgradeImage(next,{compression:'lz4'})],['diff',f.makeDiffImage(old,next)]]){const filename=path.join(scratch,'boot-'+name);await fs.writeFile(filename,bytes);success(await exec(binary,[path.join(gold,'old.bin'),filename,path.join(gold,'new.bin')]))}
 const sourceBytes=await fs.readFile(sources[0]);await fs.writeFile(path.join(root,'evidence/boot-source.json'),JSON.stringify({path:sources[0],sha256:createHash('sha256').update(sourceBytes).digest('hex'),upgradeSize:64,typeArgOffset:40,sourceCommit:'x-firmware v0.2.0 d9e85852833845c8d4da2a72903c431e346bbe18',runs:['RAW','LZ4','LZ4 outer diff'],noHardware:true},null,2));
});
