//! Read-only local snapshots. Keep each source independent so a transient OS error
//! cannot turn a whole address family into "disconnected" rows.
use serde::Serialize;
use std::collections::BTreeMap;
use std::ffi::c_void;
use std::mem::{offset_of, size_of};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::ptr::{addr_of, null, null_mut};
use std::time::{SystemTime, UNIX_EPOCH};
use windows_sys::Win32::Foundation::{
    CloseHandle, ERROR_BUFFER_OVERFLOW, ERROR_INSUFFICIENT_BUFFER, ERROR_NO_DATA,
    ERROR_NO_MORE_FILES, INVALID_HANDLE_VALUE,
};
use windows_sys::Win32::NetworkManagement::IpHelper::*;
use windows_sys::Win32::Networking::WinSock::*;
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub captured_at: u64,
    pub interfaces: Vec<Interface>,
    pub configs: Vec<Config>,
    pub routes: Vec<Route>,
    pub processes: BTreeMap<u32, String>,
    pub tcp4: Vec<Endpoint>,
    pub tcp6: Vec<Endpoint>,
    pub udp4: Vec<Endpoint>,
    pub udp6: Vec<Endpoint>,
    pub errors: BTreeMap<&'static str, String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    local_address: String,
    local_port: u16,
    remote_address: Option<String>,
    remote_port: Option<u16>,
    state: String,
    pid: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Interface {
    id: String,
    index: u32,
    name: String,
    description: String,
    status: String,
    mac: String,
    mtu: u32,
    link_rx: Option<u64>,
    link_tx: Option<u64>,
    rx: u64,
    tx: u64,
    rx_errors: u64,
    tx_errors: u64,
    rx_drops: u64,
    tx_drops: u64,
}

#[derive(Serialize)]
pub struct Config {
    id: String,
    dhcp: bool,
    metric4: u32,
    metric6: u32,
    addresses: Vec<Address>,
    dns: Vec<String>,
    gateways: Vec<String>,
}
#[derive(Serialize)]
pub struct Address {
    ip: String,
    prefix: Option<u8>,
    temporary: bool,
}
#[derive(Serialize)]
pub struct Route {
    id: String,
    family: u8,
    gateway: String,
    metric: u32,
}

fn os_error(code: u32) -> String {
    std::io::Error::from_raw_os_error(code as i32).to_string()
}

fn wide(buf: &[u16]) -> String {
    String::from_utf16_lossy(&buf[..buf.iter().position(|&x| x == 0).unwrap_or(buf.len())])
}

fn processes() -> Result<BTreeMap<u32, String>, String> {
    let mut map = BTreeMap::new();
    // SAFETY: the snapshot is owned until CloseHandle. dwSize is initialized
    // and we copy each process name before advancing the cursor.
    unsafe {
        let handle = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if handle == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut ok = Process32FirstW(handle, &mut entry);
        while ok != 0 {
            if entry.th32ProcessID != 0 {
                map.insert(entry.th32ProcessID, wide(&entry.szExeFile));
            }
            ok = Process32NextW(handle, &mut entry);
        }
        let error = std::io::Error::last_os_error();
        CloseHandle(handle);
        if error.raw_os_error() != Some(ERROR_NO_MORE_FILES as i32) {
            return Err(error.to_string());
        }
    }
    Ok(map)
}

// The table can grow between calls. Retry with headroom, never truncate.
fn buffer(mut fill: impl FnMut(*mut c_void, &mut u32) -> u32) -> Result<Vec<u64>, String> {
    let mut size = 16 * 1024u32;
    for _ in 0..6 {
        let mut data = Vec::<u64>::new();
        let words = (size as usize).div_ceil(8);
        data.try_reserve_exact(words)
            .map_err(|_| "取得用メモリが不足しています。")?;
        data.resize(words, 0);
        let mut bytes = size;
        match fill(data.as_mut_ptr().cast(), &mut bytes) {
            0 => return Ok(data),
            ERROR_NO_DATA => return Ok(Vec::new()),
            ERROR_BUFFER_OVERFLOW | ERROR_INSUFFICIENT_BUFFER => size = bytes.saturating_add(4096),
            code => return Err(os_error(code)),
        }
    }
    Err("取得中にサイズが変わりました。再取得してください。".into())
}

fn v4(value: u32) -> String {
    Ipv4Addr::from(value.to_ne_bytes()).to_string()
}
fn v6(value: [u8; 16], scope: u32) -> String {
    let ip = Ipv6Addr::from(value);
    if scope != 0 && ip.is_unicast_link_local() {
        format!("{ip}%{scope}")
    } else {
        ip.to_string()
    }
}
fn port(value: u32) -> u16 {
    u16::from_be(value as u16)
}
fn state_name(number: u32) -> String {
    const STATES: [&str; 13] = [
        "Unknown",
        "Closed",
        "Listen",
        "SynSent",
        "SynReceived",
        "Established",
        "FinWait1",
        "FinWait2",
        "CloseWait",
        "Closing",
        "LastAck",
        "TimeWait",
        "DeleteTCB",
    ];
    STATES
        .get(number as usize)
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("State {number}"))
}

fn tcp(
    local_address: String,
    local: u32,
    remote_address: String,
    remote: u32,
    state: u32,
    pid: u32,
) -> Endpoint {
    Endpoint {
        local_address,
        local_port: port(local),
        remote_address: (state != 2).then_some(remote_address),
        remote_port: (state != 2).then_some(port(remote)),
        state: state_name(state),
        pid,
    }
}
fn udp(local_address: String, local: u32, pid: u32) -> Endpoint {
    Endpoint {
        local_address,
        local_port: port(local),
        remote_address: None,
        remote_port: None,
        state: "Bound".into(),
        pid,
    }
}

fn endpoints(tcp_table: bool, family: u16) -> Result<Vec<Endpoint>, String> {
    // SAFETY: each call receives a writable, 8-byte aligned allocation of at
    // least *len bytes. Each match arm uses the corresponding OWNER_PID ABI.
    let data = buffer(|out, len| unsafe {
        if tcp_table {
            GetExtendedTcpTable(out, len, 0, family.into(), TCP_TABLE_OWNER_PID_ALL, 0)
        } else {
            GetExtendedUdpTable(out, len, 0, family.into(), UDP_TABLE_OWNER_PID, 0)
        }
    })?;
    decode(&data, tcp_table, family)
}
fn decode(data: &[u64], tcp_table: bool, family: u16) -> Result<Vec<Endpoint>, String> {
    if data.is_empty() {
        return Ok(Vec::new());
    }
    let count = data[0] as u32 as usize;
    macro_rules! rows {
        ($table:ty,$row:ty) => {{
            let offset = offset_of!($table, table);
            if count > (std::mem::size_of_val(data) - offset) / size_of::<$row>() {
                return Err("通信テーブルのサイズが不正です。".into());
            }
            // SAFETY: offset, alignment, and the full row range are checked by
            // the ABI layout and allocation above. Rows contain only integers.
            unsafe {
                std::slice::from_raw_parts(data.as_ptr().byte_add(offset).cast::<$row>(), count)
            }
            .iter()
        }};
    }
    Ok(match (tcp_table, family) {
        (true, AF_INET) => rows!(MIB_TCPTABLE_OWNER_PID, MIB_TCPROW_OWNER_PID)
            .map(|r| {
                tcp(
                    v4(r.dwLocalAddr),
                    r.dwLocalPort,
                    v4(r.dwRemoteAddr),
                    r.dwRemotePort,
                    r.dwState,
                    r.dwOwningPid,
                )
            })
            .collect(),
        (true, AF_INET6) => rows!(MIB_TCP6TABLE_OWNER_PID, MIB_TCP6ROW_OWNER_PID)
            .map(|r| {
                tcp(
                    v6(r.ucLocalAddr, u32::from_be(r.dwLocalScopeId)),
                    r.dwLocalPort,
                    v6(r.ucRemoteAddr, u32::from_be(r.dwRemoteScopeId)),
                    r.dwRemotePort,
                    r.dwState,
                    r.dwOwningPid,
                )
            })
            .collect(),
        (false, AF_INET) => rows!(MIB_UDPTABLE_OWNER_PID, MIB_UDPROW_OWNER_PID)
            .map(|r| udp(v4(r.dwLocalAddr), r.dwLocalPort, r.dwOwningPid))
            .collect(),
        (false, AF_INET6) => rows!(MIB_UDP6TABLE_OWNER_PID, MIB_UDP6ROW_OWNER_PID)
            .map(|r| {
                udp(
                    v6(r.ucLocalAddr, u32::from_be(r.dwLocalScopeId)),
                    r.dwLocalPort,
                    r.dwOwningPid,
                )
            })
            .collect(),
        _ => return Err("アドレスの形式に対応していません。".into()),
    })
}

// Only used with SOCKET_ADDRESS records from GetAdaptersAddresses.
unsafe fn socket_ip(socket: &SOCKET_ADDRESS) -> Option<String> {
    let p = socket.lpSockaddr;
    if p.is_null() {
        return None;
    }
    match (*p).sa_family {
        AF_INET if socket.iSockaddrLength >= size_of::<SOCKADDR_IN>() as i32 => {
            Some(v4((*p.cast::<SOCKADDR_IN>()).sin_addr.S_un.S_addr))
        }
        AF_INET6 if socket.iSockaddrLength >= size_of::<SOCKADDR_IN6>() as i32 => {
            let addr = &*p.cast::<SOCKADDR_IN6>();
            Some(v6(addr.sin6_addr.u.Byte, addr.Anonymous.sin6_scope_id))
        }
        _ => None,
    }
}

fn configs() -> Result<Vec<Config>, String> {
    let flags = GAA_FLAG_INCLUDE_ALL_INTERFACES
        | GAA_FLAG_INCLUDE_GATEWAYS
        | GAA_FLAG_SKIP_ANYCAST
        | GAA_FLAG_SKIP_MULTICAST;
    // SAFETY: Windows fills the aligned allocation including its linked lists.
    // Do not resize or drop data before copying out all the fields.
    let data = buffer(|out, len| unsafe {
        GetAdaptersAddresses(AF_UNSPEC.into(), flags, null(), out.cast(), len)
    })?;
    let mut configs = Vec::new();
    if data.is_empty() {
        return Ok(configs);
    }
    let mut p = data.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();
    unsafe {
        while let Some(a) = p.as_ref() {
            p = a.Next;
            let mut cfg = Config {
                id: a.Luid.Value.to_string(),
                dhcp: a.Anonymous2.Flags & IP_ADAPTER_DHCP_ENABLED != 0,
                metric4: a.Ipv4Metric,
                metric6: a.Ipv6Metric,
                addresses: vec![],
                dns: vec![],
                gateways: vec![],
            };
            let mut unicast = a.FirstUnicastAddress;
            while let Some(entry) = unicast.as_ref() {
                unicast = entry.Next;
                if let Some(ip) = socket_ip(&entry.Address) {
                    let limit = if ip.contains(':') { 128 } else { 32 };
                    let prefix = entry.OnLinkPrefixLength;
                    cfg.addresses.push(Address {
                        ip,
                        prefix: (prefix <= limit).then_some(prefix),
                        temporary: entry.Anonymous.Anonymous.Flags & IP_ADAPTER_ADDRESS_TRANSIENT
                            != 0,
                    });
                }
            }
            let mut dns = a.FirstDnsServerAddress;
            while let Some(entry) = dns.as_ref() {
                dns = entry.Next;
                if let Some(ip) = socket_ip(&entry.Address) {
                    cfg.dns.push(ip)
                }
            }
            let mut gateway = a.FirstGatewayAddress;
            while let Some(entry) = gateway.as_ref() {
                gateway = entry.Next;
                if let Some(ip) = socket_ip(&entry.Address) {
                    cfg.gateways.push(ip)
                }
            }
            configs.push(cfg);
        }
    }
    Ok(configs)
}

struct OwnedTable(*const c_void);
impl Drop for OwnedTable {
    fn drop(&mut self) {
        // SAFETY: owned non-null MIB allocation, released exactly once.
        unsafe { FreeMibTable(self.0) }
    }
}
fn interfaces() -> Result<Vec<Interface>, String> {
    let mut table = null_mut();
    // SAFETY: a successful GetIfTable2 returns NumEntries contiguous rows.
    // Use addr_of! instead of indexing the one-element C flexible array.
    unsafe {
        let status = GetIfTable2(&mut table);
        if status != 0 {
            return Err(os_error(status));
        }
        let _owned = OwnedTable(table.cast());
        let rows = std::slice::from_raw_parts(
            addr_of!((*table).Table).cast::<MIB_IF_ROW2>(),
            (*table).NumEntries as usize,
        );
        let mut result = Vec::new();
        for row in rows {
            let n = (row.PhysicalAddressLength as usize).min(row.PhysicalAddress.len());
            let speed = |value| (value != u64::MAX && value != 0).then_some(value);
            result.push(Interface {
                id: row.InterfaceLuid.Value.to_string(),
                index: row.InterfaceIndex,
                name: wide(&row.Alias),
                description: wide(&row.Description),
                status: match row.OperStatus {
                    1 => "Up",
                    2 => "Down",
                    3 => "Testing",
                    5 => "Dormant",
                    6 => "NotPresent",
                    7 => "LowerLayerDown",
                    _ => "Unknown",
                }
                .into(),
                mac: row.PhysicalAddress[..n]
                    .iter()
                    .map(|b| format!("{b:02X}"))
                    .collect::<Vec<_>>()
                    .join("-"),
                mtu: row.Mtu,
                link_rx: speed(row.ReceiveLinkSpeed),
                link_tx: speed(row.TransmitLinkSpeed),
                rx: row.InOctets,
                tx: row.OutOctets,
                rx_errors: row.InErrors,
                tx_errors: row.OutErrors,
                rx_drops: row.InDiscards,
                tx_drops: row.OutDiscards,
            })
        }
        result.sort_by_key(|a| a.index);
        Ok(result)
    }
}
fn routes() -> Result<Vec<Route>, String> {
    let mut table = null_mut();
    // SAFETY: GetIpForwardTable2 allocates NumEntries rows. The address
    // family determines which NextHop union member to read.
    unsafe {
        let status = GetIpForwardTable2(AF_UNSPEC, &mut table);
        if status != 0 {
            return Err(os_error(status));
        }
        let _owned = OwnedTable(table.cast());
        let rows = std::slice::from_raw_parts(
            addr_of!((*table).Table).cast::<MIB_IPFORWARD_ROW2>(),
            (*table).NumEntries as usize,
        );
        Ok(rows
            .iter()
            .filter(|r| r.DestinationPrefix.PrefixLength == 0 && r.ValidLifetime != 0)
            .filter_map(|r| {
                let (family, gateway) = match r.NextHop.si_family {
                    AF_INET => (4, v4(r.NextHop.Ipv4.sin_addr.S_un.S_addr)),
                    AF_INET6 => (
                        6,
                        v6(
                            r.NextHop.Ipv6.sin6_addr.u.Byte,
                            r.NextHop.Ipv6.Anonymous.sin6_scope_id,
                        ),
                    ),
                    _ => return None,
                };
                Some(Route {
                    id: r.InterfaceLuid.Value.to_string(),
                    family,
                    gateway,
                    metric: r.Metric,
                })
            })
            .collect())
    }
}

pub fn collect() -> Snapshot {
    let mut sample = Snapshot::default();
    macro_rules! read {
        ($part:ident, $result:expr) => {
            match $result {
                Ok(value) => sample.$part = value,
                Err(message) => {
                    sample.errors.insert(stringify!($part), message);
                }
            }
        };
    }
    read!(interfaces, interfaces());
    read!(configs, configs());
    read!(routes, routes());
    read!(tcp4, endpoints(true, AF_INET));
    read!(tcp6, endpoints(true, AF_INET6));
    read!(udp4, endpoints(false, AF_INET));
    read!(udp6, endpoints(false, AF_INET6));
    read!(processes, processes());
    // Only expose process names relevant to this local snapshot.
    let owners: std::collections::HashSet<_> = sample
        .tcp4
        .iter()
        .chain(&sample.tcp6)
        .chain(&sample.udp4)
        .chain(&sample.udp6)
        .map(|r| r.pid)
        .collect();
    sample.processes.retain(|pid, _| owners.contains(pid));
    sample.captured_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    sample
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn all_tcp_rows_survive_including_last_listener() {
        for n in [0, 1, 99, 100, 101, 500] {
            let mut data = vec![0u64; (4 + n * 24usize).div_ceil(8)];
            data[0] = n as u64;
            // MIB_TCPROW_OWNER_PID has six DWORDs starting after the count.
            for i in 0..n {
                let row = 1 + i * 6;
                data[row / 2] |= if i + 1 == n { 2 << 32 } else { 5 << 32 };
            }
            let rows = decode(&data, true, AF_INET).unwrap();
            assert_eq!(rows.len(), n);
            if n > 0 {
                assert_eq!(rows.last().unwrap().state, "Listen");
            }
        }
        assert!(decode(&[500], true, AF_INET).is_err());
    }
    #[test]
    fn address_and_port_order_and_states() {
        assert_eq!(v4(u32::from_ne_bytes([192, 0, 2, 1])), "192.0.2.1");
        assert_eq!(
            v6("fe80::1".parse::<Ipv6Addr>().unwrap().octets(), 4),
            "fe80::1%4"
        );
        assert_eq!(port(443u16.to_be() as u32), 443);
        assert_eq!(state_name(11), "TimeWait");
        assert_eq!(state_name(8), "CloseWait");
        assert_eq!(udp("::".into(), 0, 1).remote_port, None);
    }
    #[test]
    fn resizes_on_growth_and_propagates_failure() {
        let mut attempts = 0;
        let data = buffer(|_, len| {
            attempts += 1;
            if attempts == 1 {
                *len = 66000;
                ERROR_INSUFFICIENT_BUFFER
            } else {
                assert!(*len >= 66000);
                0
            }
        })
        .unwrap();
        assert_eq!(attempts, 2);
        assert!(data.len() * 8 >= 66000);
        assert!(buffer(|_, _| 5).is_err());
    }
    #[test]
    fn real_loopback_tcp_and_udp_are_visible() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let socket = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        let data = collect();
        assert!(data.errors.is_empty(), "{:?}", data.errors);
        assert!(data
            .tcp4
            .iter()
            .any(|item| item.local_address == "127.0.0.1"
                && item.local_port == listener.local_addr().unwrap().port()
                && item.state == "Listen"
                && item.pid == std::process::id()));
        assert!(data.udp4.iter().any(|item| item.local_port
            == socket.local_addr().unwrap().port()
            && item.pid == std::process::id()));
        assert!(data.processes.contains_key(&std::process::id()));
        assert!(data.configs.iter().any(|a| a
            .addresses
            .iter()
            .any(|ip| ip.ip == "127.0.0.1" && ip.prefix == Some(8))));
        assert!(data
            .interfaces
            .iter()
            .any(|a| data.configs.iter().any(|cfg| cfg.id == a.id)));
        assert!(serde_json::to_string(&data).is_ok());
    }
}
