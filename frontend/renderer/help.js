import { $, options } from "./ui.js";
import { escapeHtml as esc } from "./components/markup.js";

const manual = `
  <div class="manual">
    <h3>通信を監視する</h3>
    <p>起動すると取得を開始します。「自動更新」で間隔を選びます。表をじっくり見るときは「一時停止」、その場で取り直すときは丸い矢印の「再取得」を押します。最終取得時刻と、取得に失敗した項目の表示を確認してください。</p>
    <p>「通信速度」でアダプターを選ぶと、2回目の取得から受信・送信速度を表示します。通信一覧の「前回比」で接続の追加、消失、状態の変化を確認できます。取得の合間に完結した通信は記録されません。</p>
    <h3>目的の通信を探す</h3>
    <p>通信一覧でプロセス名や IP を検索し、プロトコル、状態、アダプターで絞り込みます。「詳細」ではポートや PID を完全一致で指定できます。列見出しで並べ替え、下部のページ選択で「全件表示」に切り替えます。UDP はローカルの割り当てを表示します。</p>
    <p>「アダプター」で対象の行を選ぶと、IPv4、IPv6、DNS、リンク速度、通信量などを確認できます。「この通信を表示」で通信一覧に絞り込みを引き継げます。</p>
    <h3>コピー・出力・比較</h3>
    <p>行をチェックして「選択行コピー」を押します。「CSV 出力」では全通信、絞り込み結果、選択した通信、アダプターを選べます。共有前に「マスキング」がオンか確認してください。</p>
    <p>「履歴に保存」で取得結果をこの PC に記録します。「保存履歴」で2時点を選んで「比較する」を押します。履歴はマスキング前の情報を最大30件保存します。不要な履歴は削除してください。</p>
    <h3>外部通信とサポート</h3>
    <p>公開 IPv4 の照会は「設定」で切り替えます。「アップデートの確認」は GitHub の配布情報を参照します。不具合やご要望はヘルプから分類を選び、内容を入力して送信してください。アカウントは不要です。</p>
  </div>`;

function metadata(info) {
  return `<dl class="support-meta">
    <dt>ソフトウェア名</dt><dd>${esc(info.softwareName)}</dd>
    <dt>バージョン</dt><dd>${esc(info.version)}</dd>
    <dt>利用環境</dt><dd>${esc(info.environment)}</dd>
  </dl>`;
}

function status(text = "", error = false) {
  const box = $("supportStatus");
  box.classList.toggle("warning", error);
  box.textContent = text;
  box.hidden = !text;
}

function report(invoke, kind, info) {
  const box = $("support");
  const close = $("supportClose");
  const placeholder =
    kind === "bug"
      ? "どの操作で何が起きたか、再現手順をお書きください。"
      : "お困りの点や、ご希望の使い方をお書きください。";
  $("supportBody").innerHTML = `
    <form id="reportForm" autocomplete="off">
      <label for="reportCategory">分類 <span>必須</span></label>
      <select id="reportCategory" required></select>
      <label for="reportMessage">詳細内容 <span>必須</span><small id="reportCount"></small></label>
      <textarea id="reportMessage" rows="5" required maxlength="${info.messageLimit}" placeholder="${placeholder}" aria-describedby="reportNote reportCount"></textarea>
      <p id="reportNote">個人情報やパスワードは入力しないでください。入力内容と次の情報を開発者に送信します。通信一覧や履歴は添付されません。</p>
      ${metadata(info)}
    </form>`;
  $("supportActions").innerHTML = `
    <button id="reportCancel">キャンセル</button>
    <button id="reportSend" class="primary" type="submit" form="reportForm" disabled>送信</button>`;
  const form = $("reportForm");
  const category = $("reportCategory");
  const message = $("reportMessage");
  const cancel = $("reportCancel");
  const send = $("reportSend");
  options(category, [["", "未選択"], ...info[kind].map((s) => [s, s])], "");
  category.options[0].disabled = true;
  let sending = false;
  function validate() {
    const length = message.value.length;
    $("reportCount").textContent =
      length.toLocaleString("ja-JP") + " / " + info.messageLimit.toLocaleString("ja-JP");
    send.disabled = sending || !category.value || !message.value.trim() || length > info.messageLimit;
  }
  function busy(active) {
    sending = active;
    form.setAttribute("aria-busy", String(active));
    close.disabled = cancel.disabled = category.disabled = message.disabled = active;
    send.textContent = active ? "送信中…" : "送信";
    validate();
  }
  category.onchange = message.oninput = validate;
  cancel.onclick = () => box.close();
  form.onsubmit = async (event) => {
    event.preventDefault();
    validate();
    if (send.disabled) return;
    busy(true);
    status("送信しています…");
    try {
      await invoke("send_feedback", { kind, category: category.value, message: message.value.trim() });
    } catch (error) {
      busy(false);
      status(String(error), true);
      return;
    }
    close.disabled = false;
    $("supportBody").innerHTML = "<p>送信が完了しました。ご協力ありがとうございます。</p>";
    $("supportActions").replaceChildren();
    status();
    close.focus();
  };
  validate();
  category.focus();
}

async function update(invoke) {
  const body = $("supportBody");
  const progress = document.createElement("p");
  progress.textContent = "GitHub で最新の配布バージョンを確認しています…";
  body.append(progress);
  let result;
  try {
    result = await invoke("check_update");
  } catch (error) {
    if (!progress.isConnected) return;
    progress.remove();
    status(String(error), true);
  }
  if (result) {
    if (!progress.isConnected) return;
    progress.textContent = result.available
      ? "新しいバージョンを利用できます。"
      : "新しいアップデートはありません。";
    body.insertAdjacentHTML(
      "beforeend",
      `<dl class="support-meta">
      <dt>使用中</dt><dd>v${esc(result.current)}</dd>
      <dt>最新の公開版</dt><dd>v${esc(result.latest)}</dd>
    </dl>`,
    );
  }
  const open = document.createElement("button");
  open.id = "openReleases";
  open.className = "primary";
  open.textContent = "GitHub の配布ページを開く";
  $("supportActions").append(open);
  open.onclick = async () => {
    open.disabled = true;
    try {
      await invoke("open_releases");
    } catch (error) {
      if (open.isConnected) status(String(error), true);
    } finally {
      open.disabled = false;
    }
  };
}

export function initHelp(invoke) {
  const root = $("help");
  const button = $("helpButton");
  const menu = $("helpMenu");
  const box = $("support");
  const body = $("supportBody");
  const items = [...menu.querySelectorAll("button")];
  function toggle(visible) {
    menu.hidden = !visible;
    button.setAttribute("aria-expanded", String(visible));
  }
  async function show(page) {
    if (box.open || $("modal").open) return;
    toggle(false);
    button.focus({ preventScroll: true });
    $("supportTitle").textContent = items.find((item) => item.dataset.help === page).firstChild.textContent;
    $("supportActions").replaceChildren();
    status();
    body.replaceChildren();
    box.showModal();
    body.scrollTop = 0;
    if (page === "manual") {
      body.innerHTML = manual;
      return;
    }
    if (page === "update") return update(invoke);
    const loading = document.createTextNode("読み込み中…");
    body.append(loading);
    try {
      const info = await invoke("get_support_info");
      if (!box.open || !loading.isConnected) return;
      if (page === "about") {
        body.innerHTML = `${metadata(info)}<h3>ライセンス情報</h3><pre>${esc(info.license)}</pre>`;
      } else report(invoke, page, info);
    } catch (error) {
      if (loading.isConnected) {
        loading.remove();
        status("ソフトウェア情報を取得できませんでした。もう一度お試しください。", true);
      }
    }
  }

  $("supportClose").onclick = () => box.close();
  box.oncancel = (event) => {
    if ($("supportClose").disabled) event.preventDefault();
  };
  button.onclick = () => toggle(menu.hidden);
  for (const item of items) item.onclick = () => show(item.dataset.help);
  document.addEventListener("pointerdown", (event) => {
    if (!root.contains(event.target)) toggle(false);
  });
  root.addEventListener("focusout", (event) => {
    if (!root.contains(event.relatedTarget)) toggle(false);
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      toggle(false);
      button.focus();
      return;
    }
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    toggle(true);
    const i = items.indexOf(document.activeElement);
    const down = event.key === "ArrowDown";
    items[
      i === -1 ? (down ? 0 : items.length - 1) : (i + (down ? 1 : -1) + items.length) % items.length
    ].focus();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "F1") {
      event.preventDefault();
      show("manual");
    }
  });
  return show;
}
