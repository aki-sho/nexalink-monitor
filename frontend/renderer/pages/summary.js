import { escapeHtml } from "../components/markup.js";
import { $, icon, measure, options, time } from "../ui.js";

const _points = new Map();
export function plot(el, series) {
  const rx = series.map((p) => p.rxRate),
    tx = series.map((p) => p.txRate);
  const peak = Math.max(1, ...rx, ...tx);
  const max = 10 ** Math.floor(Math.log10(peak));
  const top = Math.ceil(peak / max) * max;
  const paths = [rx, tx]
    .map((values, i) => {
      const color = i ? "#aa96ff" : "#39d6b7";
      const coords = values.map((v, j) => [600 - (values.length - 1 - j) * 10, 82 - (76 * (v ?? 0)) / top]);
      let lines = "",
        area = "",
        start = null;
      for (let j = 0; j < coords.length; j++) {
        if (values[j] == null) continue;
        const [x, y] = coords[j];
        if (start == null) {
          start = x;
          lines += `M${x},${y}`;
          area += `M${x},82`;
        }
        lines += `L${x},${y}`;
        area += `L${x},${y}`;
        if (values[j + 1] == null) {
          area += `L${x},82Z`;
          start = null;
        }
      }
      const last = coords.at(-1);
      return `<defs><linearGradient id="area${i}" x1="0" x2="0" y1="0" y2="1"><stop stop-color="${color}" stop-opacity=".23"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs>
      <path d="${area}" fill="url(#area${i})"/><path d="${lines}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>
      ${last && values.at(-1) != null ? `<circle fill="${color}" cx="${last[0]}" cy="${last[1]}" r="3"/>` : ""}`;
    })
    .join("");
  el.innerHTML = `<div class="plot"><span>${measure(top)}</span>
    <svg viewBox="0 0 606 86" preserveAspectRatio="none" aria-label="直近の送受信速度">
    <path d="M0 6H600 M0 44H600 M0 82H600" stroke="#32425b" stroke-dasharray="4 4"/>${paths}</svg></div>
    <div class="axis"><span>${time(series[0]?.at)}</span><span>${series.length < 2 ? "次の取得から速度を表示" : "直近 " + series.length + " 回"}</span><span>${time(series.at(-1)?.at)}</span></div>`;
}
export function recordSpeeds(sample) {
  if (sample.errors.interfaces) return;
  const active = new Set(sample.adapters.map((a) => a.id));
  for (const id of _points.keys()) if (!active.has(id)) _points.delete(id);
  for (const a of sample.adapters) {
    const series = _points.get(a.id) ?? [];
    series.push({ at: sample.times.interfaces, rxRate: a.rxRate, txRate: a.txRate });
    if (series.length > 61) series.shift();
    _points.set(a.id, series);
  }
}
export function summary(sample, preferred) {
  const adapters = sample.adapters;
  const a = adapters.find((a) => a.id === preferred) ?? adapters[0];
  options(
    $("trafficAdapter"),
    adapters.map((a) => [a.id, a.name]),
    a?.id ?? "",
  );
  $("rates").innerHTML = [
    ["down", "受信", a?.rxRate],
    ["up", "送信", a?.txRate],
  ]
    .map(([id, label, value]) => {
      const [number, unit] = measure(value).split(" ");
      return `<div class="${id}">${icon(id)}${label}<strong>${number}</strong> ${unit ?? ""}</div>`;
    })
    .join("");
  plot($("graph"), _points.get(a?.id) ?? []);
  const route = (family) => adapters.find((row) => row[`default${family}`])?.name || "なし";
  $("summaryRoot").innerHTML = [
    ["既定 IPv4", route(4)],
    ["既定 IPv6", route(6)],
    ["選択中の IPv4", a?.ipv4],
    ["DNS", a?.dns],
  ]
    .map(
      ([label, v]) =>
        `<div><dt>${label}</dt><dd title="${escapeHtml(v || "")}">${escapeHtml(v || "—")}</dd></div>`,
    )
    .join("");
  return a?.id;
}
