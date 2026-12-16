import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./fixture.js";
import { snapshot, compare, mergeSample, subnet, speed } from "../frontend/services/network/snapshot.js";
import { filterRows, exportConnections, exportAdapters } from "../frontend/services/network/ports.js";
import { escapeHtml } from "../frontend/renderer/components/markup.js";

const raw = fixture();
const baseline = mergeSample(null, raw);
const first = snapshot(baseline);
const sort = { key: "localPort", desc: false };

test("all rows are searchable, including a listener after 500 TCP connections and a UDP binding", () => {
  assert.equal(first.rows.length, 502);
  const query = (f) => filterRows(first.rows, { query: "", ...f }, sort);
  assert.equal(query({ state: "Listen", pid: "322", port: "9060", adapter: "*" }).length, 1);
  assert.equal(query({ query: "dns", adapter: "2", protocol: "UDP" })[0].localPort, 5000);
  assert.equal(query({ query: "browser 192.0.2.1", port: "443", adapter: "1", protocol: "TCP" }).length, 50);
  assert.equal(query({ adapter: "1" }).length, 500);
  assert.equal(query({ port: "44" }).length, 0);
  assert.equal(first.rows.at(-1).remoteAddress, null);
  const ordered = filterRows([{ localPort: 100 }, { localPort: 9 }], { query: "" }, sort);
  assert.equal(ordered[0].localPort, 9);
  assert.equal(filterRows(ordered, { query: "" }, { ...sort, desc: true })[0].localPort, 100);
});

test("prefix, IPv6 types, combined default metrics, and no gateway", () => {
  assert.equal(subnet(0), "0.0.0.0");
  assert.equal(subnet(25), "255.255.255.128");
  assert.equal(subnet(32), "255.255.255.255");
  const a = first.adapters[0];
  assert.equal(a.mask, "255.255.255.0");
  assert.match(a.ipv6, /リンクローカル/);
  assert.match(a.ipv6, /一時/);
  assert.ok(a.default4 && a.default6);
  assert.equal(a.metric4, 23);
  assert.equal(a.gateway6, "fe80::2%1");
  const hidden = snapshot({ ...baseline, routes: [] });
  assert.equal(
    hidden.adapters.some((a) => a.default4),
    false,
  );
  const next = fixture(2);
  next.configs[0].dns = ["192.0.2.120"];
  assert.deepEqual(compare(first, snapshot(mergeSample(baseline, next), first)).settings[0].slice(0, 2), [
    "イーサネット",
    "DNS",
  ]);
});

test("a missing network source cannot manufacture mass disconnects or zero rates", () => {
  const bad = fixture(2);
  bad.tcp4 = [];
  bad.interfaces = [];
  bad.errors = { tcp4: "offline", interfaces: "no data" };
  const merged = mergeSample(baseline, bad);
  const next = snapshot(merged, first);
  assert.equal(next.rows.length, first.rows.length);
  assert.equal(next.rows[0].capturedAt, first.capturedAt);
  assert.equal(next.rows.at(-1).capturedAt, bad.capturedAt);
  assert.equal(compare(first, next).removed.length, 0);
  assert.equal(next.adapters[0].rxRate, null);
  assert.equal(speed(2500, 500, 2000), 8000);
  assert.equal(speed(10, 200, 1000), null);
  assert.equal(speed(1000, 900, 0), null);
  const after = snapshot(mergeSample(merged, fixture(3)), next);
  assert.ok(Math.abs(after.adapters[0].rxRate - (after.adapters[0].rx - first.adapters[0].rx) * 0.8) < 1e-6);
});

test("diff distinguishes changes, duplicate bindings, disappearance and new rows", () => {
  const next = fixture(2);
  next.tcp4.splice(12, 1);
  next.udp4.push({ ...next.udp4[0] });
  const result = snapshot(mergeSample(baseline, next), first);
  const delta = compare(first, result);
  assert.equal(delta.changed[0].before, "Established");
  assert.equal(delta.changed[0].state, "CloseWait");
  assert.equal(delta.removed[0].localPort, 2012);
  assert.equal(delta.added[0].protocol, "UDP");
  assert.equal(filterRows(result.rows, { query: "", change: "変化" }, sort, delta.marks).length, 1);
});
test("CSV and clipboard redact names, IPs, MAC, PID, and free text, retain capture time", () => {
  const sample = { ...first.rows[0], process: '=unsafe,"x"' };
  const csv = exportConnections([sample], { scope: "全件", masked: false });
  assert.ok(csv.includes(`"'=unsafe,""x"""`));
  for (const delimiter of [",", "\t"]) {
    const safe = exportConnections([sample], {
      scope: "選択行",
      masked: true,
      filters: "private",
      delimiter,
    });
    assert.doesNotMatch(safe, /private|unsafe|192\.0|198\.51|16120|イーサネット/);
    assert.ok(safe.includes(new Date(first.capturedAt).toISOString()));
    assert.ok(safe.includes("2000"));
  }
  const adapters = exportAdapters(first, true);
  assert.doesNotMatch(adapters, /192\.0|イーサネット|02-00|fe80|2001:db8/);
  assert.match(exportAdapters(first, false), /255.255.255.0/);
  assert.equal(escapeHtml("<x>"), "&lt;x&gt;");
});
