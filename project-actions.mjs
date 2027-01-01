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

// 各走査の待ち時間。同期 CLI のため、待機中に別の操作を走らせない。
const delays = [2000, 5000, 10000];
function wait(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
}
const live = {inspect,attach,readPair,syncOne,current,log:console.log,wait};
function count(label,items) { return label+"="+items.length; }

const temporaryReads = new Set([
  "GitHub 読み取り失敗（通信または応答エラー）。再照合が必要です",
  "取得中に一覧が変化しました",
  "取得漏れまたは重複"
]);

// 再試行の境界は読み取りだけ。登録・復帰・Status 更新や保存を再送しない。
function scanProject({state,apply,ops,written,skipped,phase}) {
  let retries=0;
  function retry(reason) {
    if (retries===delays.length) return false;
    const ms=delays[retries++];
    ops.log("Project read retry: reason="+reason+" attempt="+retries+" waitMs="+ms+" phase="+phase);
    ops.wait(ms);
    if (apply) ops.current();
    return true;
  }
  for (;;) {
    let r;
    try { r=ops.inspect(state,phase!=="beforeAttach"); }
    catch (err) {
      if (!temporaryReads.has(err.message) || !retry("read")) throw err;
      continue;
    }
    if (apply) assert(r.writable,"project access");
    // 追加直後はカードがまだ見えない、または既定 Status の反映前のことがある。
    // 今回書き込んだ対象だけを待ち、別カードの競合や候補の変化は即時停止する。
    assert(r.conflicts.every(url=>written.has(url)),"card conflict");
    let waiting=false;
    for (const item of r.pending) {
      if (!written.has(item.url)) continue;
      assert(isDeepStrictEqual(item,written.get(item.url)),"candidate changed");
      waiting=true;
    }
    if (r.conflicts.length) {
      if (retry("card")) continue;
      throw new Error("card conflict");
    }
    if (waiting && retry("pending")) continue;
    // 次の候補の直前照合では、まだ処理していない分は残っていてよい。
    if (waiting || (phase==="afterAttach" && r.pending.length)) {
      ops.log("Pending remains: total="+r.pending.length
        +" add="+r.pending.filter(x=>x.action==="add").length
        +" restore="+r.pending.filter(x=>x.action==="restore").length
        +" attachFailed="+skipped);
      throw new Error("pending");
    }
    return r;
  }
}

export function reconcile(state, apply, ops=live) {
  const written=new Map();
  let added=0, restored=0, toIssue=0, toProject=0, skipped=0;
  const scan = phase => scanProject({state,apply,ops,written,skipped,phase});
  let r = scan("initial");
  const pending = r.pending;
  if (apply) {
    for (const item of pending) {
      ops.current();
      if (ops.attach(item,state,()=>scan("beforeAttach"))) {
        written.set(item.url,item);
        if (item.action==="restore") restored++;
        else added++;
      } else skipped++; // 直前の照合で対象外になった件数。従来のログ名を維持する。
    }
    if (pending.length) r=scan("afterAttach");
    const changes=r.statusSync.changes;
    for (const change of changes) {
      ops.current();
      if (ops.syncOne(change)) {
        if (change.write==="issue") toIssue++;
        else toProject++;
      }
    }
    if (changes.length) r=scan("afterSync");
    assert(!r.pending.length && !r.statusSync.changes.length,"new changes");
  } else {
    for (const change of r.statusSync.changes) ops.readPair(change);
  }
  const {stats,daily,statusSync:s}=r;
  ops.log(["linked="+stats.linked,"excludedPrivate="+(stats.excludedPrivate??0),"history="+stats.history,"openIssues="+stats.openIssues,
    "openPRs="+stats.openPRs,count("pending",r.pending),"added="+added,"restored="+restored,
    "matched="+s.matched,count("changes",s.changes),count("held",s.held),
    "issueToProject="+toProject,"projectToIssue="+toIssue,"drafts="+daily.drafts,
    "incomplete="+daily.incomplete,"duplicates="+daily.duplicateTitles,
    count("missingViews",daily.missingViews),"viewsChanged="+(state.daily.viewHash!==daily.viewHash),
    "draftsChanged="+(state.daily.draftHash!==daily.draftHash)].join(" "));
  const alert = s.held.length || daily.incomplete || daily.duplicateTitles || daily.missingViews.length || stats.excludedPrivate;
  return {alert:!!alert, next:compact({...state, statusBase:s.nextBase,archivedClosed:r.archivedClosed,daily})};
}

// 既知の固定文言だけを公開可能にする。API 応答や引数を含む例外は通さない。
export function publicReason(err) {
  const message=String(err?.message??"");
  if (/^(card conflict|candidate changed|project access|pending|new changes|main changed|token scopes)$/.test(message)
      || /^(GitHub 読み取り|Project 更新)失敗（(権限不足|利用制限|認証エラー|クエリ不整合|通信または応答エラー)）。再照合が必要です$/.test(message)
      || /^(適用結果が不明です|同期直前に変更がありました|(?:Issue|Project) Status 更新の応答が不明です)。再照合してください$/.test(message)
      || temporaryReads.has(message)) return message;
  const known=new Map([
    ["適用直前に候補が変化しました","candidate changed"],
    ["権限不足または案件の状態に矛盾があります","project access or card conflict"],
    ["GitHub の応答が不完全です","incomplete API response"],
    ["確認中に元案件が変化しました","source changed"],
    ["閲覧不能または重複カードがあります","unavailable or duplicate card"],
    ["Status 更新後の照合に失敗しました","status verification"],
    ["連携先の構成が変わりました","linked repositories changed"],
    ["連携先を取得できません","incomplete linked repositories"],
    ["連携先の再取得に失敗しました","linked repository recheck failed"],
    ["同期対象が変化しました","candidate changed"],
    ["連携先の識別子・名前・公開範囲が変わりました","linked repository identity changed"]
  ]);
  return known.get(message)??"check credentials, API, project configuration or encrypted baseline";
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
    console.error("::error::Check excludedPrivate, held statuses or catalog differences. No changes to affected items.");
    process.exitCode=3;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  try { main(); }
  catch (err) {
    const reason = publicReason(err);
    console.error("::error::Project #2 sync stopped: "+reason+". Recheck before retrying.");
    process.exitCode=1;
  }
}
