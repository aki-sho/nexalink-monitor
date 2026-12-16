import { historyLimit, historyAction } from "../services/history.js";
import { compare, groups } from "../services/network/snapshot.js";
import { exportAdapters, exportConnections } from "../services/network/ports.js";
import { $, dialog, options, time, toast } from "./ui.js";
import { escapeHtml as esc } from "./components/markup.js";
import { detailRows, difference } from "./pages/comparison.js";
import { details } from "./pages/adapters.js";

export function initActions(current, ports, invoke, prefs, savePrefs) {
  let historyVersion = 0,
    saved;
  const errorList = (sample) => Object.keys(sample.errors).map((k) => groups[k]);
  function saveFile(sample, scope = "live") {
    if (!sample) return;
    // Capture arrays now so a periodic refresh cannot silently change the export.
    const selected = ports.selectedRows(),
      filtered = ports.filtered();
    const filters = Object.entries(ports.filters())
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
    const sets =
      scope === "adapters"
        ? [["アダプター", null]]
        : scope === "history"
          ? [
              ["保存した全通信", sample.rows],
              ["アダプター", null],
            ]
          : [
              ["絞り込み結果", filtered],
              ["全通信", sample.rows],
              ["選択した通信", selected],
              ["アダプター", null],
            ];
    const choices = sets
      .map(([label, rows], i) => {
        const count = rows?.length ?? sample.adapters.length;
        return `<option value="${i}" ${count ? "" : "disabled"}>${label}　${count} 件</option>`;
      })
      .join("");
    const errors = errorList(sample);
    dialog(
      "CSV 出力",
      `<p>取得日時　${time(sample.capturedAt, true)}</p>
      ${errors.length ? `<p class="warning">一部に前回値または未取得の項目があります。${errors.join("、")}</p>` : ""}
      <label class="field">出力対象<select id="scope">${choices}</select></label>
      <label class="check"><input type="checkbox" id="redact" ${prefs.mask ? "checked" : ""}>識別情報をマスキング</label>
      <p>IP・MAC・アダプター名・プロセス名・PID・検索条件を隠します。ポート番号、状態、統計、取得時刻は残ります。</p>`,
      "保存先を選択",
      async () => {
        const option = sets[$("scope").value];
        if (!option) return false;
        const [label, rows] = option;
        const content = rows
          ? exportConnections(rows, {
              scope: label,
              filters: label === "絞り込み結果" || rows === selected ? filters : "",
              masked: $("redact").checked,
              errors,
            })
          : exportAdapters(sample, $("redact").checked);
        if (!(await invoke("save_csv", { content, adapters: !rows }))) return false;
        toast("CSV を保存しました。");
      },
    );
    $("confirm").disabled = $("scope").selectedIndex < 0;
  }
  $("mask").checked = prefs.mask;
  $("mask").onchange = () => {
    prefs.mask = $("mask").checked;
    savePrefs();
  };
  $("csv").onclick = () => saveFile(current());
  $("adapterCsv").onclick = () => saveFile(current(), "adapters");
  $("historyCsv").onclick = () => saveFile(saved, "history");
  $("copy").onclick = async () => {
    const rows = ports.selectedRows();
    if (!rows.length) return;
    const text = exportConnections(rows, {
      scope: "選択行",
      masked: prefs.mask,
      delimiter: "\t",
      errors: errorList(current()),
    });
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.append(area);
      try {
        area.select();
        if (!document.execCommand("copy")) throw new Error();
      } catch {
        toast("コピーできませんでした。CSV 出力をお試しください。");
        return;
      } finally {
        area.remove();
      }
    }
    toast(`${rows.length} 件を${prefs.mask ? "マスキングして" : ""}コピーしました。`);
  };
  async function showSaved() {
    const version = ++historyVersion;
    const id = Number($("from").value);
    const body = $("historyBody");
    saved = null;
    body.innerHTML = "";
    for (const k of ["deleteSnapshot", "historyCsv", "compare"]) $(k).disabled = true;
    if (!id) {
      body.innerHTML =
        "<p class='empty'>保存履歴がありません。「履歴に保存」から現在の状態を記録できます。</p>";
      return;
    }
    const sample = await historyAction("read", id);
    if (version !== historyVersion) return;
    if (!sample) throw new Error("この履歴は見つかりません。履歴を開き直してください。");
    saved = sample;
    for (const k of ["deleteSnapshot", "historyCsv", "compare"]) $(k).disabled = false;
    body.innerHTML = `<h3>${time(id, true)}　通信 ${sample.rows.length} 件 ／ アダプター ${sample.adapters.length} 件</h3>
      ${errorList(sample).length ? `<p class="warning">取得失敗（前回値または未取得）　${errorList(sample).join("、")}</p>` : ""}
      <details><summary>保存した IP 設定と統計</summary>${sample.adapters.map((a) => `<details><summary>${esc(a.name)}</summary>${details(a)}</details>`).join("")}</details>
      ${detailRows(sample.rows)}`;
  }
  async function listHistory() {
    try {
      const keys = (await historyAction("list")).reverse();
      const choices = keys.map((k) => [k, time(k, true) + "." + String(k % 1000).padStart(3, "0")]);
      options($("from"), choices, keys[0] ?? "");
      options($("to"), [["now", "現在の取得結果"], ...choices], "now");
      await showSaved();
    } catch (e) {
      toast("履歴を開けませんでした。" + String(e));
    }
  }
  $("saveButton").onclick = () => {
    const sample = current();
    if (!sample) return;
    dialog(
      "履歴に保存",
      `<p>${time(sample.capturedAt, true)}　通信 ${sample.rows.length} 件 ／ アダプター ${sample.adapters.length} 件</p>
      ${errorList(sample).length ? `<p class="warning">取得失敗のため、前回値または未取得の項目があります。${errorList(sample).join("、")}</p>` : ""}
      <p>IP・MAC・プロセス名を含む全件をマスキングせずに、この PC に保存します。公開 IP は含めません。${historyLimit} 件を超えると古い履歴から削除します。</p>`,
      "保存する",
      async () => {
        await historyAction("save", null, sample);
        if (!$("history").hidden) await listHistory();
        toast("取得結果を保存しました。");
      },
    );
  };
  $("from").onchange = () => showSaved().catch((e) => toast(String(e)));
  $("deleteSnapshot").onclick = () => {
    const id = saved.capturedAt;
    dialog(
      "履歴を削除",
      `<p>${time(id, true)} の取得結果を削除します。元に戻せません。</p>`,
      "削除する",
      async () => {
        await historyAction("remove", id);
        await listHistory();
        toast("選択した履歴を削除しました。");
      },
    );
  };
  $("compare").onclick = async () => {
    try {
      const before = saved;
      const id = $("to").value;
      const after = id === "now" ? current() : await historyAction("read", Number(id));
      if (!after || !before) return toast("比較する取得結果を選んでください。");
      if (after.capturedAt === before.capturedAt) return toast("異なる時点を選んでください。");
      dialog("履歴を比較", difference(before, after, compare(before, after)));
    } catch (e) {
      toast(String(e));
    }
  };
  return listHistory;
}
