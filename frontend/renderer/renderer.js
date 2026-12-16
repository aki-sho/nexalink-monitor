import { initNavigation } from "./navigation.js";
import { initHelp } from "./help.js";
import { initPorts } from "./pages/ports.js";
import { initActions } from "./actions.js";
import { difference } from "./pages/comparison.js";
import { recordSpeeds, summary } from "./pages/summary.js";
import { renderAdapters } from "./pages/adapters.js";
import { escapeHtml as esc } from "./components/markup.js";
import { $, dialog, icon, time, toast } from "./ui.js";
import { groups, compare, mergeSample, snapshot } from "../services/network/snapshot.js";

const { core, app } = window.__TAURI__ ?? {};
const invoke = (command, args) => core.invoke(command, args);
const help = initHelp(invoke);
const prefs = { interval: 5, paused: false, mask: true, publicIp: false };
try {
  const saved = JSON.parse(localStorage.getItem("monitor.v1")) ?? {};
  if ([1, 2, 5, 10, 30, 60, 300].includes(saved.interval)) prefs.interval = saved.interval;
  for (const flag of ["paused", "mask", "publicIp"])
    if (typeof saved[flag] === "boolean") prefs[flag] = saved[flag];
} catch {
  toast("設定を読み込めなかったため初期値で起動します。");
}
if (window.__NEXALINK_SELF_TEST__) {
  prefs.publicIp = false;
  prefs.paused = true;
}
function savePrefs() {
  try {
    localStorage.setItem("monitor.v1", JSON.stringify(prefs));
  } catch {
    toast("設定を保存できません。今回の起動中のみ適用します。");
  }
}
const ports = initPorts();
let raw,
  sample,
  selected,
  before,
  diff,
  timer,
  busy = false,
  pendingManual = false;
let lastFailure = "",
  publicFailure = "",
  publicBusy = false,
  publicEpoch = 0,
  lastLookup = 0;
let version = "";
const listHistory = initActions(() => sample, ports, invoke, prefs, savePrefs);
function renderActivity() {
  const issues = Object.entries(sample?.errors ?? {});
  const error = lastFailure || issues.length || publicFailure;
  const status = $("refreshStatus");
  status.dataset.state = error ? "error" : prefs.paused ? "paused" : "ready";
  status.textContent = lastFailure
    ? "取得失敗"
    : error
      ? "一部失敗"
      : !sample
        ? "取得中"
        : prefs.paused
          ? "一時停止中"
          : "監視中";
  const warnings = issues.map(
    ([key, message]) =>
      `${groups[key]}　${message}（${sample.times[key] ? time(sample.times[key], true) + " の値を表示" : "未取得"}）`,
  );
  if (lastFailure) warnings.unshift(lastFailure + (sample ? "　前回の結果を表示しています。" : ""));
  $("refreshError").textContent = warnings.join("\n");
  $("refreshError").hidden = !warnings.length;
  $("pauseButton").innerHTML = prefs.paused ? icon("play") + "再開" : icon("pause") + "一時停止";
  $("pauseButton").setAttribute("aria-pressed", String(prefs.paused));
  $("reloadButton").disabled = busy || !core;
  $("saveButton").disabled = !sample;
  $("adapterCsv").disabled = !sample?.adapters.length;
  $("csv").disabled = !sample;
  $("lastTime").textContent = time(sample?.capturedAt);
  $("lastTime").title = time(sample?.capturedAt, true);
}
async function lookupPublic(force) {
  if (!core || !prefs.publicIp || publicBusy || (!force && Date.now() - lastLookup < 300000)) return;
  const epoch = publicEpoch;
  publicBusy = true;
  lastLookup = Date.now();
  $("publicIp").textContent = "照会中…";
  try {
    const value = await invoke("get_public_ip");
    if (epoch !== publicEpoch) return;
    $("publicIp").textContent = value;
    $("publicIp").title = "照会時刻　" + time(Date.now(), true);
    publicFailure = "";
  } catch (e) {
    if (epoch !== publicEpoch) return;
    $("publicIp").textContent = "照会失敗";
    $("publicIp").title = "";
    publicFailure = String(e);
  } finally {
    publicBusy = false;
    $("publicError").textContent = publicFailure;
    $("publicError").hidden = !publicFailure;
    renderActivity();
    if (epoch !== publicEpoch && prefs.publicIp) lookupPublic(true);
  }
}
function settings() {
  dialog(
    "設定",
    `<label class="check"><input type="checkbox" id="external" ${prefs.publicIp ? "checked" : ""}>公開 IPv4 を ipify に照会する</label>
    <p>有効時は起動と手動更新、監視中は約5分ごとに api.ipify.org へ HTTPS 接続します。接続元の公開 IP が外部サービスに伝わります。</p>
    <p>オフにすると以降の照会を停止し、表示を消去します。PC 内の通信監視はそのまま利用できます。</p>
    <h3>履歴と出力</h3><p>履歴は手動保存のみです。CSV・コピーのマスキングは通信一覧で切り替えられます。</p>
    <h3>NexaLink Monitor ${esc(version)}</h3><p>Windows 用ネットワークモニター　・　MIT License</p>`,
    "適用",
    () => {
      const enabled = $("external").checked;
      if (prefs.publicIp === enabled) return;
      prefs.publicIp = enabled;
      publicEpoch++;
      savePrefs();
      if (enabled) lookupPublic(true);
      else {
        $("publicIp").textContent = "照会オフ";
        $("publicIp").title = "";
        publicFailure = "";
        $("publicError").hidden = true;
        renderActivity();
      }
    },
  );
}
function present() {
  recordSpeeds(sample);
  summary(sample, selected);
  renderAdapters(sample, selected);
  ports.update(sample, diff);
  $("changes").disabled = !diff;
  $("changes").innerHTML = diff
    ? `前回比 <span class="positive">+${diff.added.length}</span><span class="negative">−${diff.removed.length}</span> 変化 ${diff.changed.length} ›`
    : "初回取得";
}
function schedule() {
  clearTimeout(timer);
  if (core && !busy && !prefs.paused) timer = setTimeout(() => load(false), prefs.interval * 1000);
}
async function load(manual) {
  if (!core) return;
  if (busy) {
    if (manual) pendingManual = true;
    return;
  }
  clearTimeout(timer);
  busy = true;
  $("reloadButton").disabled = true;
  lookupPublic(manual);
  try {
    const data = await invoke("get_network_info");
    if (Object.keys(groups).every((k) => data.errors[k]))
      throw new Error("すべての項目で取得に失敗しました。" + Object.values(data.errors).join(" / "));
    const next = mergeSample(raw, data);
    const result = snapshot(next, sample);
    diff = sample ? compare(sample, result) : null;
    before = sample;
    sample = result;
    raw = next;
    lastFailure = "";
    present();
    if (window.__NEXALINK_SELF_TEST__) {
      const rendered = document.querySelectorAll("#endpoints tbody tr[data-row]").length;
      const ok =
        !Object.keys(sample.errors).length &&
        !!sample.adapters.length &&
        rendered === Math.min(250, sample.rows.length) &&
        $("adapterList").querySelectorAll("tbody tr").length === sample.adapters.length;
      await help("bug");
      const validForm = $("reportCategory")?.options.length === 9 && $("reportSend")?.disabled;
      $("support").close();
      await help("feedback");
      const validFeedback = $("reportCategory")?.options.length === 9 && $("reportSend")?.disabled;
      await invoke("finish_self_test", { ok: Boolean(ok && validForm && validFeedback) });
    }
  } catch (e) {
    lastFailure = String(e);
    if (window.__NEXALINK_SELF_TEST__) await invoke("finish_self_test", { ok: false });
  } finally {
    busy = false;
    renderActivity();
    if (pendingManual) {
      pendingManual = false;
      load(true);
    } else schedule();
  }
}
$("interval").value = prefs.interval;
$("interval").onchange = () => {
  prefs.interval = Number($("interval").value);
  savePrefs();
  schedule();
};
$("pauseButton").onclick = () => {
  prefs.paused = !prefs.paused;
  savePrefs();
  renderActivity();
  if (prefs.paused) clearTimeout(timer);
  else load(false);
};
$("reloadButton").onclick = () => load(true);
$("settingsButton").onclick = settings;
$("publicButton").onclick = settings;
$("changes").onclick = () => dialog("前回の取得結果との差分", difference(before, sample, diff));
function selectAdapter(id) {
  selected = id;
  summary(sample, id);
  renderAdapters(sample, id);
}
$("trafficAdapter").onchange = () => selectAdapter($("trafficAdapter").value);
$("adapterList").onclick = (e) => {
  const tr = e.target.closest("[data-index]");
  if (tr) selectAdapter(sample.adapters.find((a) => a.index === Number(tr.dataset.index))?.id);
};
$("linkAdapter").onclick = () => {
  const adapter = sample.adapters.find((a) => a.id === selected) ?? sample.adapters[0];
  if (!adapter) return;
  selectAdapter(adapter.id);
  ports.clear(adapter.id);
  location.hash = "overview";
};
initNavigation((page) => {
  if (page === "history") listHistory();
});
if (core) {
  app
    ?.getVersion()
    .then((v) => {
      version = "v" + v;
    })
    .catch(() => {});
  renderActivity();
  load(false);
} else {
  lastFailure = "情報を取得するには Windows 版の NexaLink Monitor を起動してください。";
  renderActivity();
}
