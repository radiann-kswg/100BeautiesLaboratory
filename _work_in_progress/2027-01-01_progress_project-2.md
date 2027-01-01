# Project #2 の公開対象の照合

## 目的と経緯

[1月1日 08:12 JST の停止](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/runs/53053688872) 後、
[公開16件への変更](https://github.com/radiann-kswg/100BeautiesLaboratory/commit/8199b5537cb8442b3e744d23f02eafd483d33070) で
[定期実行](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/runs/53063181376) が成功した。
続く [対象外の扱いとログ分類の変更](https://github.com/radiann-kswg/100BeautiesLaboratory/commit/8da7c32abfca6e4e71a1e646dd6731047781877e) を取り込み、
許可リスト外の非公開連携先が見える環境での停止を再現した。公開対象が減った後の再取得でも、許可リスト全件との比較で停止することを確認した。

## 修正範囲

- `sync-project.mjs` で連携先を公開範囲と許可リストで絞り、カード一覧の次ページと元案件の取得時には先頭ページの公開対象と照合する。対象外の間は最後の一致点とアーカイブ記録を保つ。
- `project-actions.mjs` の停止理由を固定文言で区別し、`project-actions.test.mjs` で公開先の同期と対象外の警告が両立することを検証する。
- `PROJECT.md` に件数の定義、停止条件、監視タスク更新時の確認事項を記載した。実行周期や認証設定は変更しない。

## 検証と残る確認

自己テストと Actions 用の18件が成功。実データの読み取りでは公開16件、履歴630件、未完了の Issue 15件すべての Status が一致した。
登録・復帰待ち、競合、保留は各0件。台帳33件の必須項目不足と同名重複は各0件。Chrome の8ビューも件数と絞り込みが一致した。

[実行履歴](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/workflows/project-2.yml) で反映後の定期実行を確認する。実際の連携変更や試験用の書き込みは行わない。
