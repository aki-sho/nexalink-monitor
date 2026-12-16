export const groups = {
  interfaces: "アダプター統計",
  configs: "IP / DNS",
  routes: "既定経路",
  processes: "プロセス名",
  tcp4: "TCP・IPv4",
  tcp6: "TCP・IPv6",
  udp4: "UDP・IPv4",
  udp6: "UDP・IPv6",
};
export const protocols = ["tcp4", "tcp6", "udp4", "udp6"];
export const states = {
  Established: "確立済み",
  Listen: "待受",
  Bound: "割り当て済み",
  Closed: "終了",
  SynSent: "接続要求中",
  SynReceived: "接続要求受信",
  FinWait1: "終了要求中",
  FinWait2: "終了応答待ち",
  CloseWait: "アプリの終了待ち",
  Closing: "切断処理中",
  LastAck: "最終応答待ち",
  TimeWait: "終了後の待機",
  DeleteTCB: "削除処理中",
  Unknown: "不明",
};
export const linkStates = {
  Up: "接続中",
  Down: "未接続",
  LowerLayerDown: "下位回線切断",
  Dormant: "休止中",
  NotPresent: "未装着",
  Testing: "テスト中",
  Unknown: "不明",
};

export function subnet(prefix) {
  if (prefix == null || prefix < 0 || prefix > 32) return "";
  return [0, 8, 16, 24].map((start) => 256 - 2 ** (8 - Math.max(0, Math.min(8, prefix - start)))).join(".");
}
export function addressText(addr) {
  const type = addr.ip.startsWith("fe80:") ? "リンクローカル" : addr.temporary ? "一時" : "";
  return addr.ip + (addr.prefix == null ? "" : `/${addr.prefix}`) + (type ? `（${type}）` : "");
}
export function speed(value, before, elapsed) {
  if (elapsed <= 0 || before == null || value < before) return null;
  return ((value - before) * 8000) / elapsed;
}
export function mergeSample(last, sample) {
  const next = { ...sample, times: {} };
  for (const k of Object.keys(groups)) {
    if (sample.errors[k]) {
      next[k] = last?.[k] ?? (k === "processes" ? {} : []);
      next.times[k] = last?.times[k] ?? null;
    } else {
      next.times[k] = sample.capturedAt;
    }
  }
  return next;
}
export function adaptersFor(data, previous) {
  const configs = new Map(data.configs.map((a) => [a.id, a]));
  const prior = new Map(previous?.adapters.map((a) => [a.id, a]));
  const elapsed = data.times.interfaces - (previous?.times.interfaces ?? 0);
  const best = {};
  const result = data.interfaces.map((row) => {
    const cfg = configs.get(row.id);
    const before = prior.get(row.id);
    const addresses = cfg?.addresses ?? [];
    const routes = data.routes.filter((r) => r.id === row.id);
    const gateways = [...new Set([...(cfg?.gateways ?? []), ...routes.map((r) => r.gateway)])];
    const a = {
      ...row,
      addresses,
      dns: cfg?.dns.join(", ") ?? "",
      dhcp: cfg ? (cfg.dhcp ? "有効" : "無効") : "",
      ipv4: addresses
        .filter((a) => !a.ip.includes(":"))
        .map(addressText)
        .join(", "),
      ipv6: addresses
        .filter((a) => a.ip.includes(":"))
        .map(addressText)
        .join(", "),
      mask: addresses
        .filter((a) => !a.ip.includes(":"))
        .map((a) => subnet(a.prefix))
        .join(", "),
      gateway4: gateways.filter((ip) => !ip.includes(":")).join(", "),
      gateway6: gateways.filter((ip) => ip.includes(":")).join(", "),
      rxRate: speed(row.rx, before?.rx, elapsed),
      txRate: speed(row.tx, before?.tx, elapsed),
    };
    for (const route of routes) {
      const family = route.family;
      const metric = cfg?.[`metric${family}`];
      if (row.status !== "Up" || metric == null) continue;
      const total = route.metric + metric;
      const key = `metric${family}`;
      a[key] = Math.min(a[key] ?? Infinity, total);
      if (
        !best[family] ||
        total < best[family][key] ||
        (total === best[family][key] && row.index < best[family].index)
      )
        best[family] = a;
    }
    return a;
  });
  if (best[4]) best[4].default4 = true;
  if (best[6]) best[6].default6 = true;
  const rank = (a) => (a.default4 ? 0 : a.default6 ? 1 : a.status === "Up" ? 2 : 3);
  return result.sort((a, b) => rank(a) - rank(b) || a.index - b.index);
}
export function snapshot(data, previous) {
  const adapters = adaptersFor(data, previous);
  const byIp = new Map();
  for (const a of adapters) {
    for (const { ip } of a.addresses) {
      const list = byIp.get(ip) ?? [];
      if (!list.includes(a)) list.push(a);
      byIp.set(ip, list);
    }
  }
  const seen = new Map();
  const old = new Map(previous?.rows.map((r) => [r.id, r]));
  const rows = protocols.flatMap((group) =>
    data[group].map((row) => {
      const { localAddress: ip, localPort, remoteAddress, remotePort, pid } = row;
      const key = JSON.stringify([group, ip, localPort, remoteAddress, remotePort, pid]);
      const n = seen.get(key) ?? 0;
      seen.set(key, n + 1);
      const id = `${key}/${n}`;
      const matches = byIp.get(ip) ?? [];
      const wildcard = ip === "0.0.0.0" || ip === "::";
      const process =
        data.errors[group] || data.errors.processes ? old.get(id)?.process : data.processes[pid];
      return {
        ...row,
        group,
        id,
        process: process || "—",
        protocol: group.slice(0, 3).toUpperCase(),
        capturedAt: data.times[group],
        adapterIds: matches.map((a) => a.id),
        adapter: wildcard ? "全アドレス" : matches.map((a) => a.name).join(", ") || "未特定",
        wildcard,
      };
    }),
  );
  return { capturedAt: data.capturedAt, times: data.times, errors: data.errors, rows, adapters };
}
export const adapterFields = {
  name: "名前",
  status: "状態",
  ipv4: "IPv4",
  mask: "サブネットマスク",
  ipv6: "IPv6",
  gateway4: "ゲートウェイ IPv4",
  gateway6: "ゲートウェイ IPv6",
  dns: "DNS",
  dhcp: "DHCP",
  mac: "MAC",
  mtu: "MTU",
  default4: "IPv4 既定",
  default6: "IPv6 既定",
  metric4: "IPv4 合計メトリック",
  metric6: "IPv6 合計メトリック",
  linkRx: "受信リンク速度",
  linkTx: "送信リンク速度",
};
export function compare(a, b) {
  const added = [],
    removed = [],
    changed = [],
    settings = [],
    marks = new Map();
  const skipped = protocols.filter((k) => !a.times[k] || !b.times[k] || b.errors[k]);
  const old = new Map(a.rows.map((row) => [row.id, row]));
  for (const row of b.rows) {
    const before = old.get(row.id);
    old.delete(row.id);
    if (skipped.includes(row.group)) continue;
    if (!before) {
      added.push(row);
      marks.set(row.id, "追加");
    } else if (before.state !== row.state) {
      changed.push({ ...row, before: before.state });
      marks.set(row.id, "変化");
    }
  }
  for (const row of old.values()) if (!skipped.includes(row.group)) removed.push(row);
  const configsValid = ["interfaces", "configs", "routes"].every(
    (k) => a.times[k] && b.times[k] && !b.errors[k],
  );
  if (configsValid) {
    const prior = new Map(a.adapters.map((row) => [row.id, row]));
    for (const row of b.adapters) {
      const before = prior.get(row.id);
      prior.delete(row.id);
      if (!before) settings.push([row.name, "アダプター", "—", "追加"]);
      else
        for (const [key, label] of Object.entries(adapterFields)) {
          if (before[key] !== row[key]) settings.push([row.name, label, before[key], row[key]]);
        }
    }
    for (const row of prior.values()) settings.push([row.name, "アダプター", "存在", "消失"]);
  }
  return { added, removed, changed, settings, marks, skipped, configsValid };
}
