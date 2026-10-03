import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadEnvironment, settings, ROOT_DIR, SIM_DIR } from '../src/environment';
loadEnvironment();const {uri,database}=settings();
execFileSync(resolve(ROOT_DIR,'node_modules/.bin/tsc'),['--project',resolve(SIM_DIR,'spacetimedb/tsconfig.json')],{stdio:'inherit'});
execFileSync('spacetime',['publish',database,'--module-path',resolve(SIM_DIR,'spacetimedb'),'--server',uri.replace(/^ws:/,'http:').replace(/^wss:/,'https:'),'--yes=remote,skip-login'],{stdio:'inherit'});
execFileSync('spacetime',['generate','--module-path',resolve(SIM_DIR,'spacetimedb'),'--lang','typescript','--out-dir',resolve(SIM_DIR,'src/module_bindings'),'--yes'],{stdio:'inherit'});
