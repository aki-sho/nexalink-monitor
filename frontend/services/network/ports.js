import { states, adapterFields } from "./snapshot.js";

export const columns = {
  process: "プロセス",
  pid: "PID",
  protocol: "種類",
  localAddress: "ローカル IP",
  localPort: "ポート",
  remoteAddress: "リモート IP",
  remotePort: "ポート",
  state: "状態",
  adapter: "アダプター",
};
const _collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });
export function displayState(state) {
  return states[state] ?? state;
}
export function filterRows(rows, f, sort, marks = new Map()) {
  const terms = f.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = rows.filter((row) => {
    if (f.protocol && row.protocol !== f.protocol) return false;
    if (f.state && row.state !== f.state) return false;
    if (f.pid && String(row.pid) !== f.pid) return false;
    if (f.port && String(row.localPort) !== f.port && String(row.remotePort ?? "") !== f.port) return false;
    if (f.adapter && !(f.adapter === "*" ? row.wildcard : row.adapterIds.includes(f.adapter))) return false;
    if (f.change && marks.get(row.id) !== f.change) return false;
    if (!terms.length) return true;
    const all = [...Object.keys(columns).map((key) => row[key]), displayState(row.state), row.group]
      .join(" ")
      .toLowerCase();
    return terms.every((q) => all.includes(q));
  });
  return list.sort((a, b) => {
    const x = a[sort.key],
      y = b[sort.key];
    if (x == null || y == null) return Number(x == null) - Number(y == null);
    const result = typeof x === "number" ? x - y : _collator.compare(x, y);
    return sort.desc ? -result : result;
  });
}
export function safeCell(value, delimiter) {
  let text = String(value ?? "");
  if (/^[\s\u0000-\u001f]*[=+@-]/.test(text) || /^[\r\n\t]/.test(text)) text = "'" + text;
  if (delimiter === "\t") return text.replace(/[\t\r\n]/g, " ");
  return `"${text.replaceAll('"', '""')}"`;
}
export function serialize(headers, lines, delimiter) {
  return (
    [headers, ...lines].map((line) => line.map((v) => safeCell(v, delimiter)).join(delimiter)).join("\r\n") +
    "\r\n"
  );
}
export function exportConnections(rows, { masked, scope, filters = "", errors = [], delimiter = "," }) {
  const headers = [
    "取得日時 (UTC)",
    "出力範囲",
    "条件",
    "出力件数",
    "取得エラー",
    "マスキング",
    "プロセス",
    "PID",
    "種類",
    "IP バージョン",
    "ローカル IP",
    "ローカルポート",
    "リモート IP",
    "リモートポート",
    "状態",
    "アダプター",
  ];
  const redact = (value) => (masked && value != null ? "***" : value);
  return serialize(
    headers,
    rows.map((r) => [
      new Date(r.capturedAt).toISOString(),
      scope,
      masked ? "" : filters,
      rows.length,
      errors.join(" / "),
      masked ? "有効" : "無効",
      redact(r.process),
      redact(r.pid),
      r.protocol,
      r.group.endsWith("6") ? 6 : 4,
      redact(r.localAddress),
      r.localPort,
      redact(r.remoteAddress),
      r.remotePort,
      r.state,
      redact(r.adapter),
    ]),
    delimiter,
  );
}
export function exportAdapters(sample, masked) {
  const fields = {
    ...adapterFields,
    rxRate: "受信 bps",
    txRate: "送信 bps",
    rx: "受信 bytes",
    tx: "送信 bytes",
    rxErrors: "受信エラー",
    txErrors: "送信エラー",
    rxDrops: "受信破棄",
    txDrops: "送信破棄",
  };
  const secrets = new Set(["name", "ipv4", "mask", "ipv6", "gateway4", "gateway6", "dns", "mac"]);
  const time = (k) => (sample.times[k] ? new Date(sample.times[k]).toISOString() : "");
  return serialize(
    [
      "統計取得日時 (UTC)",
      "IP 取得日時 (UTC)",
      "経路取得日時 (UTC)",
      "取得エラー",
      "マスキング",
      ...Object.values(fields),
    ],
    sample.adapters.map((a) => [
      time("interfaces"),
      time("configs"),
      time("routes"),
      Object.keys(sample.errors).join(" / "),
      masked ? "有効" : "無効",
      ...Object.keys(fields).map((k) => (masked && secrets.has(k) ? "***" : a[k])),
    ]),
    ",",
  );
}
