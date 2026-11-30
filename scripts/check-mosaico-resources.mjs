import {readFile,writeFile} from 'node:fs/promises';
import {evaluateMosaico} from './live-resource-evidence.mjs';
const [log,settings,output]=process.argv.slice(2);
if(!log||!settings||!output)throw new Error('Usage: node scripts/check-mosaico-resources.mjs SERIAL.log LIMITS.json OUTPUT.json');
const limits=JSON.parse(await readFile(settings,'utf8'));
const result=evaluateMosaico(await readFile(log,'utf8'),limits);
await writeFile(output,JSON.stringify({format:'bansayo-mosaico-resource-evaluation-v1',limits,...result},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(result,null,2));
if(!result.passed)process.exitCode=1;
