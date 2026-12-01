import fs from 'node:fs/promises';
import {perform} from './files.js';
const encoded=process.argv.slice(2).join(''),{operation,config}=JSON.parse(Buffer.from(encoded,'base64').toString());
await perform(operation,config,{onStage:async stage=>{
 if(process.env.JMAKE_FIRMWARE_TEST_FAULT===stage)throw new Error(`injected firmware fault at ${stage}`);
 if(process.env.JMAKE_FIRMWARE_TEST_PAUSE===stage) {if(process.env.JMAKE_FIRMWARE_TEST_MARKER)await fs.writeFile(process.env.JMAKE_FIRMWARE_TEST_MARKER,String(process.pid));await new Promise(()=>{setInterval(()=>{},1000)})}
}});
