import { $ } from "./ui.js";

export function initNavigation(onNavigate) {
  const titles = { overview: "通信モニター", adapters: "アダプター", history: "保存履歴" };
  const go = () => {
    const hash = window.location.hash.slice(1);
    const page = Object.hasOwn(titles, hash) ? hash : "overview";
    for (const id of Object.keys(titles)) $(id).hidden = id !== page;
    for (const a of document.querySelectorAll("nav a")) {
      if (a.hash === "#" + page) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    $("title").textContent = titles[page];
    window.scrollTo(0, 0);
    onNavigate(page);
  };
  window.addEventListener("hashchange", go);
  go();
}
