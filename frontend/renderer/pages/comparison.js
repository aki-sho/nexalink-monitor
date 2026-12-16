import { createTable } from "../components/table.js";
import { escapeHtml as esc } from "../components/markup.js";
import { groups } from "../../services/network/snapshot.js";
import { displayState } from "../../services/network/ports.js";
import { time } from "../ui.js";

export function detailRows(rows) {
  return createTable(
    ["プロセス", "PID", "種類", "ローカル IP", "ポート", "リモート IP", "ポート", "状態", "アダプター"],
    rows.map((r) => [
      r.process,
      r.pid,
      r.protocol,
      r.localAddress,
      r.localPort,
      r.remoteAddress,
      r.remotePort,
      (r.before ? displayState(r.before) + " → " : "") + displayState(r.state),
      r.adapter,
    ]),
    { label: "通信の明細", emptyMessage: "対象の通信はありません。" },
  );
}
export function difference(a, b, diff) {
  const changes = [
    ["追加", diff.added],
    ["消失", diff.removed],
    ["状態変化", diff.changed],
  ];
  const sections = changes
    .filter(([, rows]) => rows.length)
    .map(([label, rows]) => `<h3>${label}　${rows.length} 件</h3>${detailRows(rows)}`);
  if (diff.settings.length) {
    const rows = diff.settings.map((row) => row.map((x) => (x === true ? "既定" : (x ?? "—"))));
    sections.push(
      "<h3>設定の変更</h3>" +
        createTable(["アダプター", "項目", "変更前", "変更後"], rows, { label: "設定差分" }),
    );
  }
  const origErrors = Object.keys(a.errors);
  const notices = [
    origErrors.length ? "比較元は一部の取得に失敗したため、直近の成功分を含む場合があります。" : "",
    diff.skipped.length ? "比較対象外　" + diff.skipped.map((k) => groups[k]).join("、") : "",
    !diff.configsValid ? "一部の設定が未取得のためアダプターを比較できません。" : "",
  ];
  return `<p>${time(a.capturedAt, true)}　→　${time(b.capturedAt, true)}</p>
    ${notices
      .filter(Boolean)
      .map((s) => `<p class="warning">${esc(s)}</p>`)
      .join("")}
    ${sections.join("") || "<p>比較できた項目に変更はありません。</p>"}
    <p>同一プロトコル・アドレス・ポート・PID を照合します。取得間隔内に終了した通信は記録されない場合があります。</p>`;
}
