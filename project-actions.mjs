// GitHub-hosted runner 用。公開ログは件数だけ、Project の書き込みはスケジュールと明示した手動実行だけ。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { inspect, attach, readPair, syncOne } from "./sync-project.mjs";
import { compact, open, seal } from "./project-state.mjs";

const repo = "radiann-kswg/100BeautiesLaboratory";
const branch = "project-2-state";
const file = "baseline.enc";

// 保存用の操作は本体の GITHUB_TOKEN に限定する。個人トークンを git に設定しない。
function api(path, body) {
  const args = ["api", "repos/"+repo+"/"+path];
  if (body) args.push("--method","PUT","--input","-");
  return JSON.parse(execFileSync("gh",args,{
    env:{...process.env,GH_TOKEN:process.env.STATE_TOKEN},
    encoding:"utf8",stdio:["pipe","pipe","pipe"],timeout:30000,
    input:body && JSON.stringify(body)
  }));
}

function current() {
  assert.equal(api("git/ref/heads/main").object.sha,process.env.GITHUB_SHA,"main changed");
}

function checkScopes() {
  const headers=execFileSync("gh",["api","--include","--silent","user"],{
    encoding:"utf8",stdio:["pipe","pipe","pipe"],timeout:30000
  });
  const scopes=new Set((headers.match(/^x-oauth-scopes:[ \t]*([^\r\n]*)/im)?.[1]??"").split(",").map(x=>x.trim()));
  assert(scopes.has("repo") || (scopes.has("project") && scopes.has("public_repo")),"token scopes");
}

function load(key) {
  const data = api("contents/"+file+"?ref="+branch);
  assert(data.sha && data.encoding === "base64");
  return {sha:data.sha,state:open(Buffer.from(data.content,"base64").toString("ascii").trim(),key)};
}

function save(previous, state, key) {
  if (isDeepStrictEqual(state,previous.state)) return;
  current();
  const content = Buffer.from(seal(state,key)).toString("base64");
  const result = api("contents/"+file,{message:"Update encrypted Project #2 baseline",
    branch,sha:previous.sha,content});
  assert(result.content?.sha);
  const check = load(key);
  assert(check.sha === result.content.sha && isDeepStrictEqual(check.state,state));
}

const live = {inspect,attach,readPair,syncOne,current,log:console.log};
function count(label,items) { return label+"="+items.length; }

export function reconcile(state, apply, ops=live) {
  // 追加前・変更直前・変更後に再取得し、古い候補や応答不明の操作を再送しない。
  const scan = () => {
    const r = ops.inspect(state,true);
    assert(!r.conflicts.length,"card conflict");
    return r;
  };
  let r = scan();
  const pending = r.pending;
  let added=0, restored=0, toIssue=0, toProject=0;
  if (apply) {
    assert(r.writable,"project access");
    let attachFailed=0;
    for (const item of pending) {
      ops.current();
      if (ops.attach(item,state)) {
        if (item.action==="restore") restored++;
        else added++;
      } else attachFailed++;
    }
    if (pending.length) r=scan();
    if (r.pending.length) {
      // 公開ログは件数だけの原則は維持し、内訳（追加／復帰／適用失敗）だけを残す。
      ops.log("Pending remains: total="+r.pending.length
        +" add="+r.pending.filter(x=>x.action==="add").length
        +" restore="+r.pending.filter(x=>x.action==="restore").length
        +" attachFailed="+attachFailed);
    }
    assert(!r.pending.length,"pending");
    const changes=r.statusSync.changes;
    for (const change of changes) {
      ops.current();
      if (ops.syncOne(change)) {
        if (change.write==="issue") toIssue++;
        else toProject++;
      }
    }
    if (changes.length) r=scan();
    assert(!r.pending.length && !r.statusSync.changes.length,"new changes");
  } else {
    for (const change of r.statusSync.changes) ops.readPair(change);
  }
  const {stats,daily,statusSync:s}=r;
  ops.log(["linked="+stats.linked,"history="+stats.history,"openIssues="+stats.openIssues,
    "openPRs="+stats.openPRs,count("pending",r.pending),"added="+added,"restored="+restored,
    "matched="+s.matched,count("changes",s.changes),count("held",s.held),
    "issueToProject="+toProject,"projectToIssue="+toIssue,"drafts="+daily.drafts,
    "incomplete="+daily.incomplete,"duplicates="+daily.duplicateTitles,
    count("missingViews",daily.missingViews),"viewsChanged="+(state.daily.viewHash!==daily.viewHash),
    "draftsChanged="+(state.daily.draftHash!==daily.draftHash)].join(" "));
  const alert = s.held.length || daily.incomplete || daily.duplicateTitles || daily.missingViews.length;
  return {alert:!!alert, next:compact({...state, statusBase:s.nextBase,archivedClosed:r.archivedClosed,daily})};
}

function main() {
  const e=process.env;
  assert(e.GITHUB_ACTIONS==="true" && e.GITHUB_REPOSITORY===repo && e.GITHUB_REF==="refs/heads/main");
  assert(["schedule","workflow_dispatch"].includes(e.GITHUB_EVENT_NAME));
  assert(e.STATE_TOKEN && e.PROJECT_SYNC_KEY);
  const key=Buffer.from(e.PROJECT_SYNC_KEY,"base64");
  delete e.PROJECT_SYNC_KEY;
  assert.equal(key.length,32);
  current();
  const previous=load(key);
  console.log("Encrypted baseline verified. Matched records="+Object.keys(previous.state.statusBase).length);
  if (e.SYNC_MODE==="verify" && e.GITHUB_EVENT_NAME==="workflow_dispatch") return;
  if (!e.GH_TOKEN) {
    console.error("::error::PROJECT_SYNC_TOKEN is missing. No changes made.");
    process.exitCode=1;
    return;
  }
  checkScopes();
  const apply=e.GITHUB_EVENT_NAME==="schedule" || e.SYNC_MODE==="apply";
  const result=reconcile(previous.state,apply);
  if (apply) save(previous,result.next,key);
  if (result.alert) {
    console.error("::error::Check held statuses or catalog differences. No changes to affected items.");
    process.exitCode=3;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try { main(); }
  catch (err) {
    // gh の応答、本文、コマンド引数、環境変数を出力しない。
    // sync-project 側で安全な分類に変換済みの文言と、再照合を求める内部文言だけは通し、
    // それ以外は従来どおり汎用文に置き換える。
    const message = String(err?.message ?? "");
    const safe = message.length<=200 && (
      /^(card conflict|project access|pending|new changes|main changed|token scopes)$/.test(message)
      || /失敗（(権限不足|利用制限|認証エラー|クエリ不整合|通信または応答エラー)）/.test(message)
      || /再照合(してください|が必要です)/.test(message));
    const reason = safe ? message : "check credentials, API, project configuration or encrypted baseline";
    console.error("::error::Project #2 sync stopped: "+reason+". Recheck before retrying.");
    process.exitCode=1;
  }
}
