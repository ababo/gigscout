use dashmap::DashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::Instant;

const RATE_PER_SEC: f64 = 1.0;
const BURST: f64 = 10.0;

#[derive(Debug)]
struct TokenBucket {
    tokens: f64,
    last_refill: Instant,
}

impl TokenBucket {
    fn new() -> Self {
        Self {
            tokens: BURST,
            last_refill: Instant::now(),
        }
    }

    fn try_acquire(&mut self) -> bool {
        let now = Instant::now();
        let elapsed = now.duration_since(self.last_refill).as_secs_f64();
        self.tokens = (self.tokens + elapsed * RATE_PER_SEC).min(BURST);
        self.last_refill = now;

        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

#[derive(Debug, Default)]
pub struct RateLimitStore {
    buckets: DashMap<IpAddr, Mutex<TokenBucket>>,
}

impl RateLimitStore {
    pub fn try_acquire(&self, ip: IpAddr) -> bool {
        let bucket = self
            .buckets
            .entry(ip)
            .or_insert_with(|| Mutex::new(TokenBucket::new()));
        bucket
            .lock()
            .expect("rate limit bucket lock poisoned")
            .try_acquire()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn allows_burst_then_blocks() {
        let store = RateLimitStore::default();
        let ip = "127.0.0.1".parse().unwrap();

        for _ in 0..10 {
            assert!(store.try_acquire(ip));
        }
        assert!(!store.try_acquire(ip));
    }

    #[test]
    fn refills_over_time() {
        let store = RateLimitStore::default();
        let ip = "127.0.0.1".parse().unwrap();

        for _ in 0..10 {
            assert!(store.try_acquire(ip));
        }
        assert!(!store.try_acquire(ip));

        thread::sleep(Duration::from_millis(1100));
        assert!(store.try_acquire(ip));
    }
}
