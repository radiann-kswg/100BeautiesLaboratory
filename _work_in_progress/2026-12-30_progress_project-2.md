# Project #2 の登録・復帰後の再照合

## 目的と調査結果

[実行 #48](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/runs/52614992325) は汎用エラー、
[#49](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/runs/52624923393) は登録・復帰後の pending で停止した。
それぞれの実行時間内に [ShapeChangerAI #100](https://github.com/radiann-kswg/100BeautiesLab_ShapeChangerAI/pull/100)、
[GeneratorsAI #131](https://github.com/radiann-kswg/100BeautiesLab_GeneratorsAI/pull/131) のカードの作成記録がある。
[#50](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/runs/52634550482) の残件は 0。
旧ログから #48 の例外や #49 の対象を特定することはできない。

## 変更と検証

- [Muse のログ改善](https://github.com/radiann-kswg/100BeautiesLaboratory/commit/1643566177dd20640b84c932f39dfbe97852bda3) を引き継ぎ、`project-actions.mjs` の走査に上限付きの読み直しを追加。次の登録前にも直前のカードの反映を確認し、書き込みの再送を防ぐ。再試行理由と段階は固定の分類で表示する。
- `project-actions.test.mjs` に反映遅延、複数案件、競合、権限・候補の変更、再試行上限、応答不明、公開ログの検査を追加。`PROJECT.md` に停止条件とログの意味を記載。
- `node sync-project.mjs --test` 成功。`node --test project-actions.test.mjs` は 16 件成功。ローカル監査スクリプト、スケジュール、同期記録の形式に変更なし。

## 残る確認

[実行履歴](https://github.com/radiann-kswg/100BeautiesLaboratory/actions/workflows/project-2.yml) で次の実案件の登録・復帰時に読み直しの有無と最終集計を確認する。検証専用の案件は作成しない。
