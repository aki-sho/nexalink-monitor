import { escapeHtml } from "./components/markup.js";

export const $ = (id) => document.getElementById(id);
export function icon(id) {
  return `<svg class="icon" aria-hidden="true"><use href="./assets/ui-icons.svg#${id}"/></svg>`;
}
export function time(ms, date = false) {
  if (!ms) return "—";
  const d = new Date(ms);
  const num = (n) => String(n).padStart(2, "0");
  const prefix = date ? `${d.getFullYear()}/${num(d.getMonth() + 1)}/${num(d.getDate())} ` : "";
  return prefix + [d.getHours(), d.getMinutes(), d.getSeconds()].map(num).join(":");
}
export function measure(value, bytes = false) {
  if (value == null || !Number.isFinite(value)) return "—";
  const units = bytes ? ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] : ["bps", "Kbps", "Mbps", "Gbps", "Tbps"];
  const factor = bytes ? 1024 : 1000;
  let i = 0;
  while (value >= factor && i < units.length - 1) {
    value /= factor;
    i++;
  }
  return `${value.toLocaleString("ja-JP", { maximumFractionDigits: i ? 2 : 0 })} ${units[i]}`;
}
export function options(el, entries, value) {
  const html = entries
    .map(([v, text]) => `<option value="${escapeHtml(v)}">${escapeHtml(text)}</option>`)
    .join("");
  if (el.dataset.last !== html) {
    el.innerHTML = html;
    el.dataset.last = html;
  }
  el.value = value;
}
export function preserve(root, html) {
  const { scrollTop, scrollLeft } = root;
  const focus = root.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
  if (root._markup === html) return;
  root._markup = html;
  root.innerHTML = html;
  root.scrollTop = scrollTop;
  root.scrollLeft = scrollLeft;
  if (focus)
    [...root.querySelectorAll("[data-focus]")]
      .find((el) => el.dataset.focus === focus)
      ?.focus({ preventScroll: true });
}
export function toast(message) {
  const box = $("toast");
  clearTimeout(box.timeout);
  box.textContent = message;
  box.hidden = false;
  box.timeout = setTimeout(() => {
    box.hidden = true;
  }, 4100);
}
export function dialog(title, html, action, run) {
  const box = $("modal");
  $("modalTitle").textContent = title;
  $("modalBody").innerHTML = html;
  $("modalActions").innerHTML = action
    ? `<button id="cancel">キャンセル</button><button id="confirm" class="primary">${escapeHtml(action)}</button>`
    : "";
  $("close").onclick = () => box.close();
  if (action) {
    $("cancel").onclick = () => box.close();
    $("confirm").onclick = async () => {
      const button = $("confirm");
      button.disabled = true;
      try {
        if ((await run()) !== false) box.close();
      } catch (error) {
        const alert = document.createElement("p");
        alert.className = "warning";
        alert.setAttribute("role", "alert");
        alert.textContent = String(error);
        $("modalBody").prepend(alert);
        $("modalBody").scrollTop = 0;
      } finally {
        button.disabled = false;
      }
    };
  }
  if (!box.open) box.showModal();
  $("modalBody").scrollTop = 0;
}
