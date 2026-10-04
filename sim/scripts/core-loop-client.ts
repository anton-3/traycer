import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ROOT_DIR} from '../src/environment';
export const runtime=resolve(ROOT_DIR,'.runtime/core-loop');
export async function api(path:string,data?:unknown){
  const response=await fetch('http://127.0.0.1:8787'+path,{method:data===undefined?'GET':'POST',headers:data===undefined?{}:{'Content-Type':'application/json',Authorization:'Bearer '+readFileSync(resolve(runtime,'internal-token'),'utf8').trim()},body:data===undefined?undefined:JSON.stringify(data)});
  const body=await response.json();if(!response.ok)throw Error(body.error??response.statusText);return body;
}
