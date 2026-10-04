import { DbConnection } from './module_bindings';
import { readToken, saveToken, runtimePath, settings } from './environment';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
export type Connection=DbConnection;
export async function connect(options:{observer?:boolean;tokenFile?:string;subscribe?:boolean}={}):Promise<DbConnection>{
  const {uri,database}=settings(),tokenFile=options.tokenFile??runtimePath(`identity-${new URL(uri).host.replace(/[^a-z0-9]/gi,'_')}-${database}${options.observer?'-viewer':''}.json`);
  return new Promise((resolve,reject)=>{
    let connection:DbConnection|undefined;
    const timeout=setTimeout(()=>{connection?.disconnect();reject(Error('Database connection timed out'));},15000);
    connection=DbConnection.builder().withUri(uri).withDatabaseName(database).withToken(readToken(tokenFile)).onConnect((conn,_identity,token)=>{saveToken(tokenFile,token);clearTimeout(timeout);resolve(conn);}).onConnectError((_ctx,error)=>{clearTimeout(timeout);reject(error);}).build();
  });
}
export async function bootstrapOperator(conn:DbConnection):Promise<void>{
  // Reuse the identity's existing operator grant before invoking the logged-in CLI.
  let access:ReturnType<ReturnType<DbConnection['subscriptionBuilder']>['subscribe']>|undefined;
  try {
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Operator access check timed out')),15000);
      access=conn.subscriptionBuilder().onApplied(()=>{clearTimeout(timer);resolve()}).onError(ctx=>{clearTimeout(timer);reject(ctx.event)}).subscribe('SELECT * FROM my_access');
    });
    if(conn.db.myAccess.id.find('self')?.allowed)return;
  } finally {access?.unsubscribe();}
  const {uri,database}=settings(),server=uri.replace(/^ws:/,'http:').replace(/^wss:/,'https:');
  await promisify(execFile)('spacetime',['call',database,'grant_operator',JSON.stringify(conn.identity!.toHexString()),'--server',server,'--no-config'],{cwd:runtimePath('..'),timeout:15000});
}
export async function subscribe(conn:DbConnection,runId?:string,worker=false):Promise<void>{
  if(runId&&!/^[-a-zA-Z0-9_]{1,80}$/.test(runId))throw Error('Invalid run ID');
  const names=['sim_run','sim_student','sim_inspection','sim_tray_item','sim_conversation','sim_invitation','sim_message','sim_waste_event','sim_activity_event','sim_visit_summary'];
  const queries=names.map(name=>`SELECT * FROM ${name}${runId?` WHERE run_id = '${runId}'`:''}`);
  if(worker)queries.push('SELECT * FROM worker_jobs','SELECT * FROM worker_attempts');
  await new Promise<void>((resolve,reject)=>{conn.subscriptionBuilder().onApplied(()=>resolve()).onError(ctx=>reject(ctx.event)).subscribe(queries);});
}
