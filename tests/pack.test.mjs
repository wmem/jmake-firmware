import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),base=path.join(root,'evidence/scratch');
async function run(program,args,cwd=root) {const result=await new Promise((resolve,reject)=>{const child=spawn(program,args,{cwd});let stdout='',stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.once('error',reject);child.once('close',code=>resolve({code,stdout,stderr}))});await fs.appendFile(path.join(root,'evidence/pack-commands.jsonl'),JSON.stringify({program,args,cwd,...result})+'\n');assert.equal(result.code,0,JSON.stringify(result));return result}
test('packed independent package contains protocol headers/licenses and executes its installed worker',async()=>{
 await fs.mkdir(base,{recursive:true});const packed=JSON.parse((await run('npm',['pack','--json','--pack-destination',base])).stdout)[0];await fs.writeFile(path.join(root,'evidence/pack.json'),JSON.stringify(packed,null,2)+'\n');const files=new Set(packed.files.map(file=>file.path));for(const file of ['src/index.js','src/worker.js','src/files.js','src/format.js','src/images.js','src/lz4.js','src/bsdiff.js','native/include/x_firmware/firmware.h','native/include/x_firmware/product.h','LICENSE','licenses/bsdiff.txt','docs/legal/third-party.md','README.md'])assert.ok(files.has(file),file);
 const dir=await fs.mkdtemp(path.join(base,'packed-'));await fs.writeFile(path.join(dir,'package.json'),'{"type":"module"}');await fs.copyFile(path.join(root,'tests/golden/new.bin'),path.join(dir,'app.bin'));await fs.writeFile(path.join(dir,'jmake.js'),`export const install={modules:{'@wmem/jmake-firmware':${JSON.stringify('file:'+path.join(base,packed.filename))}}};`);
 const cli=path.join(process.env.JMAKE_ROOT??path.resolve(root,'../jmake-core'),'bin/jmake.mjs');await run(process.execPath,[cli,'-P',dir,'install','--json']);const result=JSON.parse((await run(process.execPath,[cli,'-P',dir,'firmware','upgrade','--input','app.bin','--output','build/from-package.bin','--json','-j2'])).stdout);assert.equal(result.header.version,2);assert.equal(result.graph.status,'success');assert.deepEqual(await fs.readFile(result.path),await fs.readFile(path.join(root,'tests/golden/upgrade-none.bin')));
 const include=path.join(dir,'.jmake/modules/node_modules/@wmem/jmake-firmware/native/include/x_firmware/firmware.h');await fs.access(include);
});
