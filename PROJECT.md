# 百花繚乱研究所の GitHub Project

[バックログ](https://github.com/users/radiann-kswg/projects/2/views/2) · [主要案件](https://github.com/users/radiann-kswg/projects/2/views/7) · [全件](https://github.com/users/radiann-kswg/projects/2/views/1)

このリポジトリの `sync-project.mjs` が [Project #2](https://github.com/users/radiann-kswg/projects/2) の照合を担当します。
所有者のローカル環境で Node.js 22 以降と GitHub CLI を使います。定期実行はローカルの Codex タスクが担当します。公開 CI に認証情報を置きません。

## 定期実行の流れ

1. 毎時、連携済みの公開19リポジトリ（本体を含む）の全履歴を取得します。未完了の Issue と PR（下書き PR を含む）、および 2026-12-17 10:20 JST 以降に作成・再開・終了したものを照合します。連携先の識別子・名前・公開範囲が変わると処理を止めます。
2. 登録漏れと再開済みのアーカイブを再確認します。ブラウザーで元の案件を Project #2 に追加するか、同じカードを復帰させてから再取得します。連携外のカードは変更しません。
3. 未アーカイブのオープン Issue の Status を比較します。新規カードでは Issue を優先します。以降は前回一致した値を基準に、変更された側からもう一方へ反映します。両側が異なる値に変わった場合や未対応の値は保留します。
4. 変更のあった Issue は、本文・コメント・対応する実装・テスト・レビュー等を照合します。完了の根拠がある既存のチェック項目だけを更新し、作者確認や公開を推測しません。進捗判断で直近の手動変更を戻しません。
5. 毎日 03 時台（日本時間、未実施時は復帰後）にはオープン Issue 全件とビュー、下書き台帳を確認します。台帳の重複・必須項目検査は未アーカイブの下書きだけが対象です。通常の Issue の「区分」「公開状況」は任意です。

| Issue | Project #2 |
| --- | --- |
| Backlog | Backlog |
| Todo | To Do |
| In progress | In progress |
| In review | In review |

Issue の開閉、終了状態、PR の Status、作品台帳、ビューや連携設定は操作しません。

## 点検と復旧

| コマンド | 動作 |
| --- | --- |
| `node sync-project.mjs --test` | 通信や書き込みを伴わない検査 |
| `node sync-project.mjs` | 読み取り専用の全件照合。毎回 `statusSync` も確認 |
| `node sync-project.mjs --check-status` | 同期候補の公開範囲・権限・両側の値と本文を再確認 |
| `node sync-project.mjs --daily` | 台帳とビューの検査、全 Issue の進捗確認を追加 |
| `node sync-project.mjs --record` | 最新の集計と一致点をローカルに保存。日次は `--daily`、進捗の再確認が必要な場合は `--defer-progress` も指定 |

終了コード 1 は取得・検証エラー、2 は登録・復帰候補または矛盾、3 は台帳・ビューの差異です。
終了コード 0 でも `statusSync.changes` と `statusSync.held` を確認してください。定期実行での Status 反映はブラウザーで行い、再取得して一致と本文の保持を確認します。

`.cache/project-2.json` は Git 管理外のローカル記録です。実運用環境を移すときは旧環境の定期実行を止め、最後の正常な記録を引き継ぎます。欠損・破損時は同期と記録を止め、正常なバックアップを復元します。空の記録で初期化しないでください。
