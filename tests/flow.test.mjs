import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import * as f from '../src/index.js';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),jmake=process.env.JMAKE_ROOT??path.resolve(root,'../..'),cli=path.join(jmake,'bin/jmake.mjs'),base=path.join(root,'evidence/scratch');
await fs.mkdir(base,{recursive:true});
const golden=name=>fs.readFile(path.join(root,'tests/golden',name));
async function write(dir,file,bytes) {const output=path.join(dir,file);await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,bytes);return output}
async function run(dir,args,{env={},onChild}={}) {
 const result=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[cli,'-P',dir,...args],{cwd:root,env:{...process.env,...env}});onChild?.(child);let stdout='',stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal,stdout,stderr}))});await fs.appendFile(path.join(root,'evidence/cli-commands.jsonl'),JSON.stringify({dir,args,env,...result})+'\n');return result;
}
const success=result=>{assert.equal(result.code,0,JSON.stringify(result));return result};
async function fixture(extra='') {
 const dir=await fs.mkdtemp(path.join(base,"flow 中文 '$-"));await write(dir,'package.json','{"type":"module"}');await write(dir,'app.bin',await golden('old.bin'));await write(dir,'raw.bin',await golden('new.raw'));
 await write(dir,'jmake.js',`import fs from 'node:fs';import {fileURLToPath} from 'node:url';const project=fileURLToPath(new URL('.',import.meta.url));
 export const install={modules:{'jmake-firmware':${JSON.stringify('file:'+root)}}};
 export const firmware={jobs:{release:{operation:'upgrade',input:'app.bin',output:'build/release/fw.bin',compression:'lz4',jobs:2}}};
 export const beforeBuild=ctx=>{if(fs.existsSync(project+'check-old')){const bytes=fs.readFileSync(project+'build/package/base/fw.bin');if(!bytes.equals(fs.readFileSync(project+'last-good')))throw new Error('beforeBuild observed un-restored final package')}fs.appendFileSync(project+'events','before\\n')};
 export const afterBuild=ctx=>fs.appendFileSync(project+'events','after\\n');
 export default async ({use,target,task,rule})=>{const fw=await use('jmake-firmware');
 target('package',{profiles:{raw:{},packed:{}},resolve(ctx){const r=fw.upgradeRule({input:'app.bin',output:ctx.paths.targetDir+'/fw.bin',compression:ctx.profile==='raw'?'raw':'lz4'},{projectDir:project});return {outputs:r.outputs,artifacts:{primary:r.outputs[0]},rules:[r]}}});
 target('marker',{default:false,outputs:['build/marker'],rules:[{outputs:['build/marker'],command:[process.execPath,'-e',"require('fs').writeFileSync('build/marker','ok')"]}]});
 task('api',ctx=>fw.makeUpgrade({input:'app.bin',output:'build/api/fw.bin',compression:'lz4',jobs:2},ctx));
 task('inplace',async ctx=>{await ctx.managed([{inputs:['raw.bin'],outputs:['build/inplace/app.bin'],command:['cp','raw.bin','build/inplace/app.bin']}],{jobs:2,owner:'initial-raw'});return fw.fillRunHeader({input:'build/inplace/app.bin',output:'build/inplace/app.bin',info:{version:2,addr:0x08004000,identifier:'GOLDEN',platform:'KY3133_B00;TEST'},headerCapacity:128,jobs:2},ctx)});
 ${extra}
 };`);
 success(await run(dir,['install','--json']));return dir;
}
async function waitMarker(file) {for(let i=0;i<500;i++){try{return Number(await fs.readFile(file,'utf8'))}catch{await new Promise(resolve=>setTimeout(resolve,10))}}throw new Error(`writer marker missing: ${file}`)}
async function gone(pid) {for(let i=0;i<200;i++){try {process.kill(pid,0)}catch(error){if(error.code==='ESRCH')return}await new Promise(resolve=>setTimeout(resolve,10))}throw new Error(`writer still exists ${pid}`)}

test('FW4 installed Command/API/Rule share algorithms and lock; help/inspect do not call build Hook',async()=>{
 const dir=await fixture();success(await run(dir,['firmware','--help']));await assert.rejects(fs.access(path.join(dir,'events')));
 const command=JSON.parse(success(await run(dir,['firmware','release','--json'])).stdout);assert.equal(command.kind,'upgrade');assert.equal(command.graph.status,'success');assert.ok(command.restoredCrcValid);await assert.rejects(fs.access(path.join(dir,'events')));
 const api=JSON.parse(success(await run(dir,['api','--json'])).stdout);assert.equal(api.graph.status,'success');assert.deepEqual(await fs.readFile(api.path),await fs.readFile(command.path));
 const inspected=JSON.parse(success(await run(dir,['firmware','inspect','build/release/fw.bin','--json'])).stdout);assert.ok(inspected.restoredCrcValid);await assert.rejects(fs.access(path.join(dir,'events')));
 const inplace=JSON.parse(success(await run(dir,['inplace','--json'])).stdout);assert.equal(inplace.header.version,2);assert.deepEqual(await fs.readFile(inplace.path),await golden('new.bin'));
 const before=(await fs.stat(command.path,{bigint:true})).mtimeNs;success(await run(dir,['firmware','release','--json']));assert.equal((await fs.stat(command.path,{bigint:true})).mtimeNs,before);
});

test('FW4 two Profiles and shared consumers keep one producer; conflicting producers and in-place Rules reject',async()=>{
 const dir=await fixture(`const shared=fw.upgradeRule({input:'app.bin',output:'build/shared/fw.bin'},{projectDir:project});rule(shared);target('consumer1',{default:false,outputs:shared.outputs});target('consumer2',{default:false,outputs:shared.outputs});`);
 const result=JSON.parse(success(await run(dir,['build','package:raw','package:packed','consumer1','consumer2','--json','-j2'])).stdout);assert.equal(result.status,'success');assert.equal(result.instances.length,4);assert.equal(result.edges.filter(edge=>edge.outputs.includes(path.join(dir,'build/shared/fw.bin'))).length,1);
 const a=result.instances.find(instance=>instance.profile==='raw').artifacts.primary,b=result.instances.find(instance=>instance.profile==='packed').artifacts.primary;assert.notEqual(a,b);assert.equal(f.inspectBytes(await fs.readFile(a)).header.dat_type,0);assert.equal(f.inspectBytes(await fs.readFile(b)).header.dat_type,1);
 success(await run(dir,['clean','consumer1']));await fs.access(path.join(dir,'build/shared/fw.bin'));success(await run(dir,['clean','consumer2']));await assert.rejects(fs.access(path.join(dir,'build/shared/fw.bin')));
 assert.throws(()=>f.upgradeRule({input:'same.bin',output:'same.bin'},{projectDir:dir}),/must differ/);
 const conflict=await fixture(`rule(fw.upgradeRule({input:'app.bin',output:'build/shared/fw.bin'},{projectDir:project}));rule(fw.upgradeRule({input:'app.bin',output:'build/shared/fw.bin',compression:'lz4'},{projectDir:project}));target('shared',{outputs:['build/shared/fw.bin']});`);const failed=await run(conflict,['build','shared','--json','-j2']);assert.equal(failed.code,1);assert.match(failed.stderr,/Duplicate producer/);
});

test('FW4 validation failure and exception after atomic publication preserve last good output without current roles',async()=>{
 const dir=await fixture(),output=path.join(dir,'build/package/base/fw.bin');success(await run(dir,['build','package','--json','-j2']));const old=await fs.readFile(output);await write(dir,'last-good',old);
 await write(dir,'app.bin',await golden('new.bin'));const failed=await run(dir,['build','package','--json','-j2'],{env:{JMAKE_FIRMWARE_TEST_FAULT:'afterPublish'}});assert.equal(failed.code,1);const result=JSON.parse(failed.stdout);assert.equal(result.status,'failed');assert.deepEqual(result.instances[0].artifacts,{});assert.deepEqual(await fs.readFile(output),old);assert.ok(f.inspectBytes(await fs.readFile(output)).restoredCrcValid);
 await write(dir,'check-old','');success(await run(dir,['build','marker','--json','-j2']));assert.deepEqual(await fs.readFile(output),old);await fs.rm(path.join(dir,'check-old'));
 success(await run(dir,['build','package','--json','-j2']));assert.equal(f.inspectBytes(await fs.readFile(output)).header.version,2);const good=await fs.readFile(output);
 await write(dir,'app.bin',Buffer.alloc(3000));const invalid=await run(dir,['build','package','--json','-j2']);assert.equal(invalid.code,1);assert.deepEqual(JSON.parse(invalid.stdout).instances[0].artifacts,{});assert.deepEqual(await fs.readFile(output),good);
});

test('FW4 writer SIGKILL before publish and CLI SIGKILL after publish recover old package before next Hook',async()=>{
 for(const stage of ['beforePublish','afterPublish']) {
  const dir=await fixture(),output=path.join(dir,'build/package/base/fw.bin'),marker=path.join(dir,'writer.pid');success(await run(dir,['build','package','--json','-j2']));const old=await fs.readFile(output);await write(dir,'last-good',old);await write(dir,'app.bin',await golden('new.bin'));
  let child;const completion=run(dir,['build','package','--json','-j2'],{env:{JMAKE_FIRMWARE_TEST_PAUSE:stage,JMAKE_FIRMWARE_TEST_MARKER:marker},onChild:process=>{child=process}});const writer=await waitMarker(marker);
  if(stage==='beforePublish')process.kill(writer,'SIGKILL');else child.kill('SIGKILL');
  const killed=await completion;if(stage==='beforePublish'){assert.equal(killed.code,1);assert.deepEqual(JSON.parse(killed.stdout).instances[0].artifacts,{})}else assert.equal(killed.signal,'SIGKILL');await gone(writer);
  // The prior version survives as the Core backup until recovery; a killed
  // parent cannot run JS cleanup. Recovery is required before the next Hook.
  await write(dir,'check-old','');success(await run(dir,['build','marker','--json','-j2']));assert.deepEqual(await fs.readFile(output),old);await fs.rm(path.join(dir,'check-old'));
  success(await run(dir,['build','package','--json','-j2']));assert.equal(f.inspectBytes(await fs.readFile(output)).header.version,2);assert.ok(!(await fs.readdir(path.dirname(output))).some(name=>name.endsWith('.tmp')));
 }
});

test('all file APIs retain full algorithm and product metadata under the public lock',async()=>{
 const dir=await fixture(`task('all-apis',async ctx=>{const shared={jobs:2};return {product:await fw.writeProduct({...shared,output:'build/api/product.bin',values:{platform:'TEST',name:'test',large:'中'.repeat(50000)}},ctx),compressed:await fw.compressFile({...shared,input:'app.bin',output:'build/api/raw.lz4',maxDistance:256},ctx),patch:await fw.diffFile({...shared,old:'app.bin',new:'new.bin',output:'build/api/raw.patch'},ctx),diff:await fw.makeDiff({...shared,old:'app.bin',new:'new.bin',output:'build/api/diff.bin'},ctx),header:await fw.addHeader({...shared,input:'app.bin',output:'build/api/header.bin',info:{kind:'upgrade',addr:0x08004000,version:1,identifier:'GOLDEN',platform:'KY3133_B00;TEST',dat_type:0}},ctx)}});`);
 await write(dir,'new.bin',await golden('new.bin'));const result=JSON.parse(success(await run(dir,['all-apis','--json'])).stdout);
 assert.equal(result.product.values.large.length,50000);assert.equal(result.compressed.typeArg,256);assert.equal(result.compressed.sourceCrc,f.crc32(await golden('old.bin')));assert.equal(result.patch.targetCrc,f.crc32(await golden('new.bin')));assert.ok(result.diff.inner.restoredCrcValid);assert.ok(result.header.restoredCrcValid);
 const baseline=await golden('old.bin');assert.deepEqual(f.decompressLz4(await fs.readFile(result.compressed.path),baseline.length,256),baseline);assert.deepEqual(f.patchBsdiff(baseline,await fs.readFile(result.patch.path),(await golden('new.bin')).length),await golden('new.bin'));
 const inspected=JSON.parse(success(await run(dir,['firmware','inspect','build/api/diff.bin','--old','app.bin','--json'])).stdout);assert.ok(inspected.inner.restoredCrcValid);
});
