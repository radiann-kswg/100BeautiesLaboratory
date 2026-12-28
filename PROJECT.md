# 百花繚乱研究所の GitHub Project

[バックログ](https://github.com/users/radiann-kswg/projects/2/views/2) · [主要案件](https://github.com/users/radiann-kswg/projects/2/views/7) · [全件](https://github.com/users/radiann-kswg/projects/2/views/1) · [Actions 実行履歴](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/workflows/project-2.yml)

## GitHub Actions の担当範囲

[project-2.yml](.github/workflows/project-2.yml) は GitHub のホストランナーで毎時 07 分に起動する設定です。
本体の `main` のみで実行し、同時実行を制限します。PR の作成やコードの push では起動しません。
スケジュールの遅延・欠落があっても次回に全履歴を照合します。
公開リポジトリでは活動が60日間ないと[定期実行が無効になる場合があります](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)。

1. 本体を含む連携済みの公開19リポジトリで、未完了の Issue・PR（下書き PR を含む）と 2026-12-17 10:20 JST 以降に作成・再開・終了した案件を照合します。連携先の識別子・名前・公開範囲が変われば停止します。
2. 登録漏れと再開済みのアーカイブを直前に再照合し、Project #2 に追加するか同じカードを復帰させます。連携外の既存カードは変更しません。
3. 未アーカイブでオープンの Issue は新規カードなら Issue を優先し、以後は前回の一致点から片側だけ変わった場合に同期します。両側が別々に変わった場合や未対応の値は保留し、元の一致点を残します。更新前後に対象、状態と本文を再取得します。
4. 毎時、ビューと未アーカイブの下書き台帳を検査します。重複・必須項目は下書きだけが対象です。通常の Issue の「区分」「公開状況」はそれぞれ任意です。

| Issue | Project #2 |
| --- | --- |
| Backlog | Backlog |
| Todo | To Do |
| In progress | In progress |
| In review | In review |

Issue の開閉・本文、終了状態、PR の Status、作品台帳、ビュー、公開範囲、連携設定は Actions で変更しません。

## 認証と記録

- 本体の [Actions Secrets](https://github.com/radiann-kswg/100BeautiesLaboratory/settings/secrets/actions) に `PROJECT_SYNC_TOKEN` を登録します。個人所有の Project 用に所有者の有効期限付き PAT (classic) を使います。公開対象用に `project` と `public_repo` を選びます。権限はこの Project 以外にも及ぶため専用にし、期限前に同名で更新します。[GitHub の認証手順](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/automating-projects-using-actions)
- `PROJECT_SYNC_KEY` は同期記録専用のランダム鍵です。トークンを更新しても鍵を置換しません。標準の `GITHUB_TOKEN` で、本体の独立した `project-2-state` ブランチの `baseline.enc` だけを差分時に更新します。前回の Status 一致点、終了時にアーカイブされていたカードの ID、台帳の集計・ハッシュを AES-256-GCM で暗号化します。本文、タイトル、認証情報は保存しません。
- 記録・鍵の欠損、破損、権限不足、競合があるときは自動初期化しません。記録を戻す際は定期実行を停止し、直前の正常な暗号化ファイルと対応する鍵を確認します。過去の一致点で手動変更を戻さないよう、現状を照合してから再開します。

## 手動点検

`Actions → Project 2 sync → Run workflow` で `main` を選びます。

| モード | 動作 |
| --- | --- |
| `verify` | オフラインテストと保存記録の復号検査。Project には接続しません |
| `check`（既定） | 上記に加えて本番データを読み取り、候補と台帳を検査します |
| `apply` | 定期実行と同じ処理。登録・復帰と同期を反映後、再照合して一致点を保存します |

ログの `pending` は登録・復帰待ち、`changes` は同期待ち、`held` は要確認です。保留や台帳の不足は失敗として表示します。
応答が不明なら再実行の前に `check` で照合します。失敗時に古いコミットを再実行せず、最新の `main` から実行します。

## ローカルの担当範囲

Halvan の Codex タスクは Actions の稼働を監査し、停止中の分も復帰時に確認します。本文・コメント・関連 PR・対象ブランチ・テストやレビューを確認し、根拠のある既存チェック項目だけを更新します。作者の判断や公開を推測しません。毎日03時台（日本時間、未実施時は復帰後）に Chrome でビューの表示も照合します。

- Node.js 22 以降で `node sync-project.mjs --test` と `node --test project-actions.test.mjs` を実行すると通信なしで検査できます。
- ローカルでの `node sync-project.mjs` と `--daily` は照合専用です。`--record` はローカルの進捗確認用に Git 管理外の `.cache/project-2.json` だけを更新します。クラウドの同期基準として使用しません。
- 二重更新を避けるため、ローカルで `--apply` や `--sync-status` を実行しません。
