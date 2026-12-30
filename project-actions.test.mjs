import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {reconcile} from "./project-actions.mjs";
import {seal,open,compact} from "./project-state.mjs";
import {projectId} from "./sync-project.mjs";

const base={I_example:{item:"PVTI_example",option:"f75ad846"}};
const daily={viewHash:"v",draftHash:"d",incomplete:0,duplicateTitles:0,missingViews:[]};
const state={projectId,statusBase:base,archivedClosed:["a"],daily};
const result={stats:{},writable:true,conflicts:[],pending:[],daily,archivedClosed:["a"],
  statusSync:{matched:1,changes:[],held:[],nextBase:base}};
const fake={inspect:()=>result,log:()=>{},current:()=>{},attach:assert.fail,syncOne:assert.fail};

test("保存対象を限定し、破損と別の鍵を拒否する",()=>{
  const key=randomBytes(32);
  const value=seal({...state,body:"ignored",progressStamps:{}},key);
  assert.deepEqual(open(value,key),state);
  assert.throws(()=>open(value,randomBytes(32)));
  const damaged=Buffer.from(value,"base64");
  damaged[40]^=1;
  assert.throws(()=>open(damaged.toString("base64"),key));
  assert.throws(()=>compact({...state,projectId:"wrong"}));
});

test("照合モードは登録・復帰・Status の書き込みを行わない",()=>{
  let verified=0;
  reconcile(state,false,{...fake,inspect:()=>({...result,pending:[{}],
    statusSync:{...result.statusSync,changes:[{}]}}),readPair:()=>verified++});
  assert.equal(verified,1);
});

test("登録と復帰を先に行い、再照合して片側だけを同期し、再実行では書き込まない",()=>{
  const order=[];
  let pending=[{action:"add"},{action:"restore"}],changes=[{write:"project"},{write:"issue"}];
  const ops={...fake,inspect:()=>({...result,pending,statusSync:{...result.statusSync,changes}}),
    attach:x=>{order.push(x.action);pending=pending.filter(y=>y!==x);return true},
    syncOne:x=>{order.push(x.write);changes=changes.filter(y=>y!==x);return true}};
  assert.deepEqual(reconcile(state,true,ops),{next:state,alert:false});
  reconcile(state,true,ops);
  assert.deepEqual(order,["add","restore","project","issue"]);
});

test("登録・復帰が残ったら、停止前に件数の内訳だけをログへ残す",()=>{
  const lines=[];
  const stuck={...result,pending:[{action:"add"},{action:"restore"}]};
  const ops={...fake,inspect:()=>stuck,log:x=>lines.push(x),attach:()=>false};
  assert.throws(()=>reconcile(state,true,ops),/pending/);
  assert(lines.some(x=>x==="Pending remains: total=2 add=1 restore=1 attachFailed=2"));
});

test("競合の一致点は維持して報告し、台帳に書き込まない",()=>{
  const held={...result,statusSync:{...result.statusSync,held:[{}]}};
  const r=reconcile(state,true,{...fake,inspect:()=>held});
  assert(r.alert);
  assert.deepEqual(r.next.statusBase,base);
  assert(reconcile(state,true,{...fake,inspect:()=>({...result,daily:{...daily,incomplete:1}})}).alert);
});

test("取得中に対象・権限・main が変わったら停止。応答不明でも再送しない",()=>{
  for (const r of [{...result,writable:false},{...result,conflicts:[{}]}])
    assert.throws(()=>reconcile(state,true,{...fake,inspect:()=>r}),/access|conflict/);
  const inspect=()=>({...result,pending:[{action:"add"}]});
  assert.throws(()=>reconcile(state,true,{...fake,inspect,current:()=>{throw Error("main changed")}}),/main changed/);
  let calls=0;
  assert.throws(()=>reconcile(state,true,{...fake,inspect,attach:()=>{calls++;return true}}),/pending/);
  assert.equal(calls,1);
});
