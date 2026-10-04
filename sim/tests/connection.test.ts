import {expect,it,vi} from 'vitest';
const cli=vi.hoisted(()=>vi.fn((...args:any[])=>args.at(-1)(null,'','')));
vi.mock('node:child_process',()=>({execFile:cli}));
import {bootstrapOperator} from '../src/connection';
function connection(allowed:boolean){
  const unsubscribe=vi.fn();let applied:()=>void=()=>{};
  const builder={onApplied:vi.fn((fn:()=>void)=>{applied=fn;return builder}),onError:vi.fn(()=>builder),subscribe:vi.fn(()=>{queueMicrotask(applied);return {unsubscribe}})};
  return {conn:{subscriptionBuilder:()=>builder,db:{myAccess:{id:{find:()=>({allowed})}}},identity:{toHexString:()=> 'fixture-identity'}},unsubscribe};
}
it('reuses an existing operator grant without invoking the CLI',async()=>{
  cli.mockClear();const c=connection(true);await bootstrapOperator(c.conn as any);expect(cli).not.toHaveBeenCalled();expect(c.unsubscribe).toHaveBeenCalledOnce();
});
it('uses the logged-in CLI when the current identity has no grant',async()=>{
  cli.mockClear();const c=connection(false);await bootstrapOperator(c.conn as any);expect(cli).toHaveBeenCalledOnce();expect(cli.mock.calls[0][1]).toContain('grant_operator');expect(c.unsubscribe).toHaveBeenCalledOnce();
});
