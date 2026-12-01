import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {inspectBytes} from './images.js';
import {crc32} from './format.js';
import {decompressLz4,maxDistance} from './lz4.js';
import {patchBsdiff} from './bsdiff.js';
export {crc32,crcUpdate,crcFinish,u32,readU32,layout,encodeHeader,decodeHeader,encodeProduct,decodeProduct} from './format.js';
export {compressLz4,decompressLz4,maxDistance} from './lz4.js';
export {diffBsdiff,patchBsdiff,offtout,offtin} from './bsdiff.js';
export {fillRunImage,makeUpgradeImage,makeDiffImage,addHeaderImage,applyDiffImage,locateRun,inspectBytes,unwrap} from './images.js';
export const includeDir=fileURLToPath(new URL('../native/include/',import.meta.url));
const worker=fileURLToPath(new URL('./worker.js',import.meta.url));
const implementation=['index.js','worker.js','files.js','images.js','format.js','lz4.js','bsdiff.js'].map(file=>fileURLToPath(new URL(file,import.meta.url)));
const supported=new Set(['app','upgrade','diff','header','product','compress','bsdiff']);
function absoluteConfig(config,projectDir) {
 const result={...config};for(const key of ['input','old','new','output'])if(result[key]!==undefined){if(typeof result[key]!=='string'||!result[key])throw new Error(`${key} must be a path`);result[key]=path.resolve(projectDir,result[key])}return result;
}
export function firmwareRule(operation,config,{projectDir=process.cwd()}={}) {
 if(!supported.has(operation))throw new Error(`unknown firmware operation ${operation}`);const resolved=absoluteConfig(config,projectDir);if(!resolved.output)throw new Error('output path required');const required=operation==='product'?[]:['diff','bsdiff'].includes(operation)?['old','new']:['input'];for(const key of required)if(!resolved[key])throw new Error(`${operation} requires ${key}`);
 const paths=required.map(key=>resolved[key]);if(paths.includes(resolved.output))throw new Error('Rule input/output must differ; use the explicit file API for in-place processing');
 const encoded=Buffer.from(JSON.stringify({operation,config:resolved})).toString('base64');
 return {inputs:[...paths,...implementation],outputs:[resolved.output],command:[process.execPath,worker,...encoded.match(/.{1,32000}/g)],cwd:path.resolve(projectDir),preserveOnFailure:true,description:`FIRMWARE ${operation} ${resolved.output}`};
}
export const upgradeRule=(config,options)=>firmwareRule('upgrade',config,options);
export const diffRule=(config,options)=>firmwareRule('diff',config,options);
export const runHeaderRule=(config,options)=>firmwareRule('app',config,options);
export const productRule=(config,options)=>firmwareRule('product',config,options);
export async function inspect(input,options={}) {const bytes=typeof input==='string'?await fs.readFile(input):input;return {...inspectBytes(bytes,options),...(typeof input==='string'?{path:path.resolve(input)}:{})}}
export async function execute(operation,config,ctx) {
 if(operation==='inspect') {
  if(typeof config.input!=='string'||!config.input)throw new Error('inspect requires input path');const projectDir=ctx?.paths.projectDir??process.cwd();
  const run=async()=>inspect(path.resolve(projectDir,config.input),{...config.options,...config,...(config.old?{baseline:await fs.readFile(path.resolve(projectDir,config.old))}:{})});return ctx?.withProjectLock?ctx.withProjectLock(run):run();
 }
 if(!ctx?.managed||!ctx?.withProjectLock||!ctx?.paths?.projectDir)throw new Error('file writing API requires a public Jmake Context with managed() and withProjectLock(); use byte APIs independently');
 return ctx.withProjectLock(async()=>{
  const projectDir=ctx.paths.projectDir,resolved=absoluteConfig(config,projectDir),snapshots=[];
  try {
   const keys=['input','old','new'].filter(key=>resolved[key]&&resolved[key]===resolved.output);
   if(keys.length) {
    // Read only committed input: managed() recovers all pending output groups
    // under the same reentrant lock before we snapshot this in-place source.
    await ctx.managed([],{owner:'firmware-input-recovery',signal:ctx.signal});
    const prefix='.jmake-firmware-input-'+createHash('sha256').update(resolved.output).digest('hex').slice(0,16)+'-';
    for(const name of await fs.readdir(path.dirname(resolved.output)))if(name.startsWith(prefix)&&name.endsWith('.tmp'))await fs.rm(path.join(path.dirname(resolved.output),name),{force:true});
    const snapshot=path.join(path.dirname(resolved.output),prefix+randomUUID()+'.tmp');await fs.writeFile(snapshot,await fs.readFile(resolved.output),{flag:'wx'});snapshots.push(snapshot);for(const key of keys)resolved[key]=snapshot;
   }
   const rule=firmwareRule(operation,resolved,{projectDir}),graph=await ctx.managed([rule],{owner:`firmware:${resolved.output}`,jobs:config.jobs,signal:ctx.signal});
   let metadata;
   if(operation==='compress') {const source=await fs.readFile(resolved.input),packed=await fs.readFile(resolved.output),limit=maxDistance(resolved.maxDistance??resolved.options?.maxDistance);if(!decompressLz4(packed,source.length,limit).equals(source))throw new Error('confirmed LZ4 output mismatch');metadata={path:resolved.output,kind:'lz4',size:packed.length,sourceSize:source.length,sourceCrc:crc32(source),dataCrc:crc32(packed),typeArg:limit}}
   else if(operation==='bsdiff') {const old=await fs.readFile(resolved.old),data=await fs.readFile(resolved.new),patch=await fs.readFile(resolved.output);if(!patchBsdiff(old,patch,data.length).equals(data))throw new Error('confirmed bsdiff output mismatch');metadata={path:resolved.output,kind:'bsdiff',size:patch.length,sourceSize:old.length,sourceCrc:crc32(old),targetSize:data.length,targetCrc:crc32(data),dataCrc:crc32(patch)}}
   else metadata=await inspect(resolved.output,{...resolved.options,...resolved,...(operation==='diff'?{baseline:await fs.readFile(resolved.old),old:resolved.oldOptions??resolved.options?.old,new:resolved.newOptions??resolved.options?.new}:{})});return {...metadata,graph};
  } finally {for(const snapshot of snapshots)await fs.rm(snapshot,{force:true})}
 });
}
export const fillRunHeader=(config,ctx)=>execute('app',config,ctx);
export const makeUpgrade=(config,ctx)=>execute('upgrade',config,ctx);
export const makeDiff=(config,ctx)=>execute('diff',config,ctx);
export const addHeader=(config,ctx)=>execute('header',config,ctx);
export const writeProduct=(config,ctx)=>execute('product',config,ctx);
export const compressFile=(config,ctx)=>execute('compress',config,ctx);
export const diffFile=(config,ctx)=>execute('bsdiff',config,ctx);
export const commands={firmware:{summary:'Create and inspect Boot/APP firmware packages',configKey:'firmware',options:{input:{type:'string'},output:{type:'string'},old:{type:'string'},new:{type:'string'},compression:{type:'string'},'max-distance':{type:'number'},'header-offset':{type:'number'},'header-capacity':{type:'number'},jobs:{type:'number',alias:'j'}},async run(ctx,domain={}) {
 const args=[...ctx.args],name=args.shift();let config;if(name&&domain.jobs&&Object.hasOwn(domain.jobs,name))config={...domain.jobs[name]};else {config={...domain};if(name)config.operation=name}
 config={...config,...Object.fromEntries(Object.entries(ctx.options).filter(([key])=>key!=='json'))};for(const [flag,key] of [['max-distance','maxDistance'],['header-offset','headerOffset'],['header-capacity','headerCapacity']])if(config[flag]!==undefined){config[key]=config[flag];delete config[flag]}
 if(config.operation==='inspect'&&args.length===1)config.input=args.shift();if(args.length)throw new Error(`unexpected firmware arguments: ${args.join(' ')}`);if(!config.operation)throw new Error('firmware requires an operation or configured job name');return execute(config.operation,config,ctx);
}}};
