import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
const run=promisify(execFile),root=path.resolve(import.meta.dirname,'../..');

// 历史参考实现仅用于显式重生成校验，不是 Core 集成或工具运行的前置依赖。
test('FW v0.2.0 参考实现按固定 tag 重生成全部黄金数据',async t=>{
 const source=process.env.JMAKE_OLD_FIRMWARE;assert(source?.trim(),'请通过 JMAKE_OLD_FIRMWARE 显式提供参考实现 Git 仓库');
 const scratch=await fs.mkdtemp(path.join(os.tmpdir(),'jmake-firmware-reference-'));t.after(()=>fs.rm(scratch,{recursive:true,force:true}));
 await run('git',['-C',path.resolve(source),'archive','v0.2.0','--output',path.join(scratch,'source.tar')]);await fs.mkdir(path.join(scratch,'source'));await run('tar',['-xf',path.join(scratch,'source.tar'),'-C',path.join(scratch,'source')]);
 await run('xmake',['lua',path.join(root,'tests/generate-golden.lua'),path.join(scratch,'source'),path.join(scratch,'generated')],{cwd:scratch});
 const manifest=JSON.parse(await fs.readFile(path.join(root,'tests/golden/manifest.json')));
 for(const [name,entry] of Object.entries(manifest.files)){const bytes=await fs.readFile(path.join(scratch,'generated',name));assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.sha256,name);}
});
