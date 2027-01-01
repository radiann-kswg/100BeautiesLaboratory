import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {reconcile,publicReason} from "./project-actions.mjs";
import {seal,open,compact} from "./project-state.mjs";
import {projectId,attach} from "./sync-project.mjs";

const base={I_example:{item:"PVTI_example",option:"f75ad846"}};
const daily={viewHash:"v",draftHash:"d",incomplete:0,duplicateTitles:0,missingViews:[]};
const state={projectId,statusBase:base,archivedClosed:["a"],daily};
const result={stats:{},writable:true,conflicts:[],pending:[],daily,archivedClosed:["a"],
  statusSync:{matched:1,changes:[],held:[],nextBase:base}};
const fake={wait:()=>{},inspect:()=>result,log:()=>{},current:()=>{},attach:assert.fail,syncOne:assert.fail};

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

// 実際の attach で直前の再取得と書き込みを分け、API への送信回数まで検証する。
const add={action:"add",id:"PR_one",repo:"R_kgDOWkR3qA",closed:true,url:"https://example.invalid/one"};
const restore={...add,id:"I_two",action:"restore",closed:false,item:"PVTI_two",url:"https://example.invalid/two"};
const readError="GitHub 読み取り失敗（通信または応答エラー）。再照合が必要です";

function scenario(snapshots) {
  const writes=[], waits=[], logs=[];
  const ops={...fake,wait:ms=>waits.push(ms),log:x=>logs.push(x),
    inspect:()=>{
      assert(snapshots.length,"unexpected extra read");
      const next=snapshots.shift();
      if (next instanceof Error) throw next;
      return {...result,...next};
    },
    attach:(x,previous,refresh)=>attach(x,previous,refresh??ops.inspect,(_query,vars)=>{
      writes.push(vars.id);
      const action=x.item?"unarchiveProjectV2Item":"addProjectV2ItemById";
      return {[action]:{item:{id:x.item??"PVTI_one",content:{id:x.id}}}};
    })};
  return {ops,writes,waits,logs};
}

test("追加と復帰の反映が遅れても再送せず、最後の照合後にだけ Status へ進む",()=>{
  const first={pending:[add,restore]}, second={pending:[restore]};
  const change={write:"issue"};
  const {ops,writes,waits,logs}=scenario([
    first, first, {...second,conflicts:[add.url]}, second, second, second,
    {statusSync:{...result.statusSync,changes:[change]}}, {}
  ]);
  ops.syncOne=x=>{writes.push(x.write);return true};
  assert.deepEqual(reconcile(state,true,ops),{next:state,alert:false});
  assert.deepEqual(writes,[add.id,restore.item,"issue"]);
  assert.deepEqual(waits,[2000,2000,5000]);
  assert.match(logs.at(-1),/pending=0 added=1 restored=1 .*issueToProject=0 projectToIssue=1/);
  assert(!logs.join("").includes("example.invalid"));
});

test("登録済みのカードが一覧に遅れて現れる場合も追加は1回だけ",()=>{
  const pending={pending:[add]};
  const {ops,writes,waits}=scenario([pending,pending,pending,{conflicts:[add.url]},{}]);
  assert.equal(reconcile(state,true,ops).alert,false);
  assert.deepEqual(writes,[add.id]);
  assert.deepEqual(waits,[2000,5000]);
});

test("直前に別経路で登録済みなら送信せず、残った新規案件も勝手に追加しない",()=>{
  const {ops,writes,waits,logs}=scenario([{pending:[add]},{},{pending:[restore]}]);
  assert.throws(()=>reconcile(state,true,ops),/pending/);
  assert.deepEqual(writes,[]);
  assert.deepEqual(waits,[]);
  assert.match(logs.at(-1),/total=1 add=0 restore=1/);
});

test("反映されない場合は上限で停止し、集計に対象の情報を含めない",()=>{
  const pending={pending:[add]};
  const {ops,writes,waits,logs}=scenario(Array(6).fill(pending));
  assert.throws(()=>reconcile(state,true,ops),/pending/);
  assert.deepEqual(writes,[add.id]);
  assert.deepEqual(waits,[2000,5000,10000]);
  assert.match(logs.at(-1),/total=1 add=1 restore=0/);
  assert(!logs.some(line=>line.includes(add.id)||line.includes(add.url)));
});

test("反映待ち中も権限・候補・別カードの競合を無視しない",()=>{
  const first={pending:[add,restore]};
  for (const [unsafe,reason] of [
    [{writable:false},/project access/],
    [{pending:[{...add,closed:false}]},/candidate changed/],
    [{conflicts:[add.url,restore.url]},/card conflict/]
  ]) {
    const {ops,writes,waits}=scenario([first,first,unsafe]);
    assert.throws(()=>reconcile(state,true,ops),reason);
    assert.deepEqual(writes,[add.id]);
    assert.deepEqual(waits,[]);
  }
});

test("一時的な読み取りエラーは走査だけやり直し、権限・認証・更新エラーは再試行しない",()=>{
  const pending={pending:[add]};
  const {ops,writes,waits}=scenario([new Error(readError),pending,pending,new Error(readError),{}]);
  assert.equal(reconcile(state,true,ops).alert,false);
  assert.deepEqual(writes,[add.id]);
  assert.deepEqual(waits,[2000,2000]);
  for (const message of [readError.replace("読み取り","更新"),readError.replace("通信または応答エラー","権限不足"),
    readError.replace("通信または応答エラー","認証エラー"),readError.replace("通信または応答エラー","利用制限"),
    readError.replace("通信または応答エラー","クエリ不整合"),"unknown"]) {
    const failing=scenario([new Error(message)]);
    assert.throws(()=>reconcile(state,true,failing.ops),{message});
    assert.deepEqual(failing.waits,[]);
  }
});

test("応答不明の更新は再送せず、待機中に main が進んだら停止する",()=>{
  const pending={pending:[add]};
  const lost=scenario([pending]);
  let calls=0;
  lost.ops.attach=()=>{calls++;throw Error("適用結果が不明です。再照合してください")};
  assert.throws(()=>reconcile(state,true,lost.ops),/適用結果/);
  assert.equal(calls,1);
  const {ops,writes,waits}=scenario([pending,pending,pending,{}]);
  ops.current=()=>{if(waits.length)throw Error("main changed")};
  assert.throws(()=>reconcile(state,true,ops),/main changed/);
  assert.deepEqual(writes,[add.id]);
});

test("一覧取得中の変化は読み直し、照合モードでも更新処理を起動しない",()=>{
  const {ops,writes,waits}=scenario([new Error("取得中に一覧が変化しました"),
    new Error("取得漏れまたは重複"),{pending:[add]}]);
  ops.current=assert.fail;
  assert.equal(reconcile(state,false,ops).alert,false);
  assert.deepEqual(waits,[2000,5000]);
  assert.deepEqual(writes,[]);
});

test("一時的な読み取り失敗や同じカードの競合が続けば書き込みを増やさず停止する",()=>{
  for (const [failure,reason] of [[new Error(readError),/通信または応答/],[{conflicts:[add.url]},/card conflict/]]) {
    const first={pending:[add,restore]};
    const {ops,writes,waits}=scenario([first,first,...Array(4).fill(failure)]);
    assert.throws(()=>reconcile(state,true,ops),reason);
    assert.deepEqual(writes,[add.id]);
    assert.deepEqual(waits,[2000,5000,10000]);
  }
});

test("対象外の連携先があれば alert にし、件数だけをログへ出す",()=>{
  const lines=[];
  const ops={...fake,inspect:()=>({...result,stats:{excludedPrivate:2}}),log:x=>lines.push(x)};
  const r=reconcile(state,true,ops);
  assert(r.alert);
  assert(lines.some(x=>x.includes("excludedPrivate=2")));
});

test("一部が対象外でも公開案件は同期し、対象外の一致点と警告を残す",()=>{
  const active = {item:"PVTI_active",option:"08afe404"};
  const nextBase = {...base,I_active:active};
  const partial = {stats:{linked:15,excludedPrivate:1}};
  const {ops,writes,logs}=scenario([
    {...partial,statusSync:{...result.statusSync,changes:[{write:"project"}]}},
    {...partial,statusSync:{...result.statusSync,nextBase}}
  ]);
  ops.syncOne=x=>{writes.push(x.write);return true};
  const r=reconcile(state,true,ops);
  assert.deepEqual(writes,["project"]);
  assert(r.alert);
  assert.deepEqual(r.next.statusBase,nextBase);
  assert.match(logs.at(-1),/linked=15 excludedPrivate=1 .*issueToProject=1 projectToIssue=0/);
});

test("公開ログには既知の分類だけを通し、応答や本文を含む例外は伏せる",()=>{
  assert.equal(publicReason(Error(readError)),readError);
  assert.equal(publicReason(Error("適用直前に候補が変化しました")),"candidate changed");
  assert.equal(publicReason(Error("連携先の構成が変わりました")),"linked repositories changed");
  assert.equal(publicReason(Error("連携先を取得できません")),"incomplete linked repositories");
  assert.equal(publicReason(Error("連携先の再取得に失敗しました")),"linked repository recheck failed");
  assert.equal(publicReason(Error("同期対象が変化しました")),"candidate changed");
  assert.equal(publicReason(Error("連携先の識別子・名前・公開範囲が変わりました")),"linked repository identity changed");
  for (const msg of [readError+" extra","extra 再照合してください","extra\n::warning::pending"]) {
    assert.equal(publicReason(Error(msg)),"check credentials, API, project configuration or encrypted baseline");
  }
});
