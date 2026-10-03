import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const SIM_DIR=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const ROOT_DIR=resolve(SIM_DIR,'..');
export function loadEnvironment(){const file=resolve(ROOT_DIR,'.env');if(existsSync(file))process.loadEnvFile(file);}
export function runtimePath(name:string){const dir=resolve(SIM_DIR,'.runtime');mkdirSync(dir,{recursive:true,mode:0o700});return resolve(dir,name);}
export function settings(){return {uri:process.env.SPACETIMEDB_URI??'ws://127.0.0.1:3100',database:process.env.SPACETIMEDB_DATABASE??'traycer-agent-sim',model:process.env.OPENAI_MODEL??'gpt-6-luna'};}
export function readToken(path:string):string|undefined {if(!existsSync(path))return;return JSON.parse(readFileSync(path,'utf8')).token;}
export function saveToken(path:string,token:string){writeFileSync(path,JSON.stringify({token}),{mode:0o600});}
