// 前回の一致点だけを保存する。鍵はリポジトリの Actions Secret に分離する。
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { projectId, readState, encodeState } from "./sync-project.mjs";

const context = Buffer.from("radiann-kswg/100BeautiesLaboratory/project-2-state/v1");

export function compact({projectId:id, statusBase, archivedClosed, daily}) {
  assert(id === projectId && Array.isArray(archivedClosed) && daily?.viewHash && daily?.draftHash);
  return {projectId, statusBase:Object.fromEntries(Object.entries(statusBase).sort()),
    archivedClosed:[...new Set(archivedClosed)].sort(), daily};
}

export function seal(state, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(context);
  const raw = encodeState(compact(state));
  readState(raw);
  const data = Buffer.concat([cipher.update(raw,"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString("base64");
}

export function open(encoded, key) {
  const raw = Buffer.from(encoded,"base64");
  const decipher = createDecipheriv("aes-256-gcm",key,raw.subarray(0,12));
  decipher.setAAD(context);
  decipher.setAuthTag(raw.subarray(12,28));
  const plain = Buffer.concat([decipher.update(raw.subarray(28)),decipher.final()]);
  return compact(readState(plain.toString("utf8")));
}
