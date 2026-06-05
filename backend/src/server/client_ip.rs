use http::HeaderMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

pub fn client_ip(remote: SocketAddr, headers: &HeaderMap) -> IpAddr {
    if is_trusted_proxy(remote.ip())
        && let Some(ip) = parse_x_forwarded_for(headers)
    {
        return ip;
    }
    remote.ip()
}

fn is_trusted_proxy(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || is_private_v4(v4),
        IpAddr::V6(v6) => v6.is_loopback() || v6.is_unicast_link_local(),
    }
}

fn is_private_v4(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local()
}

fn parse_x_forwarded_for(headers: &HeaderMap) -> Option<IpAddr> {
    let value = headers.get("x-forwarded-for")?.to_str().ok()?;
    let first = value.split(',').next()?.trim();
    first.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use http::HeaderMap;

    #[test]
    fn uses_remote_when_not_trusted_proxy() {
        let remote = "203.0.113.10:1234".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "198.51.100.1".parse().unwrap());
        assert_eq!(
            client_ip(remote, &headers),
            "203.0.113.10".parse::<IpAddr>().unwrap()
        );
    }

    #[test]
    fn uses_xff_from_trusted_proxy() {
        let remote = "127.0.0.1:3000".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "198.51.100.1, 10.0.0.1".parse().unwrap());
        assert_eq!(
            client_ip(remote, &headers),
            "198.51.100.1".parse::<IpAddr>().unwrap()
        );
    }

    #[test]
    fn falls_back_to_remote_from_trusted_proxy_without_xff() {
        let remote = "127.0.0.1:3000".parse().unwrap();
        assert_eq!(
            client_ip(remote, &HeaderMap::new()),
            IpAddr::V4(Ipv4Addr::LOCALHOST)
        );
    }
}
