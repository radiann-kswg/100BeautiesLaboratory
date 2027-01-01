// 百花繚乱研究所 Project #2 専用。引数なしは照合のみ。Actions の入口は project-actions.mjs。
// --check-status は Chrome 反映前の再照合。--record は一致した状態だけを次回の基準にする。
// --sync-status は API で Status だけを反映する場合。--apply は案件登録・復帰専用。
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectId = "PVT_kwHOBDTrAc4BvxMj";
const owner = "radiann-kswg";
const statusField = "PVTSSF_lAHOBDTrAc4BvxMjzhtwHg0";
// Issue 本体 ↔ Project #2。終了状態と名称未確認の選択肢には書き込まない。
const stages = [
  {issue:"Backlog",     category:"backlog", project:"Backlog",     option:"f75ad846"},
  {issue:"Todo",        category:"planned", project:"To Do",       option:"08afe404"},
  {issue:"In progress", category:"started", project:"In progress", option:"47fc9ee4"},
  {issue:"In review",   category:"started", project:"In review",   option:"4cc61d42"}
];
const start = Date.parse("2026-12-17T01:20:00Z"); // 監視開始前に終了したままの履歴は除く
// 本体と既存の連携先を固定する。新しいリンクを自動的に許可しない。
const allowed = new Map([
  ["R_kgDOWkR3qA", "100BeautiesLaboratory"],
  ["R_kgDOV7HQ0Q", "radiann-kswg"],
  ["R_kgDOVz0ung", "100BeautiesLab_ShapeChangerAI"],
  ["R_kgDOUh5O_g", "NTsSphereChaser"],
  ["R_kgDOUMueww", "NTsLotteryEngine"],
  ["R_kgDOUDer-Q", "JsonCharacterDB-Framework"],
  ["R_kgDOTfrp6Q", "Tarot-byFateLineDealer"],
  ["R_kgDOTXFbIg", "100BeautiesLab-CharacterVRMs"],
  ["R_kgDOTSa7Ng", "APHRNTs_100"],
  ["R_kgDOSuj8yw", "100BeautiesLab_GeneratorsAI"],
  ["R_kgDOSm6NVA", "NumberTales-MisskeyAIBot"],
  ["R_kgDOSghL3A", "100BeautiesLab_CreationsAI"],
  ["R_kgDOQQRdbA", "RadianNs_WebSite"],
  ["R_kgDOLwbyKg", "100BeautiesLab_CreationsDB"],
  ["R_kgDOHkNYJg", "NTsWallpaperEngine"],
  ["R_kgDOHeAMiQ", "Plus-Minus-NumberTales"],
]);
const cache = new URL("./.cache/", import.meta.url);
const file = new URL("project-2.json", cache);
const hash = data => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const page = "totalCount pageInfo{hasNextPage endCursor}";

// ローカルの一致点が失われたら新規カード扱いにしない。チェックサムは偶発的な破損の検出用。
function readState(raw) {
  let value;
  try { value = JSON.parse(raw); }
  catch { throw new Error("照合記録を読み取れません。正常なバックアップを復元してください"); }
  assert(value?.projectId === projectId, "別の Project の記録です");
  const {checksum, ...state} = value;
  assert(checksum === hash(state), "照合記録のチェックサムが一致しません");
  const base = state.statusBase;
  assert(base && typeof base === "object" && !Array.isArray(base), "Status の同期基準がありません");
  const cards = new Set();
  for (const [id, entry] of Object.entries(base)) {
    assert(id.startsWith("I_") && typeof entry?.item === "string" && entry.item.startsWith("PVTI_") &&
      !cards.has(entry.item) && stages.some(s => s.option === entry.option), "Status の同期基準が不正です");
    cards.add(entry.item);
  }
  return state;
}

function encodeState(state) {
  return JSON.stringify({...state, checksum:hash(state)}, null, 2) + "\n";
}

function query(source, variables = {}) {
  let response;
  try {
    response = JSON.parse(execFileSync("gh", ["api", "graphql", "--input", "-"], {
      input: JSON.stringify({ query: source, variables }), encoding: "utf8", timeout: 90000,
      maxBuffer: 16 * 1024 * 1024, stdio: ["pipe","pipe","pipe"]
    }));
  } catch (err) {
    // API の生のエラーには非公開情報が含まれ得るため、安全な分類だけを出す。
    const msg = String(err.stdout) + String(err.stderr);
    const category = /INSUFFICIENT_SCOPES|FORBIDDEN|not accessible|permission|not authorized|scope/i.test(msg) ? "権限不足" :
      /RATE_LIMITED|rate limit/i.test(msg) ? "利用制限" : /Bad credentials|HTTP 401/i.test(msg) ? "認証エラー" :
      /undefinedField|variableMismatch|GRAPHQL_VALIDATION_FAILED/i.test(msg) ? "クエリ不整合" : "通信または応答エラー";
    throw new Error((source.startsWith("mutation") ? "Project 更新" : "GitHub 読み取り") + "失敗（" + category + "）。再照合が必要です");
  }
  assert(response.data && !response.errors, "GitHub の応答が不完全です");
  return response.data;
}

// 部分取得やページ送り中の追加・重複を、欠落と誤認しない。
function collect(first, more) {
  const result = [], seen = new Set();
  let batch = first;
  for (;;) {
    assert(batch && batch.totalCount === first.totalCount && batch.nodes.every(x => x?.id), "取得中に一覧が変化しました");
    result.push(...batch.nodes);
    if (!batch.pageInfo.hasNextPage) break;
    const next = batch.pageInfo.endCursor;
    assert(next && !seen.has(next), "ページ送り失敗");
    seen.add(next);
    batch = more(next);
  }
  assert(result.length === first.totalCount && new Set(result.map(x => x.id)).size === result.length, "取得漏れまたは重複");
  return result;
}

// 認証によって一覧に見える非公開の連携先は許可リストに追加しない。
// 許可済みのうち公開を確認できないものだけを対象外の件数に含める。
function splitRepos(repos) {
  assert(repos.every(r => r?.id && ["PUBLIC","PRIVATE","INTERNAL"].includes(r.visibility)) &&
    new Set(repos.map(r => r.id)).size === repos.length, "連携先の構成が変わりました");
  const active = [], excluded = new Set(allowed.keys());
  for (const r of repos) {
    if (r.visibility !== "PUBLIC") continue;
    assert(allowed.has(r.id), "連携先の構成が変わりました");
    assert(r.nameWithOwner === owner + "/" + allowed.get(r.id), "連携先の識別子・名前・公開範囲が変わりました");
    active.push(r);
    excluded.delete(r.id);
  }
  return {active, excluded};
}

// 先頭ページで確定した公開先と照合する。途中の欠落・入れ替わり・非公開化は許容しない。
function checkRepos(repos, ids) {
  const {active} = splitRepos(repos);
  const expected = new Set(ids);
  assert(active.length === repos.length && active.length === expected.size &&
    active.every(r => expected.has(r.id)), "連携先の構成が変わりました");
}

function board(daily, send = query) {
  const selects = {status:"Status", focus:"Focus", category:"区分", release:"公開状況", work:"作品"};
  const fields = Object.entries(selects).map(([key, name]) =>
    key + ':fieldValueByName(name:"' + name + '"){...on ProjectV2ItemFieldSingleSelectValue{name optionId updatedAt}}').join(" ");
  const load = cursor => {
    const { user, viewer } = send(`query($cursor:String){viewer{login} user(login:"radiann-kswg"){projectV2(number:2){
      id public closed viewerCanUpdate field(name:"Status"){...on ProjectV2SingleSelectField{id options{id name}}}
      repositories(first:100){${page} nodes{id nameWithOwner visibility isArchived}}
      ${daily ? "views(first:100){totalCount nodes{number name filter}}" : ""}
      items(first:100,after:$cursor){${page} nodes{id type isArchived updatedAt ${fields}
        content{...on DraftIssue{id title} ...on Issue{id number url updatedAt lastEditedAt closed state status{id name category{key state}} repository{id visibility isArchived}}
          ...on PullRequest{id closed repository{id visibility}}}
      }}
    }}}`, {cursor});
    const p = user?.projectV2;
    assert(viewer.login === owner && p?.id === projectId && p.public && !p.closed, "アカウントか Project の状態が変わりました");
    assert(!p.repositories.pageInfo.hasNextPage && p.repositories.totalCount === p.repositories.nodes.length, "連携先を取得できません");
    const split = splitRepos(p.repositories.nodes);
    p.repositories.nodes = split.active;
    p.excludedRepos = split.excluded;
    return p;
  };
  const first = load(null);
  const ids = first.repositories.nodes.map(r => r.id);
  const items = collect(first.items, c => {
    const next = load(c);
    checkRepos(next.repositories.nodes,ids);
    return next.items;
  });
  assert(items.every(x => x.content?.id) && new Set(items.map(x => x.content.id)).size === items.length, "閲覧不能または重複カードがあります");
  return {items, repos:first.repositories.nodes, excluded:first.excludedRepos, writable:first.viewerCanUpdate, views:first.views, field:first.field};
}

function sources(repos, send = query) {
  const rows = [];
  const connection = kind => `${kind}(first:100,after:$cursor){${page} nodes{id number createdAt updatedAt closedAt closed}}`;
  function fetch(ids, fields) {
    const {nodes} = send(`query($ids:[ID!]!,$cursor:String){nodes(ids:$ids){...on Repository{
      id nameWithOwner visibility pushedAt ${fields}
    }}}`, {ids, cursor:null});
    checkRepos(nodes,ids);
    return nodes;
  }
  for (const r of fetch(repos.map(x => x.id), connection("issues")+" "+connection("pullRequests"))) {
    for (const kind of ["issues","pullRequests"]) {
      const records = collect(r[kind], cursor => {
        const {node} = send(`query($id:ID!,$cursor:String){node(id:$id){...on Repository{id visibility ${connection(kind)}}}}`, {id:r.id,cursor});
        assert(node?.id === r.id && node.visibility === "PUBLIC", "連携先の再取得に失敗しました");
        return node[kind];
      });
      for (const x of records) {
        assert(!x.closed || Number.isFinite(Date.parse(x.closedAt)), "終了日時を取得できません");
        rows.push({...x, repo:r.id, pushedAt:r.pushedAt, kind, url:"https://github.com/"+r.nameWithOwner+"/"+(kind==="issues"?"issues":"pull")+"/"+x.number});
      }
    }
  }
  assert(new Set(rows.map(x => x.id)).size === rows.length, "元案件に重複があります");
  return rows;
}

function reopenedAfterArchive(x, card, previous) {
  if (previous?.archivedClosed?.includes(card.id)) return true;
  const {node} = query(`query($id:ID!){node(id:$id){
    ...on Issue{timelineItems(itemTypes:[REOPENED_EVENT],last:1){nodes{...on ReopenedEvent{createdAt}}}}
    ...on PullRequest{timelineItems(itemTypes:[REOPENED_EVENT],last:1){nodes{...on ReopenedEvent{createdAt}}}}
  }}`, {id:x.id});
  const when = Date.parse(node.timelineItems.nodes[0]?.createdAt);
  return when >= start && when > Date.parse(card.updatedAt);
}

function compare(items, rows, previous, reopened = reopenedAfterArchive, excluded = new Set()) {
  const pending = [], conflicts = [], archivedClosed = [];
  const index = new Map(items.filter(i => i.type !== "DRAFT_ISSUE").map(i => [i.content.id,i]));
  for (const x of rows) {
    const card = index.get(x.id);
    index.delete(x.id);
    if (!card) {
      if (!x.closed || Date.parse(x.createdAt) >= start || Date.parse(x.closedAt) >= start)
        pending.push({action:"add", id:x.id, repo:x.repo, closed:x.closed, url:x.url});
      continue;
    }
    assert(card.content.repository.id === x.repo && card.content.repository.visibility === "PUBLIC" &&
      card.content.closed === x.closed, "確認中に元案件が変化しました");
    // Issue の区分と公開状況は任意。入力の有無にかかわらず状態と再開履歴を確認する。
    if (card.type !== "ISSUE" && (card.category || card.release)) conflicts.push(x.url);
    else if (card.isArchived) {
      if (x.closed) archivedClosed.push(card.id);
      else if (reopened(x, card, previous)) pending.push({action:"restore",id:x.id,repo:x.repo,closed:false,url:x.url,item:card.id});
      else conflicts.push(x.url); // 手動アーカイブの可能性
    } else if (!card.status || (card.status.name === "Done") !== x.closed) conflicts.push(x.url);
  }
  // 連携外と対象外の既存カードは集計のみ。新たな同期対象にはしない。
  const left = [...index.values()];
  assert(left.every(i => { const id = i.content.repository?.id; return id && (!allowed.has(id) || excluded.has(id)); }),
    "元案件を取得できません");
  const skipped = left.filter(i => excluded.has(i.content.repository.id));
  // 対象外の期間に一覧から消えたカードの終了・再開も推定しない。
  if (excluded.size) {
    const seen = new Set(items.map(i => i.id));
    const paused = new Set(skipped.map(i => i.id));
    for (const id of previous?.archivedClosed ?? [])
      if (!seen.has(id) || paused.has(id)) archivedClosed.push(id);
  }
  return {pending, conflicts, archivedClosed, outside:left.length - skipped.length, excludedCards:skipped.length};
}

// 時刻は再確認の手掛かりだけに使う。進捗の判断・チェックの変更はここでは行わない。
function progressReview(items, rows, previous, daily) {
  const cards = new Map(items.filter(i => i.type === "ISSUE" && !i.isArchived).map(i => [i.content.id,i]));
  const latestPR = new Map();
  for (const x of rows) {
    if (x.kind === "pullRequests" && x.updatedAt > (latestPR.get(x.repo) ?? "")) latestPR.set(x.repo,x.updatedAt);
  }
  const review = [], stamps = {};
  for (const x of rows) {
    const card = cards.get(x.id);
    if (!card || x.kind !== "issues" || x.closed || !allowed.has(x.repo)) continue;
    if (card.content.repository.id !== x.repo || card.content.repository.visibility !== "PUBLIC" ||
        card.content.closed || !card.status || card.status.name === "Done") continue;
    const status = card.status.name;
    const stamp = hash([card.id, status, card.content.status?.id, card.updatedAt, x.updatedAt, x.pushedAt, latestPR.get(x.repo)]);
    stamps[x.id] = stamp;
    if (daily || stamp !== previous?.progressStamps?.[x.id]) review.push({url:x.url, status});
  }
  return {review, stamps};
}

// ステータスは更新日時に現れない変更があるため、毎回、両方の現在値を直接比較する。
function statusPlan(boardState, rows, baseline = {}, excluded = new Set()) {
  const {field,items} = boardState;
  const changes = [], held = [], nextBase = {};
  let matched = 0;
  const known = field?.id === statusField && stages.every(s =>
    field.options.filter(o => o.name === s.project || o.id === s.option).length === 1 &&
    field.options.some(o => o.id === s.option && o.name === s.project));
  const sources = new Map(rows.filter(x => x.kind === "issues" && !x.closed).map(x => [x.id,x]));
  for (const card of items) {
    if (card.type !== "ISSUE") continue;
    const issue = card.content, repo = issue.repository;
    if (excluded.has(repo.id)) { // 対象外の連携先は同期せず、一致点だけを保持する。
      if (baseline[issue.id]) nextBase[issue.id] = baseline[issue.id];
      continue;
    }
    if (card.isArchived || !allowed.has(repo.id) || issue.closed) continue;
    const row = sources.get(issue.id);
    const url = "https://github.com/" + owner + "/" + allowed.get(repo.id) + "/issues/" + issue.number;
    assert(row && row.repo === repo.id && row.url === url && issue.url === url &&
      repo.visibility === "PUBLIC" && issue.state === "OPEN", "Issue の URL・連携・状態の不一致");
    const base = baseline[issue.id];
    if (base) nextBase[issue.id] = base; // 保留時に片側の値で一致点を上書きしない
    const a = stages.find(s => s.issue === issue.status?.name && s.category === issue.status?.category?.key);
    const b = stages.find(s => s.option === card.status?.optionId && s.project === card.status.name);
    if (!known || !a || !b || !issue.status?.id || issue.status.category.state !== "OPEN" || repo.isArchived) {
      held.push({url, reason:!known ? "Status の定義変更" : "未設定・未対応の状態または保管リポジトリ"});
      continue;
    }
    if (a === b) {
      nextBase[issue.id] = {item:card.id,option:a.option};
      matched++;
      continue;
    }
    if (base && (base.item !== card.id || ![a.option,b.option].includes(base.option))) {
      held.push({url, issue:a.issue, project:b.project, reason:base.item !== card.id ?
        "カード変更" : "両側が異なる状態に変更されました"});
      continue;
    }
    // 初回は Issue を採用。以降は一致点に残っている側だけを更新する。
    const toIssue = base?.option === a.option;
    const dest = toIssue ? b : a;
    changes.push({url, issue:a.issue, project:b.project, write:toIssue ? "issue" : "project",
      target:toIssue ? dest.issue : dest.project, option:dest.option, base,
      item:card.id, id:issue.id, repo:repo.id,
      revision:hash([card.id,card.updatedAt,card.status,issue.status,issue.updatedAt,issue.lastEditedAt])});
  }
  // 対象外の連携先がある間、元案件もカードも見えない一致点は判断できるまで残す。
  if (excluded.size) {
    const seen = new Set([...rows.map(x => x.id), ...items.map(i => i.content.id)]);
    for (const [id, entry] of Object.entries(baseline))
      if (!seen.has(id)) nextBase[id] = entry;
  }
  return {matched,held,changes,nextBase};
}

// カードから元の公開 Issue を再取得。本文は比較用ハッシュだけにし、ログやキャッシュに残さない。
function readPair(candidate, send = query) {
  const {viewer,user,node} = send(`query($id:ID!){
    viewer{login}
    user(login:"radiann-kswg"){projectV2(number:2){
      id public closed viewerCanUpdate repositories(first:100){totalCount nodes{id nameWithOwner visibility}}
      field(name:"Status"){...on ProjectV2SingleSelectField{id options{id name}}}
    }}
    node(id:$id){...on ProjectV2Item{id project{id} type isArchived updatedAt
      status:fieldValueByName(name:"Status"){...on ProjectV2ItemFieldSingleSelectValue{name optionId updatedAt}}
      content{...on Issue{id number url updatedAt lastEditedAt closed state body viewerCanSetStatus status{id name category{key state}}
        repository{id visibility isArchived planningStatuses(first:40){totalCount nodes{id name category{key state}}}}}}
    }}
  }`, {id:candidate.item});
  const p = user?.projectV2, issue = node?.content;
  assert(viewer.login === owner && p?.id === projectId && p.public && !p.closed &&
    p.viewerCanUpdate && p.repositories.totalCount === p.repositories.nodes.length, "Project の構成か更新権限が変化しました");
  assert(splitRepos(p.repositories.nodes).active.some(r => r.id === candidate.repo), "同期対象が変化しました");
  assert(node?.project.id === projectId && node.id === candidate.item && node.type === "ISSUE" &&
    !node.isArchived && issue?.id === candidate.id && issue.url === candidate.url &&
    issue.repository.id === candidate.repo && typeof issue.body === "string" && !issue.closed, "同期対象が変化しました");
  const plan = statusPlan({field:p.field,items:[node]}, [{...candidate,kind:"issues",closed:false}],
    {[issue.id]:candidate.base});
  assert(!plan.held.length, "同期の前後に競合または対象外の Status を検出しました");
  const next = plan.changes[0];
  if (next) assert(hash(next) === hash(candidate), "同期直前に変更がありました。再照合してください");
  let statusId;
  if (next?.write === "issue") {
    const options = issue.repository.planningStatuses, dest = stages.find(s => s.option === next.option);
    const found = options?.nodes.filter(s => s.name === dest.issue);
    assert(issue.viewerCanSetStatus && options?.totalCount === options?.nodes.length && found?.length === 1 &&
      found[0].id && found[0].category.state === "OPEN" && found[0].category.key === dest.category,
      "元 Issue の権限または選択肢を確認できません");
    statusId = found[0].id;
  }
  return {next, bodyHash:hash(issue.body), issue:issue.status.name, project:node.status.name, statusId};
}

// --sync-status は対応する API の書き込み権限がある環境用。失敗しても再送しない。
function syncOne(candidate, read = readPair, send = query) {
  const toIssue = candidate.write === "issue";
  const dest = stages.find(s => s.option === candidate.option);
  assert(dest && (toIssue ? candidate.target === dest.issue && candidate.project === dest.project :
    candidate.write === "project" && candidate.target === dest.project && candidate.issue === dest.issue),
    "対象外の Status です");
  const before = read(candidate);
  if (!before.next) return false;
  assert(hash(before.next) === hash(candidate), "同期直前に変更がありました。再照合してください");
  if (toIssue) {
    assert(before.statusId && candidate.base, "反映先の Issue Status または比較基準が不明です");
    const result = send(`mutation($id:ID!,$status:ID!){
      setIssueStatus(input:{issueId:$id,statusId:$status}){issue{id state status{id}}}
    }`, {id:candidate.id,status:before.statusId});
    const issue = result.setIssueStatus?.issue;
    assert(issue?.id === candidate.id && issue.state === "OPEN" && issue.status?.id === before.statusId,
      "Issue Status 更新の応答が不明です。再照合してください");
  } else {
    const result = send(`mutation($p:ID!,$item:ID!,$field:ID!,$option:String!){
      updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$item,fieldId:$field,
        value:{singleSelectOptionId:$option}}){projectV2Item{id}}
    }`, {p:projectId,item:candidate.item,field:statusField,option:candidate.option});
    assert(result.updateProjectV2ItemFieldValue?.projectV2Item?.id === candidate.item,
      "Project Status 更新の応答が不明です。再照合してください");
  }
  const after = read(candidate);
  assert(!after.next && after.bodyHash === before.bodyHash && after.issue === dest.issue &&
    after.project === dest.project, "Status 更新後の照合に失敗しました");
  return true;
}

function catalog({items,views}) {
  const drafts = items.filter(i => i.type === "DRAFT_ISSUE" && !i.isArchived);
  const by = key => Object.fromEntries(Object.entries(Object.groupBy(drafts, i => i[key]?.name ?? "未設定")).map(([k,v]) => [k,v.length]));
  const labels = drafts.map(i => i.content.title.trim());
  const required = ["バックログ","全件","主要案件","作品一覧","関連コンテンツ","AIプロンプト","リリース管理","DBブランチ別"];
  assert(views.nodes.length === views.totalCount, "ビュー一覧が不完全です");
  return {drafts:drafts.length, categories:by("category"), releases:by("release"),
    incomplete:drafts.filter(i => !i.category || !i.work || !i.release || !i.content.title.trim()).length,
    duplicateTitles:labels.length - new Set(labels).size,
    missingViews:required.filter(name => !views.nodes.some(v => v.name === name)),
    viewHash:hash(views.nodes.map(v => [v.number,v.name,v.filter]).sort()),
    draftHash:hash(drafts.map(i => [i.id,i.updatedAt,i.category?.name,i.work?.name,i.release?.name]).sort())};
}

function inspect(previous,daily) {
  const p = board(daily), rows = sources(p.repos);
  const result = compare(p.items,rows,previous,undefined,p.excluded);
  const open = rows.filter(x => !x.closed);
  const cards = p.items.filter(i => !i.isArchived && i.type !== "DRAFT_ISSUE");
  const stats = {linked:p.repos.length,excludedPrivate:p.excluded.size,history:rows.length,openIssues:open.filter(x => x.kind === "issues").length,
    openPRs:open.filter(x => x.kind === "pullRequests").length, activeCards:cards.length,
    featured:cards.filter(i => i.focus?.name === "Featured").length, outside:result.outside, excludedCards:result.excludedCards,
    issuesHash:hash(cards.map(i => [i.id,i.content.closed,i.status?.name,i.focus?.name]).sort())};
  const progress = progressReview(p.items,rows,previous,daily);
  return {...result, stats, progress, statusSync:statusPlan(p,rows,previous?.statusBase,p.excluded), writable:p.writable, daily:daily ? catalog(p) : undefined};
}

// 直前に全件を再取得。GitHub の自動追加と競合した場合は何もしない。
function attach(candidate, previous, refresh = inspect, send = query) {
  const fresh = refresh(previous,false);
  assert(fresh.writable && !fresh.conflicts.length, "権限不足または案件の状態に矛盾があります");
  const x = fresh.pending.find(y => y.id === candidate.id);
  if (!x) return false;
  assert(hash(candidate) === hash(x) && allowed.has(x.repo), "適用直前に候補が変化しました");
  const restore = x.action === "restore";
  assert(restore ? x.item && !x.closed : x.action === "add" && !x.item, "許可範囲外です");
  const action = restore ? "unarchiveProjectV2Item" : "addProjectV2ItemById";
  const key = restore ? "itemId" : "contentId";
  const response = send(`mutation($p:ID!,$id:ID!){${action}(input:{projectId:$p,${key}:$id}){item{id content{...on Issue{id} ...on PullRequest{id}}}}}`,
    {p:projectId,id:restore ? x.item : x.id});
  assert(response[action]?.item?.content?.id === x.id, "適用結果が不明です。再照合してください");
  return true;
}

function selfTest() {
  assert.equal(allowed.size,16);
  assert.equal(allowed.get("R_kgDOWkR3qA"),"100BeautiesLaboratory");
  const savedBase = {projectId, statusBase:{I_test:{item:"PVTI_test",option:stages[0].option}}};
  const raw = encodeState(savedBase);
  assert.deepEqual(readState(raw),savedBase);
  assert.throws(()=>readState("{"),/読み取れません/);
  assert.throws(()=>readState(encodeState({projectId})),/同期基準/);
  assert.throws(()=>readState(encodeState({projectId:"other",statusBase:{}})),/別の Project/);
  assert.throws(()=>readState(raw.replace("I_test","I_changed")),/チェックサム/);
  assert.throws(()=>readState(encodeState({projectId,statusBase:{I_test:{item:"PVTI_test",option:"unknown"}}})),/不正/);
  const repo = [...allowed.keys()][0], old = "2026-11-01T00:00:00Z", now = "2026-12-17T02:00:00Z";
  const source = {repo,id:"issue",url:"test",closed:false,createdAt:old};
  const card = {id:"item",type:"ISSUE",status:{name:"Backlog"},content:{id:source.id,closed:false,repository:{id:repo,visibility:"PUBLIC"}}};
  const archived = {...card,isArchived:true};
  const plan = compare([], [source]);
  assert.equal(plan.pending.length,1);
  assert.equal(compare([card],[source]).pending.length,0);
  const category = {name:"分類"}, release = {name:"公開"};
  for (const fields of [{}, {category}, {release}, {category,release}]) {
    const issue = {...card,...fields};
    assert.deepEqual(compare([issue],[source]).conflicts,[]);
    const done = {...issue,status:{name:"Done"},content:{...issue.content,closed:true}};
    assert.deepEqual(compare([done],[{...source,closed:true}]).conflicts,[]);
    const pr = {...issue,type:"PULL_REQUEST"};
    assert.equal(compare([pr],[source]).conflicts.length,fields.category || fields.release ? 1 : 0);
  }
  const classified = {...card,category,release};
  assert.deepEqual(compare([{...classified,status:{name:"Done"}}],[source]).conflicts,[source.url]);
  const saved = {...classified,isArchived:true};
  assert.equal(compare([saved],[source],null,()=>false).conflicts.length,1);
  assert.equal(compare([saved],[source],{archivedClosed:["item"]}).pending[0].action,"restore");
  const draft = {type:"DRAFT_ISSUE",id:"draft",content:{title:"test"}};
  const ledger = catalog({items:[classified,card,draft],views:{totalCount:0,nodes:[]}});
  assert.equal(ledger.drafts,1);
  assert.equal(ledger.incomplete,1);
  const issue = {...source,kind:"issues",updatedAt:old,pushedAt:old};
  const pr = {...issue,id:"pr",kind:"pullRequests"};
  const review = progressReview;
  const first = review([classified],[issue,pr]);
  assert.deepEqual(first.review,[{url:source.url,status:"Backlog"}]);
  const prev = {progressStamps:first.stamps};
  assert.equal(review([classified],[issue,pr],prev).review.length,0);
  assert.equal(review([classified],[issue,pr],prev,true).review.length,1);
  for (const delta of [{updatedAt:now},{pushedAt:now}]) {
    assert.equal(review([card],[{...issue,...delta},pr],prev).review.length,1);
  }
  assert.equal(review([card],[issue,{...pr,updatedAt:now}],prev).review.length,1);
  assert.equal(review([{...card,status:{name:"In progress"}}],[issue,pr],prev).review.length,1);
  for (const skip of [archived, {...card,type:"DRAFT_ISSUE"}, {...card,type:"PULL_REQUEST"},
                      {...card,status:{name:"Done"}}, {...card,status:null}]) {
    assert.equal(review([skip],[issue]).review.length,0);
  }
  assert.equal(review([card],[{...issue,closed:true}]).review.length,0);
  assert.equal(review([card],[{...issue,repo:"outside"}]).review.length,0);
  assert.equal(compare([],[{...source,closed:true,closedAt:old}]).pending.length,0);
  assert.equal(compare([],[{...source,closed:true,closedAt:now}]).pending.length,1);
  assert.equal(compare([archived],[source],null,()=>false).conflicts.length,1);
  assert.equal(compare([{...card,status:{name:"Done"}}],[source]).conflicts.length,1);
  assert.equal(compare([{...card,type:"DRAFT_ISSUE"}],[]).pending.length,0);
  const restore = compare([archived],[source],{archivedClosed:["item"]});
  for (const p of [plan, restore]) {
    const current = () => ({...p,writable:true});
    assert(attach(p.pending[0],null,current,(q,v) => {
      const action = p === plan ? "addProjectV2ItemById" : "unarchiveProjectV2Item";
      assert(q.includes(action) && v.p === projectId && v.id === (p === plan ? "issue" : "item"));
      return {[action]:{item:card}};
    }));
    assert(!attach(p.pending[0],null,()=>({...current(),pending:[]}),assert.fail));
    assert.throws(()=>attach(p.pending[0],null,()=>({...current(),writable:false}),assert.fail),/権限不足/);
  }
  const repos = [...allowed].map(([id,name])=>({id,nameWithOwner:owner+"/"+name,visibility:"PUBLIC"}));
  assert.deepEqual(splitRepos(repos),{active:repos,excluded:new Set()});
  const ids = repos.map(r => r.id);
  const extra = {id:"extra",visibility:"PRIVATE"};
  checkRepos(repos,ids);
  assert.deepEqual(splitRepos([...repos,extra]), {active:repos,excluded:new Set()});
  for (const bad of [null, repos[0], {id:"new"}, {...extra,visibility:"PUBLIC"}])
    assert.throws(()=>splitRepos([...repos,bad]),/連携先/);
  assert.throws(()=>splitRepos([{...repos[0],nameWithOwner:owner+"/other"},...repos.slice(1)]),/名前/);
  // 一覧に非公開の連携先が見える場合と見えない場合で同じ公開集合を再取得する。
  const empty = {nodes:[],totalCount:0,pageInfo:{hasNextPage:false}};
  const project = links => ({viewer:{login:owner},user:{projectV2:{
    id:projectId, public:true, closed:false, viewerCanUpdate:true,
    repositories:{...empty,nodes:links,totalCount:links.length}, items:empty
  }}});
  const withItems = links => links.map(r=>r && ({...r,issues:empty,pullRequests:empty}));
  for (const variant of [[{...repos[0],visibility:"PRIVATE"},...repos.slice(1)], repos.slice(1)]) {
    const split = splitRepos(variant);
    assert.equal(split.active.length,repos.length-1);
    assert.deepEqual(split.excluded,new Set([repos[0].id]));
    assert.throws(()=>checkRepos(variant,ids),/連携先/);
    const selected = board(false,()=>project([...variant,extra]));
    assert.deepEqual(selected.excluded,split.excluded);
    assert.deepEqual(sources(selected.repos,(_query,vars)=>{
      assert.deepEqual(vars.ids,ids.slice(1));
      const nodes = withItems(repos.slice(1));
      nodes[0].issues = {...empty,totalCount:1,nodes:[{id:"I_active",closed:false,number:1}]};
      return {nodes};
    }).map(x=>x.repo),[ids[1]]);
    for (const wrong of [repos.slice(2), repos.slice(0,-1), repos, [null,...repos.slice(2)],
                         [{...repos[1],visibility:"PRIVATE"},...repos.slice(2)]])
      assert.throws(()=>sources(selected.repos,()=>({nodes:withItems(wrong)})),/連携先/);
  }
  // ページ間で件数が同じまま対象が入れ替わっても先頭ページの情報を使い続けない。
  assert.throws(()=>board(false,(_query,{cursor})=>{
    const response = project(cursor ? repos.slice(1) : repos.slice(0,-1));
    if (!cursor) response.user.projectV2.items = {...empty,pageInfo:{hasNextPage:true,endCursor:"next"}};
    return response;
  }),/連携先/);
  // 対象外の連携先のカードは同期も競合判定もせず、件数だけを分けて数える。
  assert.deepEqual(compare([card],[],null,undefined,new Set([repo])),
    {pending:[],conflicts:[],archivedClosed:[],outside:0,excludedCards:1});
  assert.throws(()=>compare([card],[]),/元案件/);
  const skipped = compare([archived],[],{archivedClosed:[card.id]},undefined,new Set([repo]));
  assert.deepEqual(skipped.archivedClosed,[card.id]);
  assert.equal(compare([archived],[source],skipped).pending[0].action,"restore");
  assert.deepEqual(compare([],[],skipped,undefined,new Set([repo])).archivedClosed,[card.id]);
  assert.deepEqual(compare([],[],skipped).archivedClosed,[]);
  const one = {nodes:[{id:"a"}],totalCount:2,pageInfo:{hasNextPage:true,endCursor:"c"}};
  assert.throws(()=>collect(one,()=>one),/ページ送り/);
  assert.equal(collect(one,()=>({...one,nodes:[{id:"b"}],pageInfo:{hasNextPage:false}})).length,2);
  // Issue の状態と Project 側の列を混同しない。公開・未完了・非アーカイブだけを扱う。
  const field = {id:statusField,options:stages.map(s=>({name:s.project,id:s.option}))};
  const pair = (a,b) => ({...card,updatedAt:now,status:{name:b.project,optionId:b.option,updatedAt:old},
    content:{...card.content,number:1,url:"https://github.com/"+owner+"/"+allowed.get(repo)+"/issues/1",
      state:"OPEN",updatedAt:old,status:{id:"s-"+a.issue,name:a.issue,category:{key:a.category,state:"OPEN"}}}});
  const linkedIssue = {...issue,url:pair(stages[0],stages[0]).content.url};
  const check = (item,def=field) => statusPlan({items:[item],field:def},[linkedIssue]);
  for (const a of stages) for (const b of stages) {
    const result = check(pair(a,b));
    assert.equal(result.matched,Number(a===b));
    assert.equal(result.changes.length,Number(a!==b));
    if (a!==b) assert.equal(result.changes[0].option,a.option);
  }
  const sample = pair(stages[1],stages[2]), c = check(sample).changes[0];
  const reread = links => readPair(c,()=>{
    const response = project(links);
    response.user.projectV2.field = field;
    response.node = {...sample,project:{id:projectId},content:{...sample.content,body:"test"}};
    return response;
  });
  assert.deepEqual(reread([...repos.slice(0,-1),extra]).next,c);
  assert.throws(()=>reread(repos.slice(1)),/同期対象/);
  assert.throws(()=>reread([{...repos[0],visibility:"PRIVATE"},...repos.slice(1)]),/同期対象/);
  for (const skip of [{...sample,isArchived:true},{...sample,type:"PULL_REQUEST"},draft,
    {...sample,content:{...sample.content,closed:true}}, {...sample,content:{...sample.content,repository:{id:"outside"}}}])
    assert.deepEqual(check(skip),{matched:0,held:[],changes:[],nextBase:{}});
  for (const bad of [{...sample,status:null},{...sample,status:{name:"Done",optionId:"98236657"}},
    {...sample,content:{...sample.content,status:null}},
    {...sample,content:{...sample.content,status:{id:"x",name:"Done",category:{key:"completed",state:"CLOSED"}}}}])
    assert.equal(check(bad).held.length,1);
  assert.equal(check(sample,{...field,options:[]}).held.length,1);
  assert.throws(()=>check({...sample,content:{...sample.content,url:"other"}}),/URL/);
  assert.throws(()=>syncOne({...c,target:"Done"},assert.fail,assert.fail),/対象外/);
  const before = {next:c,issue:"Todo",project:"In progress",bodyHash:"same"};
  const after = {issue:"Todo",project:"To Do",bodyHash:"same"};
  assert(!syncOne(c,()=>after,assert.fail));
  assert.throws(()=>syncOne(c,()=>({...before,next:{...c,revision:"changed"}}),assert.fail),/直前/);
  let attempts = 0;
  const mutate = (q,v) => {
    assert(q.includes("updateProjectV2ItemFieldValue") && v.p===projectId && v.field===statusField &&
      v.item===c.item && v.option===stages[1].option);
    attempts++;
    return {updateProjectV2ItemFieldValue:{projectV2Item:{id:c.item}}};
  };
  assert(syncOne(c,()=>attempts ? after : before,mutate));
  assert.equal(attempts,1);
  assert.throws(()=>syncOne(c,()=>before,()=>({})),/応答/);
  assert.throws(()=>syncOne(c,()=>before,mutate),/更新後/);
  // すべての初期値と両側の変化を組み合わせて、競合保留・解消・再実行を確かめる。
  for (const last of stages) for (const a of stages) for (const b of stages) {
    const baseline = check(pair(last,last)).nextBase;
    const result = statusPlan({field,items:[pair(a,b)]},[linkedIssue],baseline);
    if (a === b) {
      assert.equal(result.matched,1);
      assert.equal(result.nextBase[issue.id].option,a.option);
      assert.equal(result.changes.length,0);
    } else {
      assert.deepEqual(result.nextBase,baseline);
      if (a !== last && b !== last) {
        assert.equal(result.held.length,1);
        assert.equal(result.changes.length,0);
      } else {
        const change = result.changes[0];
        assert.equal(change.write,a === last ? "issue" : "project");
        assert.equal(change.target,a === last ? b.issue : a.project);
      }
    }
  }
  const baseline = check(pair(stages[1],stages[1])).nextBase;
  // 対象外の連携先のカードは同期せず、一致点だけを保持する。
  assert.deepEqual(statusPlan({field,items:[pair(stages[0],stages[1])]},[linkedIssue],baseline,new Set([repo])),
    {matched:0,held:[],changes:[],nextBase:baseline});
  assert.deepEqual(statusPlan({field,items:[{...sample,isArchived:true}]},[],baseline,new Set([repo])).nextBase,baseline);
  // 対象外の間にカードも一覧から消えた場合、復帰時に新規扱いで上書きしない。
  const hidden = statusPlan({field,items:[]},[],baseline,new Set([repo]));
  assert.deepEqual(hidden.nextBase,baseline);
  const resumed = statusPlan({field,items:[sample]},[linkedIssue],hidden.nextBase);
  assert.equal(resumed.changes[0].write,"issue");
  assert.deepEqual(statusPlan({field,items:[]},[],baseline).nextBase,{});
  const bothChanged = pair(stages[2],stages[3]);
  const conflict = statusPlan({field,items:[bothChanged]},[linkedIssue],baseline);
  const repeat = statusPlan({field,items:[bothChanged]},[linkedIssue],conflict.nextBase);
  assert.deepEqual(repeat.held,conflict.held);
  assert.deepEqual(repeat.nextBase,baseline);
  assert.equal(statusPlan({field,items:[pair(stages[3],stages[3])]},[linkedIssue],repeat.nextBase).matched,1);
  const rev = statusPlan({field,items:[sample]},[linkedIssue],baseline).changes[0];
  const replaced = statusPlan({field,items:[{...sample,id:"new-card"}]},[linkedIssue],baseline);
  assert.equal(replaced.held.length,1);
  let sent = false;
  assert(syncOne(rev,()=>sent ? {...after,issue:"In progress",project:"In progress"} :
    {...before,next:rev,statusId:"test-open"},(q,v)=>{
      assert(q.includes("setIssueStatus") && v.id===issue.id && v.status==="test-open");
      sent = true;
      return {setIssueStatus:{issue:{id:v.id,state:"OPEN",status:{id:v.status}}}};
    }));
  assert(sent);
  assert.throws(()=>syncOne(rev,()=>({...before,next:rev}),assert.fail),/比較基準/);
  console.log("Project #2 self-test OK (offline)");
}

function main(args) {
  assert(args.every(a => ["--check-status","--sync-status","--apply","--daily","--record","--defer-progress","--test"].includes(a)), "引数が不正です");
  assert(!args.includes("--defer-progress") || args.includes("--record"), "進捗確認の繰越には --record が必要です");
  if (args.includes("--test")) return selfTest();
  const sync = args.includes("--sync-status");
  const verify = args.includes("--check-status");
  assert(!(sync && verify) && (!(sync || verify) || !(args.includes("--apply") || args.includes("--record"))), "Status 同期は登録・記録と別に実行してください");
  assert(existsSync(file), "照合記録 .cache/project-2.json がありません。正常なバックアップを復元してください");
  const raw = readFileSync(file,"utf8");
  const previous = readState(raw);
  const daily = args.includes("--daily");
  let result = inspect(previous,daily), applied = 0;
  if (args.includes("--apply") && result.pending.length) {
    for (const x of result.pending) if (attach(x,previous)) applied++;
    result = inspect(previous,daily);
  }
  const updated = [];
  if (sync || verify) {
    assert(result.writable && !result.pending.length && !result.conflicts.length,
      "権限不足・登録待ち・競合のため Status 同期を保留しました");
    for (const candidate of result.statusSync.changes) {
      if (verify) {
        assert(readPair(candidate).next, "すでに状態が変化しました。再照合してください");
        continue;
      }
      if (syncOne(candidate)) {
        const change = {url:candidate.url,write:candidate.write,
          from:candidate.write === "issue" ? candidate.issue : candidate.project,to:candidate.target};
        updated.push(change);
      }
    }
    if (sync && result.statusSync.changes.length) result = inspect(previous,daily);
  }
  const {stats,pending,conflicts,archivedClosed,statusSync} = result;
  const checked = new Date().toISOString();
  const report = {checked, previous:previous?.checked, previousDaily:previous?.lastDaily, applied, ...stats,
    pending:pending.map(({action,url})=>({action,url})),conflicts, progressReview:result.progress.review, daily:result.daily,
    statusSync:{matched:statusSync.matched,updated,held:statusSync.held,
      changes:statusSync.changes.map(({url,issue,project,write,target})=>({url,issue,project,write,target}))}};
  const fingerprint = hash([stats,report.pending,conflicts,report.statusSync.changes,statusSync.held]);
  report.changed = previous?.fingerprint !== fingerprint || (!daily && report.progressReview.length > 0);
  if (daily) report.dailyChanged = hash(previous?.daily ?? null) !== hash(result.daily);
  if (args.includes("--record")) {
    // 取得失敗などで進捗を照合し切れなかった場合は、次の毎時実行で全件を再確認する。
    const deferred = pending.length || conflicts.length || statusSync.changes.length || args.includes("--defer-progress");
    const state = {projectId, checked, fingerprint, archivedClosed:[...archivedClosed,
      ...pending.filter(p => p.action === "restore" && previous?.archivedClosed?.includes(p.item)).map(p => p.item)], stats,
      statusBase:conflicts.length ? (previous?.statusBase ?? {}) : statusSync.nextBase,
      progressStamps:deferred ? {} : result.progress.stamps,
      lastDaily:daily ? checked : previous?.lastDaily, daily:result.daily ?? previous?.daily};
    const encoded = encodeState(state);
    readState(encoded);
    assert(readFileSync(file,"utf8") === raw, "別の実行で照合記録が更新されました。再照合してください");
    const tmp = fileURLToPath(file)+"."+process.pid+".tmp";
    writeFileSync(tmp,encoded,{flag:"wx"});
    renameSync(tmp,file);
  }
  console.log(JSON.stringify(report,null,2));
  if (pending.length || conflicts.length) process.exitCode = 2;
  else if (sync && statusSync.changes.length) process.exitCode = 4;
  else if (daily && (result.daily.incomplete || result.daily.duplicateTitles || result.daily.missingViews.length)) process.exitCode = 3;
}
export {projectId, inspect, attach, syncOne, readPair, readState, encodeState};
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { main(process.argv.slice(2)); }
  catch (err) { console.error(err.message); process.exitCode = 1; }
}
