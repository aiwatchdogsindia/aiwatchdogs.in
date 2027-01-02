//! Trusted-proxy address ranges, client IP collapsing and bounded rate limiters.

use ipnet::{IpNet, Ipv4Net, Ipv6Net};
use parking_lot::Mutex;
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, SocketAddr};
use std::sync::OnceLock;

static DEFAULT_TRUSTED_PROXY_NETS: OnceLock<Vec<IpNet>> = OnceLock::new();
static CLOUDFLARE_PROXY_NETS: OnceLock<Vec<IpNet>> = OnceLock::new();

/// Standard private/loopback reverse-proxy CIDR blocks (RFC 1918, loopback, link-local, ULA).
pub fn default_trusted_proxy_nets() -> &'static [IpNet] {
    DEFAULT_TRUSTED_PROXY_NETS.get_or_init(|| {
        [
            "127.0.0.0/8",
            "10.0.0.0/8",
            "172.16.0.0/12",
            "192.168.0.0/16",
            "169.254.0.0/16",
            "::1/128",
            "fc00::/7",
            "fe80::/10",
        ]
        .into_iter()
        .filter_map(|s| s.parse::<IpNet>().ok())
        .collect()
    })
}

/// Published Cloudflare edge egress ranges (`https://www.cloudflare.com/ips-v4`, `/ips-v6`).
pub fn cloudflare_proxy_nets() -> &'static [IpNet] {
    CLOUDFLARE_PROXY_NETS.get_or_init(|| {
        let v4 = [
            "173.245.48.0/20",
            "103.21.244.0/22",
            "103.22.200.0/22",
            "103.31.4.0/22",
            "141.101.64.0/18",
            "108.162.192.0/18",
            "190.93.240.0/20",
            "188.114.96.0/20",
            "197.234.240.0/22",
            "198.41.128.0/17",
            "162.158.0.0/15",
            "104.16.0.0/13",
            "104.24.0.0/14",
            "172.64.0.0/13",
            "131.0.72.0/22",
        ];
        let v6 = [
            "2400:cb00::/32",
            "2606:4700::/32",
            "2803:f800::/32",
            "2405:b500::/32",
            "2405:8100::/32",
            "2a06:98c0::/29",
            "2c0f:f248::/32",
        ];
        let mut out = Vec::with_capacity(v4.len() + v6.len());
        for s in v4 {
            if let Ok(net) = s.parse::<Ipv4Net>() {
                out.push(IpNet::V4(net));
            }
        }
        for s in v6 {
            if let Ok(net) = s.parse::<Ipv6Net>() {
                out.push(IpNet::V6(net));
            }
        }
        out
    })
}

fn normalize_ip_addr(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => IpAddr::V6(v6),
        },
        other => other,
    }
}

/// Parse a forwarded IP header token (supporting bare IPv4/IPv6, `ip:port`, `[ipv6]:port`,
/// and bracketed `[ipv6]`), normalizing IPv4-mapped IPv6 addresses to IPv4.
pub fn parse_forwarded_ip(raw: &str) -> Option<IpAddr> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return None;
    }
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        return Some(normalize_ip_addr(ip));
    }
    if let Ok(sa) = trimmed.parse::<SocketAddr>() {
        return Some(normalize_ip_addr(sa.ip()));
    }
    if let Some(inner) = trimmed.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        if let Ok(ip) = inner.parse::<IpAddr>() {
            return Some(normalize_ip_addr(ip));
        }
    }
    None
}

/// Collapse IPv6 client addresses to their `/64` prefix so an IPv6 `/64` holder cannot bypass
/// per-client rate limits or SSE connection caps by rotating interface identifiers.
/// Also strips optional `:port` / `[...]:port` suffixes before collapsing.
pub fn collapse_client_ip_for_sse(raw_ip: &str) -> String {
    let trimmed = raw_ip.trim();
    if let Some(ip) = parse_forwarded_ip(trimmed) {
        match ip {
            IpAddr::V4(v4) => v4.to_string(),
            IpAddr::V6(v6) => {
                if let Some(v4_mapped) = v6.to_ipv4_mapped() {
                    return v4_mapped.to_string();
                }
                let segs = v6.segments();
                format!(
                    "{:x}:{:x}:{:x}:{:x}::/64",
                    segs[0], segs[1], segs[2], segs[3]
                )
            }
        }
    } else {
        trimmed.chars().take(64).collect()
    }
}

/// Error returned when a rate limit is exceeded, carrying `Retry-After` seconds.
#[derive(Debug, Clone)]
pub struct RateLimitExceeded {
    pub retry_after_secs: i64,
    pub message: String,
}

/// Thread-safe bounded fixed-window in-memory rate limiter.
/// Tracks `(win_start, win_end, count)` per key so multi-window callers never wipe longer windows.
pub struct InMemoryRateLimiter {
    buckets: Mutex<HashMap<String, (i64, i64, i64)>>,
    max_buckets: usize,
}

impl InMemoryRateLimiter {
    pub fn new() -> Self {
        Self {
            buckets: Mutex::new(HashMap::new()),
            max_buckets: 4096,
        }
    }

    pub fn with_max_buckets(max_buckets: usize) -> Self {
        Self {
            buckets: Mutex::new(HashMap::new()),
            max_buckets: max_buckets.max(1),
        }
    }

    pub fn check(
        &self,
        bucket_key: &str,
        limit: i64,
        window_seconds: i64,
        cost: i64,
    ) -> Result<(), RateLimitExceeded> {
        if limit <= 0 {
            return Ok(());
        }
        let now_sec = chrono::Utc::now().timestamp();
        let win = window_seconds.max(1);
        let win_start = (now_sec / win) * win;
        let win_end = win_start + win;
        let retry_after = (win_end - now_sec).max(1);
        let charge = cost.max(1);
        let key: String = bucket_key.chars().take(160).collect();

        let new_count = {
            let mut map = self.buckets.lock();
            if map.len() >= self.max_buckets && !map.contains_key(&key) {
                map.retain(|_, (_, end_ts, _)| *end_ts > now_sec);
                if map.len() >= self.max_buckets {
                    if let Some(evict_key) = map
                        .iter()
                        .min_by_key(|(_, (_, end_ts, count))| (*end_ts, *count))
                        .map(|(k, _)| k.clone())
                    {
                        map.remove(&evict_key);
                    }
                }
            }
            let entry = map.entry(key).or_insert((win_start, win_end, 0));
            if entry.0 == win_start && entry.1 == win_end {
                entry.2 = entry.2.saturating_add(charge);
            } else {
                *entry = (win_start, win_end, charge);
            }
            entry.2
        };

        if new_count > limit {
            return Err(RateLimitExceeded {
                retry_after_secs: retry_after,
                message: "Rate limit exceeded; please retry shortly.".to_string(),
            });
        }
        Ok(())
    }

    /// Prune expired buckets so long-running Hub memory stays strictly bounded.
    pub fn reap_expired(&self) {
        let now_sec = chrono::Utc::now().timestamp();
        let mut map = self.buckets.lock();
        map.retain(|_, (_, end_ts, _)| *end_ts > now_sec);
    }
}

impl Default for InMemoryRateLimiter {
    fn default() -> Self {
        Self::new()
    }
}

type DistinctKeyBuckets = HashMap<(String, String), (i64, HashSet<String>)>;

/// Bounded per-`(network_key, resource_key)` distinct-identity limiter to prevent single-IP
/// multi-identity stuffing while letting a single identity repeat/toggle its own action.
pub struct DistinctKeyLimiter {
    buckets: Mutex<DistinctKeyBuckets>,
    max_buckets: usize,
}

impl DistinctKeyLimiter {
    pub fn new() -> Self {
        Self {
            buckets: Mutex::new(HashMap::new()),
            max_buckets: 4096,
        }
    }

    pub fn check_and_record(
        &self,
        network_key: &str,
        resource_key: &str,
        subject_id: &str,
        max_distinct: usize,
        window_seconds: i64,
    ) -> Result<bool, RateLimitExceeded> {
        let now_sec = chrono::Utc::now().timestamp();
        let win = window_seconds.max(1);
        let win_start = (now_sec / win) * win;
        let win_end = win_start + win;
        let retry_after = (win_end - now_sec).max(1);
        let key = (
            network_key.chars().take(80).collect::<String>(),
            resource_key.chars().take(80).collect::<String>(),
        );
        let subject_norm: String = subject_id.chars().take(128).collect();

        let mut map = self.buckets.lock();
        if map.len() >= self.max_buckets && !map.contains_key(&key) {
            map.retain(|_, (end_ts, _)| *end_ts > now_sec);
            if map.len() >= self.max_buckets {
                if let Some(evict_key) = map
                    .iter()
                    .min_by_key(|(_, (end_ts, set))| (*end_ts, set.len()))
                    .map(|(k, _)| k.clone())
                {
                    map.remove(&evict_key);
                }
            }
        }
        let entry = map.entry(key).or_insert_with(|| (win_end, HashSet::new()));
        if entry.0 <= now_sec {
            entry.0 = win_end;
            entry.1.clear();
        }
        if entry.1.contains(&subject_norm) {
            return Ok(false);
        }
        if entry.1.len() >= max_distinct.max(1) {
            return Err(RateLimitExceeded {
                retry_after_secs: retry_after,
                message: "Too many distinct identities from this network for this resource; please retry later.".to_string(),
            });
        }
        entry.1.insert(subject_norm);
        Ok(true)
    }
}

impl Default for DistinctKeyLimiter {
    fn default() -> Self {
        Self::new()
    }
}
