import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, realpathSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fixture } from "./fixture.js";

const browser = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((p) => existsSync(p));

function stub(fixture) {
  window.reports = [];
  window.calls = 0;
  window.externalCalls = 0;
  window.__TAURI__ = {
    app: { getVersion: async () => "1.3.0" },
    core: {
      invoke: async (command, args) => {
        if (command === "get_support_info") {
          return {
            softwareName: "NexaLink Monitor",
            version: "1.3.0",
            environment: "Windows 10.0 (Build 19045) / x86_64 / ポータブル版",
            messageLimit: 4000,
            license: "MIT License\nCopyright (c) 2026 akisho",
            bug: [
              "起動・終了時の不具合",
              "機能・処理の不具合",
              "画面表示の不具合",
              "操作時の不具合",
              "動作遅延・フリーズ",
              "強制終了・クラッシュ",
              "インストール・アップデート",
              "その他",
            ],
            feedback: [
              "新機能の追加",
              "既存機能の改善",
              "画面デザインの改善",
              "操作性の改善",
              "処理速度・性能の改善",
              "対応環境の拡充",
              "操作マニュアルの改善",
              "その他",
            ],
          };
        }
        if (command === "check_update") {
          if (window.noUpdateService) throw "GitHub に接続できませんでした。";
          return { current: "1.3.0", latest: "1.10.0", available: true };
        }
        if (command === "open_releases") {
          window.releaseOpened = true;
          return;
        }
        if (command === "send_feedback") {
          window.reports.push(args);
          return new Promise((resolve, reject) => {
            window.succeed = resolve;
            window.failSend = reject;
          });
        }
        if (command === "save_csv") {
          window.csvSaved = args;
          return true;
        }
        if (command === "get_public_ip") {
          window.externalCalls++;
          throw "ipify test failure";
        }
        if (command !== "get_network_info") throw Error("Unexpected command");
        window.calls++;
        if (window.fail) throw "<img src=x onerror=alert(1)>";
        const data = fixture(window.calls);
        if (window.partial) {
          data.tcp4 = [];
          data.errors.tcp4 = "TCP issue";
        }
        return data;
      },
    },
  };
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async (text) => {
        window.clip = text;
      },
    },
  });
}
async function exercise() {
  const el = (id) => document.getElementById(id);
  const click = (id) => el(id).click();
  const tick = (n = 20) => new Promise((resolve) => setTimeout(resolve, n));
  const check = (ok, why) => {
    if (!ok) throw new Error(why + " | " + el("refreshError").textContent + " / " + el("toast").textContent);
  };
  const until = async (fn, label) => {
    for (let i = 0; i < 200; i++) {
      if (fn()) return;
      await tick(25);
    }
    check(false, label);
  };
  const set = (id, v, event = "input") => {
    el(id).value = v;
    el(id).dispatchEvent(new Event(event));
  };
  const done = (msg) => {
    document.body.setAttribute("data-result", msg);
    fetch("/done");
  };
  try {
    await until(() => !el("saveButton").disabled, "initial");
    check(window.externalCalls === 0, "public IP opt out");
    check(el("connectionListCount").textContent.includes("502"), "total");
    const started = performance.now();
    set("interval", "1", "change");
    await until(() => window.calls >= 2, "scheduled refresh");
    check(window.calls === 2 && performance.now() - started >= 950, "interval change");
    click("pauseButton");
    await tick(1100);
    check(window.calls === 2, "pause");
    click("pauseButton");
    await tick();
    check(window.calls === 3, "resume");
    click("pauseButton");
    set("page", "-1", "change");
    check(document.querySelectorAll("#endpoints tbody tr").length === 502, "all");
    set("query", "service");
    check(el("portsRoot").textContent.includes("9060"), "search all pages");
    click("clear");
    document.querySelector("#endpoints tbody input").click();
    click("copy");
    await tick();
    check(window.clip.includes("***") && !window.clip.includes("192.0."), "copy");
    el("portsRoot").scrollTop = 380;
    click("reloadButton");
    click("reloadButton");
    await tick();
    check(
      window.calls === 4 && !el("copy").disabled && el("portsRoot").scrollTop === 380,
      "selection or scroll",
    );
    click("changes");
    check(el("modalBody").textContent.includes("状態変化"), "changes");
    click("close");
    click("csv");
    click("confirm");
    await tick();
    check(
      window.csvSaved.content.split("\r\n").length === 504 &&
        !window.csvSaved.content.includes("Browser.exe"),
      "csv all",
    );
    window.partial = true;
    click("reloadButton");
    await tick();
    check(
      el("refreshError").textContent.includes("TCP issue") &&
        el("portsRoot").textContent.includes("Browser.exe"),
      "partial failure",
    );
    window.partial = false;
    window.fail = true;
    click("reloadButton");
    await tick();
    check(
      el("refreshError").textContent.includes("前回") && !el("refreshError").children.length,
      "stale after exception",
    );
    window.fail = false;
    click("reloadButton");
    await tick();
    check(el("refreshError").hidden, "recovery");
    location.hash = "adapters";
    await tick();
    document.querySelector('#adapterList [data-index="2"] button').click();
    click("linkAdapter");
    await tick();
    check(el("adapter").value === "2" && el("portsRoot").textContent.includes("DNS.exe"), "linked adapter");
    click("saveButton");
    click("confirm");
    await until(() => !el("modal").open, "history save");
    click("reloadButton");
    await tick();
    location.hash = "history";
    await until(() => el("historyBody").textContent.includes("502"), "read");
    click("compare");
    await until(() => el("modal").open, "compare");
    check(el("modalBody").textContent.includes("状態変化"), "history diff");
    click("close");
    click("deleteSnapshot");
    click("confirm");
    await until(() => el("historyBody").textContent.includes("保存履歴がありません"), "delete");
    click("settingsButton");
    click("external");
    click("confirm");
    await tick();
    check(window.externalCalls === 1 && !el("publicError").hidden, "public error");
    click("settingsButton");
    click("external");
    click("confirm");
    await tick();
    click("reloadButton");
    await tick();
    check(window.externalCalls === 1 && el("publicError").hidden, "public opt out");
    const openHelp = async (page) => {
      click("helpButton");
      check(!el("helpMenu").hidden, "help menu");
      document.querySelector('[data-help="' + page + '"]').click();
      await tick();
      check(el("support").open && el("helpMenu").hidden, "open help dialog");
    };
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "F1" }));
    check(el("support").open && el("supportBody").textContent.includes("通信を監視する"), "manual F1");
    click("supportClose");
    await openHelp("about");
    check(
      el("supportBody").textContent.includes("MIT License") &&
        el("supportBody").textContent.includes("1.3.0"),
      "version and license",
    );
    click("supportClose");
    await openHelp("update");
    check(el("supportBody").textContent.includes("1.10.0"), "update comparison");
    click("openReleases");
    check(window.releaseOpened, "release page");
    click("supportClose");
    window.noUpdateService = true;
    await openHelp("update");
    check(el("supportStatus").textContent.includes("GitHub") && el("openReleases"), "offline fallback");
    click("supportClose");

    for (const kind of ["bug", "feedback"]) {
      await openHelp(kind);
      const start = window.reports.length;
      const menu = el("reportCategory");
      const send = el("reportSend");
      check(
        menu.options.length === 9 &&
          menu.selectedIndex === 0 &&
          menu.selectedOptions[0].text === "未選択" &&
          send.disabled,
        "initial category",
      );
      const label = kind === "bug" ? "画面表示の不具合" : "操作マニュアルの改善";
      set("reportCategory", label, "change");
      set("reportMessage", "　\n");
      check(send.disabled && menu.value === label, "required details");
      set("reportMessage", "𠮷".repeat(2001));
      check(send.disabled, "UTF-16 limit");
      const text = "日本語\n<test> & report";
      set("reportMessage", text);
      check(!send.disabled, "ready");
      send.click();
      send.click();
      el("reportForm").dispatchEvent(new Event("submit", { cancelable: true }));
      check(
        send.disabled &&
          menu.disabled &&
          el("reportCancel").disabled &&
          el("reportMessage").disabled &&
          el("supportClose").disabled &&
          !el("support").dispatchEvent(new Event("cancel", { cancelable: true })),
        "busy lock",
      );
      check(
        window.reports.length === start + 1 &&
          JSON.stringify(window.reports.at(-1)) === JSON.stringify({ kind, category: label, message: text }),
        "single send",
      );
      window.failSend("送信制限中です。60 秒以上待ってから再送してください。");
      await tick();
      check(
        el("supportStatus").textContent.includes("60 秒") &&
          menu.value === label &&
          el("reportMessage").value === text &&
          !send.disabled,
        "429 preserves fields",
      );
      send.click();
      window.succeed();
      await tick();
      check(el("supportBody").textContent.includes("送信が完了") && !el("reportSend"), "success");
      click("supportClose");
      await openHelp(kind);
      check(!el("reportMessage").value && !el("reportCategory").value, "fresh form");
      click("reportCancel");
      check(!el("support").open && window.reports.length === start + 2, "cancel without sending");
    }
    done("passed");
  } catch (e) {
    done(String(e));
  }
}

test("offline dashboard workflow using synthetic IPC", { skip: !browser, timeout: 120000 }, async () => {
  const urls = new Map();
  for (const path of [
    "index.html",
    "renderer/renderer.js",
    "renderer/help.js",
    "styles/help.css",
    "renderer/navigation.js",
    "renderer/ui.js",
    "renderer/actions.js",
    "renderer/components/markup.js",
    "renderer/components/table.js",
    "renderer/pages/summary.js",
    "renderer/pages/adapters.js",
    "renderer/pages/ports.js",
    "renderer/pages/comparison.js",
    "services/history.js",
    "services/network/ports.js",
    "services/network/snapshot.js",
    "assets/nexalink-monitor.png",
    "assets/ui-icons.svg",
    "styles/base.css",
    "styles/layout.css",
    "styles/tables.css",
    "styles/cards.css",
  ]) {
    urls.set("/" + path, readFileSync(join("frontend", path)));
  }
  // Hold the load event until real IndexedDB transactions have finished.
  let hold;
  let completed = false;
  const server = createServer((req, res) => {
    const path = req.url;
    if (path === "/hold") {
      if (completed) return res.end();
      hold = res;
      return;
    }
    if (path === "/done") {
      completed = true;
      hold?.end();
      return res.end();
    }
    const types = {
      js: "text/javascript",
      svg: "image/svg+xml",
      png: "image/png",
      css: "text/css",
      html: "text/html",
    };
    if (path === "/" || path === "/preview") {
      res.setHeader("Content-Type", "text/html;charset=utf-8");
      const script =
        `<script>(${stub})(${fixture})</script>` +
        (path === "/"
          ? `<script>addEventListener("DOMContentLoaded",${exercise})</script>`
          : `<script>addEventListener("load",async()=>{for(let i=0;i<60;i++){document.getElementById("reloadButton").click();await Promise.resolve();await Promise.resolve();}
          const page=${JSON.stringify(process.env.NEXALINK_PREVIEW)};
          if(page!=="1"){
            document.getElementById("helpButton").click();
            document.querySelector('[data-help="'+page+'"]')?.click();
          }
          })</script>`);
      return res.end(
        urls
          .get("/index.html")
          .toString()
          .replace("</head>", () => script + "</head>")
          .replace("<body>", path === "/" ? '<body><img hidden src="/hold" alt="">' : "<body>"),
      );
    }
    if (!urls.has(path)) {
      res.writeHead(404);
      return res.end();
    }
    res.setHeader("Content-Type", types[path.split(".").at(-1)]);
    res.end(urls.get(path));
  });
  const profile = mkdtempSync(join(tmpdir(), "nexalink-test-"));
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    const run = async (args) =>
      promisify(execFile)(
        browser,
        [
          "--headless",
          "--disable-gpu",
          "--disable-background-networking",
          "--no-first-run",
          "--disable-component-update",
          "--no-default-browser-check",
          "--user-data-dir=" + profile,
          ...args,
        ],
        { windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 60000 },
      );
    if (process.env.NEXALINK_PREVIEW) {
      for (const size of ["1280,900", "640,480"])
        await run([
          "--virtual-time-budget=3000",
          "--window-size=" + size,
          "--screenshot=" + resolve("src-tauri/target/preview-" + size.split(",")[0] + ".png"),
          url + "/preview",
        ]);
    }
    const { stdout } = await run(["--window-size=1280,900", "--dump-dom", url]);
    const result = stdout.match(/<body data-result="([^"]+)"/)?.[1];
    assert.equal(result, "passed", result || stdout.slice(-1200));
  } finally {
    hold?.end();
    server.close();
    assert.equal(dirname(realpathSync(profile)), realpathSync(tmpdir()));
    rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
  }
});
