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
    for (const item of pending) {
      ops.current();
      if (ops.attach(item,state)) {
        if (item.action==="restore") restored++;
        else added++;
      }
    }
    if (pending.length) r=scan();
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
    const reason = /^(card conflict|project access|pending|new changes|main changed|token scopes)$/.test(err.message)
      ? err.message : "check credentials, API, project configuration or encrypted baseline";
    console.error("::error::Project #2 sync stopped: "+reason+". Recheck before retrying.");
    process.exitCode=1;
  }
}
