export function fixture(n = 1, count = 500) {
  const row = (id, name, status = "Up") => ({
    id,
    index: Number(id),
    name,
    status,
    description: "テスト用デバイス",
    rx: 41008799 + n * 103300 + Math.round(Math.sin(n / 2) * 40200),
    tx: 108099 + n * 30430 + Math.round(Math.cos(n / 3) * 8600),
    linkRx: 1e9,
    linkTx: 1e9,
    mtu: 1500,
    rxErrors: 0,
    txErrors: 3,
    rxDrops: 0,
    txDrops: 1,
    mac: "02-00-00-00-00-01",
  });
  const socket = (port, i = 0) => ({
    localAddress: "192.0.2.1",
    localPort: port,
    remoteAddress: `198.51.100.${(i % 250) + 1}`,
    remotePort: i % 2 ? 443 : 80,
    pid: 16120 + (i % 5),
    state: i === 0 && n % 2 === 0 ? "CloseWait" : "Established",
  });
  const tcp4 = Array.from({ length: count }, (_, i) => socket(i + 2000, i));
  tcp4.push({
    localAddress: "0.0.0.0",
    localPort: 9060,
    remoteAddress: null,
    remotePort: null,
    pid: 322,
    state: "Listen",
  });
  return {
    capturedAt: 1700000000000 + n * 5000,
    interfaces: [row("1", "イーサネット"), row("2", "Wi-Fi"), row("3", "VPN", "Down")],
    configs: [
      {
        id: "1",
        metric4: 12,
        metric6: 20,
        addresses: [
          { ip: "192.0.2.1", prefix: 24 },
          { ip: "fe80::1%1", prefix: 64 },
          { ip: "2001:db8::1", prefix: 64, temporary: true },
        ],
        dns: ["192.0.2.53", "192.0.2.54"],
        gateways: ["192.0.2.254"],
        dhcp: true,
      },
      {
        id: "2",
        metric4: 50,
        metric6: 1,
        addresses: [{ ip: "192.0.2.20", prefix: 25 }],
        gateways: [],
        dns: [],
        dhcp: false,
      },
    ],
    routes: [
      { id: "1", family: 4, gateway: "192.0.2.254", metric: 11 },
      { id: "2", family: 4, gateway: "192.0.2.127", metric: 1 },
      { id: "1", family: 6, gateway: "fe80::2%1", metric: 10 },
    ],
    tcp4,
    tcp6: [],
    udp6: [],
    udp4: [
      {
        localAddress: "192.0.2.20",
        localPort: 5000,
        remoteAddress: null,
        remotePort: null,
        pid: 333,
        state: "Bound",
      },
    ],
    processes: {
      16120: "Browser.exe",
      16121: "Teams.exe",
      16122: "Music.exe",
      16123: "CloudSync.exe",
      16124: "Windows.exe",
      322: "Service.exe",
      333: "DNS.exe",
    },
    errors: {},
  };
}
