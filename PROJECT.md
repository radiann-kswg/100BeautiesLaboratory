# 百花繚乱研究所の GitHub Project

[バックログ](https://github.com/users/radiann-kswg/projects/2/views/2) · [主要案件](https://github.com/users/radiann-kswg/projects/2/views/7) · [全件](https://github.com/users/radiann-kswg/projects/2/views/1) · [Actions 実行履歴](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/workflows/project-2.yml)

## GitHub Actions の担当範囲

[project-2.yml](.github/workflows/project-2.yml) は GitHub のホストランナーで毎時 07 分に起動する設定です。
本体の `main` のみで実行し、同時実行を制限します。PR の作成やコードの push では起動しません。
スケジュールの遅延・欠落があっても次回に全履歴を照合します。
公開リポジトリでは活動が60日間ないと[定期実行が無効になる場合があります](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)。

1. 本体を含む許可リスト16件のうち、Project に連携されていて公開中のリポジトリで、未完了の Issue・PR（下書き PR を含む）と 2026-12-17 10:20 JST 以降に作成・再開・終了した案件を照合します。公開中の連携先の識別子・名前が変われば停止します。連携先が非公開化するか取得できなくなった場合は、その連携先だけを照合の対象外として処理を続け、サマリに `excludedPrivate` として件数を出し、保留と同じ失敗表示（終了コード3）で知らせます。対象外の連携先の既存カードと Status の一致点は保持し、再び公開されれば自動で照合に復帰します。削除と非公開化は区別がつきません。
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

## 連携先を Private 化／削除するときの手順

許可リストに載っていても、公開を確認できない連携先には Issue・PR の一覧取得や同期を行いません。
`linked` は許可リスト内で連携と公開を確認できた件数、`excludedPrivate` は残りの件数です。
許可リスト外の非公開リポジトリが一覧に見えても両方の集計から除きます。
許可リスト外の公開リポジトリ、名前の不一致、識別子の重複、取得途中の公開対象の入れ替わりは安全のため停止します。
カードの内容を取得できず対象を判別できない場合も、同期記録を上書きしません。

1. 許可リスト内の連携先が非公開になると、次の定期実行からその連携先だけが対象外になります。残りの公開対象を正常に照合できた場合、同期記録を保存した上で失敗表示（終了コード3）にし、`excludedPrivate` の件数を知らせます。
2. 対象外のカードは操作せず、最後の Status の一致点と終了時にアーカイブされていた記録を保持します。一時的に一覧から消えたカードの記録も、対象外がある間は残します。同じ識別子・名前で公開と連携が復旧したら照合を再開します。
3. 恒久的に同期の対象から外す場合は、`sync-project.mjs` の連携先一覧（`allowed`）からそのリポジトリを外し、自己テストとこの文書の件数も合わせます。リストから外した連携先を再公開するときは、事前に識別子と名前を確認してリストへ戻します。
4. 削除した場合も Private 化と同じ扱いになります（両者は区別がつきません）。許可リストに残っていれば、復元後に公開と連携を確認できた時点で自動復帰します。
5. 失敗表示が続く場合は、`excludedPrivate` の件数と、対象外になった連携先の状態を確認してください。想定外の対象外化は、連携先の識別子が変わった可能性を含めて点検します。

## 手動点検

`Actions → Project 2 sync → Run workflow` で `main` を選びます。

| モード | 動作 |
| --- | --- |
| `verify` | オフラインテストと保存記録の復号検査。Project には接続しません |
| `check`（既定） | 上記に加えて本番データを読み取り、候補と台帳を検査します |
| `apply` | 定期実行と同じ処理。登録・復帰と同期を反映後、再照合して一致点を保存します |

ログの `pending` は登録・復帰待ち、`changes` は同期待ち、`held` は要確認、`excludedPrivate` は Private 化か取得不能で対象外になった連携先の件数です。保留や台帳の不足、対象外の連携先がある回は失敗として表示します。

### 登録・復帰の反映待ち

書き込みの成功応答を受け取った後、次のカードの直前照合と登録後の全件照合で反映を確認します。
同じ案件がまだ登録・復帰待ちのときや、そのカードの Status が確定せず競合として見えるときは、
1 回の走査につき 2 秒・5 秒・10 秒の間隔で最大 3 回、一覧を読み直します。
一覧取得中の変化や一時的な読み取り通信エラーにも同じ上限を使います。
書き込みは再送しません。対象の変化、別カードの競合や権限不足があれば処理を止めます。
未解消の登録・復帰待ちや競合が残れば、Status 同期と一致点の保存には進みません。

- `Project read retry` の `reason` は `pending`（登録・復帰待ち）、`card`（書き込んだカードの競合）、`read`（一覧の再取得）です。`phase` は初回、次の登録前、登録後、Status 同期後のいずれかです。
- `Pending remains` は停止時の未処理件数と追加・復帰の内訳です。従来の `attachFailed` は直前の照合で候補から外れて送信を省略した件数です。API の失敗回数には使えません。

応答が不明なら再実行の前に `check` で照合します。失敗時に古いコミットを再実行せず、最新の `main` から実行します。

## ローカルの担当範囲

Halvan の Codex タスクは Actions の稼働を監査し、停止中の分も復帰時に確認します。本文・コメント・関連 PR・対象ブランチ・テストやレビューを確認し、根拠のある既存チェック項目だけを更新します。作者の判断や公開を推測しません。毎日03時台（日本時間、未実施時は復帰後）に Chrome でビューの表示も照合します。

- Node.js 22 以降で `node sync-project.mjs --test` と `node --test project-actions.test.mjs` を実行すると通信なしで検査できます。
- ローカルでの `node sync-project.mjs` と `--daily` は照合専用です。`--record` はローカルの進捗確認用に Git 管理外の `.cache/project-2.json` だけを更新します。クラウドの同期基準として使用しません。
- `sync-project.mjs` の変更時は、差分、自己テスト、Actions 用テスト、読み取り照合を確認します。公開した `main` と手元のファイルの一致を確かめてから、既存の監視タスクの SHA256 と対象件数を更新します。ハッシュが違う場合はスクリプトの実行と記録を止め、Actions の履歴だけを確認します。
- 二重更新を避けるため、ローカルで `--apply` や `--sync-status` を実行しません。
