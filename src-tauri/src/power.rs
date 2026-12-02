//! Power management: Wake-on-LAN discovery and system power actions.
//!
//! Wake-on-LAN is detected from Windows itself (the active network adapter's
//! power-management settings, with a registry fallback) so the phone can be
//! told whether waking the computer is possible, together with the address it
//! needs to send the Magic Packet to.

use serde::Serialize;
use serde_json::Value;
use std::process::Command;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// What the UI needs to know about Wake-on-LAN for this computer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WolStatus {
    /// A physical adapter with a MAC address was found.
    pub supported: bool,
    /// Wake on Magic Packet is turned on for the adapter.
    pub enabled: bool,
    /// The adapter's MAC address, when known.
    pub mac: Option<String>,
    /// The subnet broadcast address used to reach the whole local network.
    pub broadcast: Option<String>,
    /// Friendly adapter name, e.g. "Wi-Fi" or "Ethernet".
    pub adapter: Option<String>,
    /// "wifi", "ethernet" or "other".
    pub kind: Option<String>,
    /// Why waking is unavailable: "no-adapter", "disabled", "driver-off",
    /// "not-enabled" or "ok".
    pub reason: Option<String>,
    /// Windows Fast Startup is on. It can stop Wake-on-LAN from working after
    /// a full shutdown, even when the adapter is configured correctly.
    pub fast_startup: bool,
}

impl Default for WolStatus {
    fn default() -> Self {
        Self {
            supported: false,
            enabled: false,
            mac: None,
            broadcast: None,
            adapter: None,
            kind: None,
            reason: Some("no-adapter".to_string()),
            fast_startup: false,
        }
    }
}

/// Reads the Wake-on-LAN state of the active network adapter.
pub fn detect_wol() -> WolStatus {
    #[cfg(target_os = "windows")]
    {
        detect_wol_windows()
    }
    #[cfg(not(target_os = "windows"))]
    {
        // Wake-on-LAN reporting is only wired up on Windows for now; other
        // systems can still receive power actions.
        WolStatus::default()
    }
}

#[cfg(target_os = "windows")]
const PROBE: &str = r##"
$ErrorActionPreference = 'SilentlyContinue'
$base = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e972-e325-11ce-bfc1-08002be10318}'
$virtual = 'Virtual|VMware|Hyper-V|Loopback|TAP|Tunnel|VPN|WireGuard|Tailscale|ZeroTier|Bluetooth|WAN Miniport|Pseudo|Npcap|Kernel Debug'
$routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric)
$routeIndex = if ($routes.Count -gt 0) { $routes[0].InterfaceIndex } else { -1 }
# `Get-NetAdapter -Physical` already excludes VPN/TAP/virtual switches. The
# name filter is a second guard for drivers that still report as hardware.
$all = @(Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' -and $_.MacAddress })
$physical = @($all | Where-Object { $_.HardwareInterface -and $_.InterfaceDescription -notmatch $virtual -and $_.Name -notmatch $virtual })
if ($physical.Count -eq 0) { $physical = @($all | Where-Object { $_.InterfaceDescription -notmatch $virtual -and $_.Name -notmatch $virtual }) }
$adapter = $physical | Where-Object { $_.InterfaceIndex -eq $routeIndex } | Select-Object -First 1
if (-not $adapter) { $adapter = $physical | Where-Object { $_.MediaType -match '802.3' } | Select-Object -First 1 }
if (-not $adapter) { $adapter = $physical | Select-Object -First 1 }
if (-not $adapter) { '{}'; exit }
$ip = Get-NetIPAddress -InterfaceIndex $adapter.InterfaceIndex -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^169\.254\.' } | Select-Object -First 1
$pm = Get-NetAdapterPowerManagement -InterfaceDescription $adapter.InterfaceDescription
$reg = $null
Get-ChildItem $base | ForEach-Object { $p = Get-ItemProperty $_.PSPath; if ($p.NetCfgInstanceId -eq $adapter.InterfaceGuid) { $reg = $p } }
$magic = $null
$magicPlain = $null
$enableMagic = $null
$disable = $null
$caps = $null
$pattern = $null
if ($reg) {
  $magic = $reg.'*WakeOnMagicPacket'
  $magicPlain = $reg.WakeOnMagicPacket
  $enableMagic = $reg.EnableWakeOnMagicPacket
  $disable = $reg.DisableWakeOnMagic
  $caps = $reg.WakeUpCapabilities
  $pattern = $reg.'*WakeOnPattern'
}
$fast = $null
$fastKey = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power'
if ($fastKey) { $fast = $fastKey.HiberbootEnabled }
# Some drivers expose Wake-on-LAN only through the advanced properties, not
# through Get-NetAdapterPowerManagement or the class registry key.
$advanced = @(Get-NetAdapterAdvancedProperty -InterfaceDescription $adapter.InterfaceDescription |
  Where-Object { $_.RegistryKeyword -match 'Wake|Wol|Magic|Pattern|Shutdown' } |
  ForEach-Object { [pscustomobject]@{ key = $_.RegistryKeyword; value = $_.RegistryValue; display = $_.DisplayValue } })
[pscustomobject]@{
  name = $adapter.Name
  description = $adapter.InterfaceDescription
  media = [string]$adapter.MediaType
  physical = [string]$adapter.PhysicalMediaType
  mac = $adapter.MacAddress
  ip = $ip.IPAddress
  prefix = $ip.PrefixLength
  pm = [string]$pm.WakeOnMagicPacket
  magic = $magic
  magicPlain = $magicPlain
  enableMagic = $enableMagic
  pattern = $pattern
  disable = $disable
  caps = $caps
  advanced = $advanced
  fast = $fast
  adapters = @($physical | ForEach-Object { $_.Name })
} | ConvertTo-Json -Compress
"##;

#[cfg(target_os = "windows")]
fn detect_wol_windows() -> WolStatus {
    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            PROBE,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    let output = match output {
        Ok(output) => output,
        Err(_) => return WolStatus::default(),
    };
    let text = String::from_utf8_lossy(&output.stdout);
    let (start, end) = match (text.find('{'), text.rfind('}')) {
        (Some(start), Some(end)) if end > start => (start, end),
        _ => return WolStatus::default(),
    };
    let json: serde_json::Value = match serde_json::from_str(&text[start..=end]) {
        Ok(value) => value,
        Err(_) => return WolStatus::default(),
    };

    let mac = json["mac"]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string());

    if mac.is_none() {
        return WolStatus::default();
    }

    let adapter = json["name"]
        .as_str()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| value.to_string());

    // Wi-Fi adapters usually expose the same registry keys as Ethernet but
    // many of them cannot wake the machine at all; keep the distinction so the
    // UI can explain the limitation instead of silently failing.
    let identity = [
        json["description"].as_str().unwrap_or(""),
        json["media"].as_str().unwrap_or(""),
        json["physical"].as_str().unwrap_or(""),
    ]
    .join(" ")
    .to_ascii_lowercase();
    let kind = if identity.contains("802.11")
        || identity.contains("wi-fi")
        || identity.contains("wifi")
        || identity.contains("wireless")
        || identity.contains("wlan")
    {
        "wifi"
    } else if identity.contains("802.3") || identity.contains("ethernet") {
        "ethernet"
    } else {
        "other"
    };

    let pm = json["pm"].as_str().unwrap_or("").to_ascii_lowercase();
    let magic = as_int(&json["magic"]);
    let magic_plain = as_int(&json["magicPlain"]);
    let enable_magic = as_int(&json["enableMagic"]);
    let disable = as_int(&json["disable"]);
    let caps = as_int(&json["caps"]);
    let caps_magic = caps.map(|value| value & 1 != 0).unwrap_or(false);

    // Drivers that only expose the option in the adapter's advanced settings.
    // Windows PowerShell unwraps a one-item array into a plain object, so both
    // shapes have to be accepted here.
    let advanced: Vec<Value> = match &json["advanced"] {
        Value::Array(items) => items.clone(),
        Value::Object(_) => vec![json["advanced"].clone()],
        _ => Vec::new(),
    };
    let advanced_value = |keys: &[&str]| -> Option<i64> {
        advanced.iter().find_map(|entry| {
            let key = entry["key"].as_str()?.to_ascii_lowercase();
            if keys.iter().any(|wanted| key == *wanted) {
                as_int(&entry["value"])
            } else {
                None
            }
        })
    };
    let adv_magic = advanced_value(&[
        "*wakeonmagicpacket",
        "wakeonmagicpacket",
        "enablewakeonmagicpacket",
    ]);
    let adv_s5 = advanced_value(&["s5wakeonlan", "*s5wakeonlan"]);

    // The adapter's power-management page is authoritative. When the driver
    // does not expose it (common on Wi-Fi), fall back to the registry values
    // Windows stores for the same checkbox. `*WakeOnMagicPacket` is a string
    // on some drivers, which is why `as_int` accepts both forms.
    let explicit = magic.or(magic_plain).or(enable_magic).or(adv_magic);
    let mut enabled = if pm.contains("disabled") {
        false
    } else if pm.contains("enabled") {
        true
    } else {
        explicit.or(adv_s5).map(|value| value != 0).unwrap_or(false)
    };
    if disable.map(|value| value != 0).unwrap_or(false) {
        enabled = false;
    }

    let reason = if disable.map(|value| value != 0).unwrap_or(false) {
        "disabled"
    } else if (explicit == Some(0) || adv_s5 == Some(0)) && !enabled {
        "driver-off"
    } else if !enabled {
        "not-enabled"
    } else {
        "ok"
    };

    let broadcast = match (json["ip"].as_str(), as_int(&json["prefix"])) {
        // /31 and /32 have no useful directed broadcast.
        (Some(ip), Some(prefix)) if (0..=30).contains(&prefix) => {
            subnet_broadcast(ip, prefix as u32)
        }
        _ => None,
    };

    let fast_startup = as_int(&json["fast"])
        .map(|value| value != 0)
        .unwrap_or(false);

    // Keep the capability flag out of `enabled`, but record it in `supported`
    // only as a hint: the checkbox still has to be on for a packet to wake it.
    let supported = caps_magic || explicit.is_some() || adv_s5.is_some() || pm.contains("enabled");

    WolStatus {
        supported,
        enabled,
        mac,
        broadcast,
        adapter,
        kind: Some(kind.to_string()),
        reason: Some(reason.to_string()),
        fast_startup,
    }
}

/// Reads a JSON number that may be encoded either as a number or a string,
/// because Windows registry values reach PowerShell both ways.
#[cfg(target_os = "windows")]
fn as_int(value: &serde_json::Value) -> Option<i64> {
    if let Some(number) = value.as_i64() {
        return Some(number);
    }
    if let Some(array) = value.as_array() {
        return array.first().and_then(as_int);
    }
    if let Some(flag) = value.as_bool() {
        return Some(i64::from(flag));
    }
    let text = value.as_str()?.trim().to_ascii_lowercase();
    match text.as_str() {
        "enabled" | "on" | "true" | "włączone" | "wlaczone" => Some(1),
        "disabled" | "off" | "false" | "wyłączone" | "wylaczone" => Some(0),
        _ => text.parse::<i64>().ok(),
    }
}

/// Turns an IP + prefix length into the subnet broadcast address.
#[cfg(target_os = "windows")]
fn subnet_broadcast(ip: &str, prefix: u32) -> Option<String> {
    let address: std::net::Ipv4Addr = ip.trim().parse().ok()?;
    let prefix = prefix.min(32);
    let mask: u32 = if prefix == 0 {
        0
    } else {
        u32::MAX << (32 - prefix)
    };
    let broadcast = u32::from(address) | !mask;
    Some(std::net::Ipv4Addr::from(broadcast).to_string())
}

/// Runs one of the supported power actions. The process is spawned and not
/// waited on, because a shutdown or sleep tears the app down with it.
pub fn run_power_action(action: &str) -> Result<(), String> {
    match action {
        "sleep" | "shutdown" | "restart" | "hibernate" | "lock" => {}
        _ => return Err("Nieznana czynność zasilania.".to_string()),
    }

    #[cfg(target_os = "windows")]
    {
        match action {
            "sleep" => run("rundll32.exe", &["powrprof.dll,SetSuspendState", "0,1,0"]),
            "hibernate" => run("shutdown", &["/h"]),
            "shutdown" => run("shutdown", &["/s", "/t", "0"]),
            "restart" => run("shutdown", &["/r", "/t", "0"]),
            "lock" => run("rundll32.exe", &["user32.dll,LockWorkStation"]),
            _ => Ok(()),
        }
    }

    #[cfg(target_os = "macos")]
    {
        match action {
            "sleep" | "hibernate" => run("pmset", &["sleepnow"]),
            "shutdown" => run("shutdown", &["-s", "now"]),
            "restart" => run("shutdown", &["-r", "now"]),
            "lock" => run("pmset", &["displaysleepnow"]),
            _ => Ok(()),
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        match action {
            "sleep" => run("systemctl", &["suspend"]),
            "hibernate" => run("systemctl", &["hibernate"]),
            "shutdown" => run("systemctl", &["poweroff"]),
            "restart" => run("systemctl", &["reboot"]),
            "lock" => run("loginctl", &["lock-session"]),
            _ => Ok(()),
        }
    }
}

#[cfg(all(test, target_os = "windows"))]
mod tests {
    use super::subnet_broadcast;

    #[test]
    fn computes_subnet_broadcast() {
        assert_eq!(
            subnet_broadcast("192.168.1.24", 24).as_deref(),
            Some("192.168.1.255")
        );
        assert_eq!(
            subnet_broadcast("10.88.12.222", 24).as_deref(),
            Some("10.88.12.255")
        );
        assert_eq!(
            subnet_broadcast("10.2.1.164", 16).as_deref(),
            Some("10.2.255.255")
        );
    }
}

/// Opens a web address in the system's default browser. Only http(s) links
/// are accepted so a phone cannot launch arbitrary local paths.
pub fn open_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("Brak adresu.".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("Dozwolone są tylko adresy http i https.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        run("rundll32.exe", &["url.dll,FileProtocolHandler", trimmed])
    }
    #[cfg(target_os = "macos")]
    {
        run("open", &[trimmed])
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        run("xdg-open", &[trimmed])
    }
}

#[cfg(any(target_os = "windows", target_os = "macos", unix))]
fn run(program: &str, args: &[&str]) -> Result<(), String> {
    let mut command = Command::new(program);
    command.args(args);
    #[cfg(target_os = "windows")]
    command.creation_flags(CREATE_NO_WINDOW);
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}
