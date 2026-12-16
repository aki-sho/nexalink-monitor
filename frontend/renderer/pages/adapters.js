import { escapeHtml as esc, createDetailList } from "../components/markup.js";
import { linkStates } from "../../services/network/snapshot.js";
import { $, measure, preserve } from "../ui.js";

export function renderAdapters(sample, selected) {
  const rows = sample.adapters;
  const pick = rows.find((a) => a.id === selected) ?? rows[0];
  $("adapterCount").textContent = rows.length + " 件";
  const body = rows
    .map(
      (a) => `<tr data-index="${a.index}" class="${a === pick ? "chosen" : ""}">
    <td><button class="link" data-focus="${a.index}" aria-pressed="${a === pick}">${esc(a.name)}</button>
    ${a.default4 ? "<small>IPv4 既定</small>" : ""}${a.default6 ? "<small>IPv6 既定</small>" : ""}</td>
    <td class="${a.status === "Up" ? "positive" : ""}">${linkStates[a.status] ?? esc(a.status)}</td>
    <td>${esc(a.ipv4 || "—")}</td><td>${measure(a.linkRx)}</td>
    <td class="positive">${measure(a.rxRate)}</td><td class="purple">${measure(a.txRate)}</td>
    <td>${a.rxErrors + a.txErrors}</td></tr>`,
    )
    .join("");
  preserve(
    $("adapterList"),
    rows.length
      ? `<table><thead><tr>${["名前", "状態", "IPv4", "リンク受信", "受信速度", "送信速度", "エラー"].map((s) => `<th>${s}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`
      : "<p>アダプターを表示できません。</p>",
  );
  $("linkAdapter").disabled = !pick;
  $("adapterHeading").textContent = pick ? pick.name : "IP / DNS と統計";
  $("adapterInfo").innerHTML = pick ? details(pick) : "";
  return pick?.id;
}
export function details(a) {
  const section = (title, items) => `<section><h3>${title}</h3>${createDetailList(items)}</section>`;
  return `<p>${esc(a.description)} ・ インデックス ${a.index}</p>
    <div class="detail-columns">
    ${section("IP / DNS", [
      ["IPv4", a.ipv4],
      ["サブネットマスク", a.mask],
      ["IPv6", a.ipv6],
      ["ゲートウェイ IPv4", a.gateway4],
      ["ゲートウェイ IPv6", a.gateway6],
      ["DNS", a.dns],
      ["DHCP IPv4", a.dhcp],
      ["MAC", a.mac],
      ["MTU", a.mtu],
      ["既定経路の合計メトリック", `IPv4　${a.metric4 ?? "—"} / IPv6　${a.metric6 ?? "—"}`],
    ])}
    ${section("リンクと累計統計", [
      ["受信リンク速度", measure(a.linkRx)],
      ["送信リンク速度", measure(a.linkTx)],
      ["現在の受信速度", measure(a.rxRate)],
      ["現在の送信速度", measure(a.txRate)],
      ["累計受信量", measure(a.rx, true)],
      ["累計送信量", measure(a.tx, true)],
      ["受信 / 送信エラー", `${a.rxErrors} / ${a.txErrors}`],
      ["受信 / 送信の破棄", `${a.rxDrops} / ${a.txDrops}`],
    ])}</div><p>速度は前回との差から算出します。累計は Windows のカウンター値で、アダプターの再起動などでリセットされます。</p>`;
}
