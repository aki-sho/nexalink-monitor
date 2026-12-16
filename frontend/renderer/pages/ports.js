import { escapeHtml as esc } from "../components/markup.js";
import { states } from "../../services/network/snapshot.js";
import { columns, displayState, filterRows } from "../../services/network/ports.js";
import { $, options, preserve } from "../ui.js";

export const filterKeys = ["query", "protocol", "state", "adapter", "pid", "port", "change"];
export function initPorts() {
  let sample, changes;
  let page = 0;
  let sort = { key: "process", desc: false };
  const selected = new Set();
  let filtered = [],
    visible = [];
  const root = $("portsRoot"),
    body = root.querySelector("tbody");
  const keys = Object.keys(columns);
  const filters = () => Object.fromEntries(filterKeys.map((k) => [k, $(k).value]));
  const selectedRows = () => filtered.filter((r) => selected.has(r.id));
  const chosen = () => {
    $("copy").disabled = !selected.size;
    $("copy").lastChild.textContent = "選択行コピー" + (selected.size ? ` (${selected.size})` : "");
    const n = visible.filter((r) => selected.has(r.id)).length;
    $("selectAll").disabled = !visible.length;
    $("selectAll").checked = !!n && n === visible.length;
    $("selectAll").indeterminate = n > 0 && n < visible.length;
  };
  const heading = () => {
    $("columns").innerHTML =
      `<th><input type="checkbox" id="selectAll" aria-label="表示中のページを全選択"></th>` +
      keys
        .map(
          (k) =>
            `<th aria-sort="${sort.key === k ? (sort.desc ? "descending" : "ascending") : "none"}">
        <button data-sort="${k}" title="${k === "localPort" ? "ローカル" : k === "remotePort" ? "リモート" : ""}${columns[k]}で並べ替え">${columns[k]}<span>${sort.key === k ? (sort.desc ? "↓" : "↑") : "↕"}</span></button></th>`,
        )
        .join("");
  };
  function render(reset = false) {
    if (!sample) return;
    const f = filters();
    filtered = filterRows(sample.rows, f, sort, changes?.marks);
    const ids = new Set(filtered.map((r) => r.id));
    for (const id of selected) if (!ids.has(id)) selected.delete(id);
    // Large tables are paged after filtering, never truncated at acquisition.
    const pages = Math.ceil(filtered.length / 250);
    if (reset) {
      page = 0;
      root.scrollTop = 0;
    }
    if (pages < 2) page = 0;
    if (page >= pages) page = Math.max(0, pages - 1);
    $("pageNav").hidden = pages < 2;
    if (pages >= 2) {
      options(
        $("page"),
        [[-1, "全件表示"], ...Array.from({ length: pages }, (_, n) => [n, `${n + 1} / ${pages}`])],
        page,
      );
      $("prev").disabled = page <= 0;
      $("next").disabled = page < 0 || page >= pages - 1;
    }
    visible = page < 0 ? filtered : filtered.slice(page * 250, (page + 1) * 250);
    $("pageInfo").textContent =
      page < 0
        ? `${visible.length} 件`
        : `${page * 250 + 1} – ${page * 250 + visible.length} / ${filtered.length} 件`;
    $("connectionListCount").textContent =
      `${filtered.length.toLocaleString()} / ${sample.rows.length.toLocaleString()} 件`;
    $("more").classList.toggle("active", !!(f.pid || f.port || f.change));
    const markup = visible
      .map((row, i) => {
        const mark = changes?.marks.get(row.id);
        const label = displayState(row.state);
        const checked = selected.has(row.id);
        const stale = sample.errors[row.group];
        return `<tr class="${checked ? "chosen " : ""}${stale ? "stale" : ""}" data-row="${i}">
        <td><input type="checkbox" aria-label="${esc(row.process)} ${row.localPort} を選択" data-focus="${esc(row.id)}" ${checked ? "checked" : ""}></td>
        <td title="${esc(row.process)}">${mark ? `<small>${mark}</small>` : ""}${esc(row.process)}</td>
        <td>${row.pid}</td><td>${row.protocol}<sup>${row.group.at(-1)}</sup></td>
        <td title="${esc(row.localAddress)}">${esc(row.localAddress)}</td><td>${row.localPort}</td>
        <td title="${esc(row.remoteAddress)}">${esc(row.remoteAddress)}</td><td>${row.remotePort ?? "—"}</td>
        <td><span class="state ${row.state === "Established" ? "connected" : row.state === "Listen" ? "listen" : row.protocol === "UDP" ? "udp" : ""}" title="${esc(row.state)}">${esc(label)}</span></td>
        <td title="${esc(row.adapter)}">${esc(row.adapter)}</td></tr>`;
      })
      .join("");
    if (body._markup !== markup) {
      const top = root.scrollTop,
        left = root.scrollLeft;
      preserve(
        body,
        markup ||
          `<tr><td class="empty" colspan="10">${sample.rows.length ? "条件に一致する通信はありません。" : "表示できる通信はありません。"}</td></tr>`,
      );
      root.scrollTop = top;
      root.scrollLeft = left;
    }
    chosen();
  }
  function update(next, diff) {
    sample = next;
    changes = diff;
    const pick = $("adapter").value;
    const entries = [
      ["", "すべてのアダプター"],
      ["*", "全アドレス待受・割当"],
      ...sample.adapters.map((a) => [a.id, a.name]),
    ];
    if (pick && !entries.some(([id]) => id === pick)) entries.push([pick, "選択中（未接続）"]);
    options($("adapter"), entries, pick);
    const count = (state) => sample.rows.filter((r) => r.state === state).length;
    const tcp = sample.rows.filter((r) => r.protocol === "TCP").length;
    $("counts").innerHTML =
      `<span>TCP ${tcp}</span><i></i><span class="positive">確立済み ${count("Established")}</span>
      <span class="blue">待受 ${count("Listen")}</span><span>その他 ${tcp - count("Established") - count("Listen")}</span>
      <i></i><span class="purple">UDP ${sample.rows.length - tcp}</span>` +
      (pick && pick !== "*" ? "<span>アドレス一致のみ</span>" : "");
    render();
  }
  heading();
  options(
    $("state"),
    [["", "すべての状態"], ...Object.entries(states).map(([k, v]) => [k, `${v} (${k})`])],
    "",
  );
  $("columns").addEventListener("click", (e) => {
    const key = e.target.closest("[data-sort]")?.dataset.sort;
    if (!key) return;
    sort = { key, desc: sort.key === key && !sort.desc };
    heading();
    render(true);
    $("columns").querySelector(`[data-sort="${key}"]`).focus({ preventScroll: true });
  });
  $("columns").addEventListener("change", (e) => {
    if (e.target.id !== "selectAll") return;
    for (const row of visible)
      if (e.target.checked) selected.add(row.id);
      else selected.delete(row.id);
    render();
  });
  body.addEventListener("change", (e) => {
    const item = visible[Number(e.target.closest("tr").dataset.row)];
    if (e.target.checked) selected.add(item.id);
    else selected.delete(item.id);
    e.target.closest("tr").classList.toggle("chosen", e.target.checked);
    body._markup = null;
    chosen();
  });
  for (const key of filterKeys) $(key).addEventListener("input", () => render(true));
  function clear(adapter = "") {
    for (const k of filterKeys) $(k).value = k === "adapter" ? adapter : "";
    selected.clear();
    render(true);
  }
  $("clear").onclick = () => clear();
  $("more").onclick = () => {
    $("moreFilters").hidden = !$("moreFilters").hidden;
    $("more").setAttribute("aria-expanded", String(!$("moreFilters").hidden));
  };
  $("page").onchange = () => {
    page = Number($("page").value);
    root.scrollTop = 0;
    render();
  };
  $("prev").onclick = () => {
    page--;
    root.scrollTop = 0;
    render();
  };
  $("next").onclick = () => {
    page++;
    root.scrollTop = 0;
    render();
  };
  return { update, clear, selectedRows, filters, filtered: () => filtered };
}
