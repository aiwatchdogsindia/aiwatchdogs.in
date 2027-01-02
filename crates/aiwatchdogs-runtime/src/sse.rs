//! Event-stream helpers: finite-JSON sanitization and contiguous event-gap tracking.

use serde_json::{Map, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};

const MAX_PENDING_GAPS: usize = 500;

/// Iteratively sanitize JSON values so no NaN/Infinity floats ever serialize into SSE or REST JSON,
/// using an explicit heap stack so deeply nested JSON can never overflow the call stack.
pub fn sanitize_json_value(value: Value) -> Value {
    enum Frame {
        Visit(Value),
        BuildArray(usize),
        BuildObject(Vec<String>),
    }

    let mut stack = vec![Frame::Visit(value)];
    let mut results: Vec<Value> = Vec::new();

    while let Some(frame) = stack.pop() {
        match frame {
            Frame::Visit(v) => match v {
                Value::Number(n) => {
                    if n.as_f64().is_some_and(|f| !f.is_finite()) {
                        results.push(Value::Null);
                    } else {
                        results.push(Value::Number(n));
                    }
                }
                Value::Array(arr) => {
                    stack.push(Frame::BuildArray(arr.len()));
                    for item in arr.into_iter().rev() {
                        stack.push(Frame::Visit(item));
                    }
                }
                Value::Object(map) => {
                    let mut keys = Vec::with_capacity(map.len());
                    let mut vals = Vec::with_capacity(map.len());
                    for (k, val) in map {
                        keys.push(k);
                        vals.push(val);
                    }
                    stack.push(Frame::BuildObject(keys));
                    for val in vals.into_iter().rev() {
                        stack.push(Frame::Visit(val));
                    }
                }
                other => results.push(other),
            },
            Frame::BuildArray(len) => {
                let start = results.len().saturating_sub(len);
                let elems = results.drain(start..).collect();
                results.push(Value::Array(elems));
            }
            Frame::BuildObject(keys) => {
                let start = results.len().saturating_sub(keys.len());
                let vals: Vec<Value> = results.drain(start..).collect();
                let mut out = Map::with_capacity(keys.len());
                for (k, val) in keys.into_iter().zip(vals) {
                    out.insert(k, val);
                }
                results.push(Value::Object(out));
            }
        }
    }

    results.pop().unwrap_or(Value::Null)
}

#[derive(Debug, Clone)]
pub struct SseLimitError {
    pub status_code: u16,
    pub message: String,
    pub retry_after_secs: u64,
}

#[derive(Debug, Clone)]
struct GapInterval {
    lo: i64,
    hi: i64,
    ts: Instant,
}

/// Per-subscriber monotonic contiguous gap tracker (strictly subscriber-local; never shared).
pub struct GapTracker {
    pub contiguous_id: i64,
    pub high_water: i64,
    gap_ttl: Duration,
    intervals: Vec<GapInterval>,
}

impl GapTracker {
    pub fn new(initial_id: i64, gap_ttl: Duration) -> Self {
        let floor = initial_id.max(0);
        Self {
            contiguous_id: floor,
            high_water: floor,
            gap_ttl,
            intervals: Vec::new(),
        }
    }

    pub fn has_gaps(&self) -> bool {
        !self.intervals.is_empty()
    }

    pub fn gap_ranges(&self) -> Vec<(i64, i64)> {
        self.intervals.iter().map(|iv| (iv.lo, iv.hi)).collect()
    }

    /// Return `true` when `ev_id` has not yet passed the tracker (either above `high_water`
    /// or inside an active unresolved gap interval).
    pub fn expects(&self, ev_id: i64) -> bool {
        if ev_id <= 0 {
            return false;
        }
        if ev_id > self.high_water {
            return true;
        }
        if ev_id <= self.contiguous_id {
            return false;
        }
        self.intervals
            .iter()
            .any(|iv| ev_id >= iv.lo && ev_id <= iv.hi)
    }

    fn recompute_contiguous(&mut self) {
        if self.intervals.is_empty() {
            if self.high_water > self.contiguous_id {
                self.contiguous_id = self.high_water;
            }
        } else if let Some(first) = self.intervals.first() {
            let candidate = first.lo.saturating_sub(1);
            if candidate > self.contiguous_id {
                self.contiguous_id = candidate;
            }
        }
    }

    fn remove_id(&mut self, ev_id: i64) {
        if self.intervals.is_empty() {
            return;
        }
        let mut updated = Vec::with_capacity(self.intervals.len() + 1);
        for iv in self.intervals.drain(..) {
            if ev_id < iv.lo || ev_id > iv.hi {
                updated.push(iv);
            } else if iv.lo == iv.hi {
                continue;
            } else if ev_id == iv.lo {
                updated.push(GapInterval {
                    lo: iv.lo + 1,
                    hi: iv.hi,
                    ts: iv.ts,
                });
            } else if ev_id == iv.hi {
                updated.push(GapInterval {
                    lo: iv.lo,
                    hi: iv.hi - 1,
                    ts: iv.ts,
                });
            } else {
                updated.push(GapInterval {
                    lo: iv.lo,
                    hi: ev_id - 1,
                    ts: iv.ts,
                });
                updated.push(GapInterval {
                    lo: ev_id + 1,
                    hi: iv.hi,
                    ts: iv.ts,
                });
            }
        }
        if updated.len() > MAX_PENDING_GAPS {
            let drop_n = updated.len() - MAX_PENDING_GAPS;
            updated.drain(0..drop_n);
        }
        self.intervals = updated;
    }

    pub fn expire(&mut self, now: Instant, suppressed: &HashSet<i64>) {
        if !self.intervals.is_empty() {
            self.intervals
                .retain(|iv| now.saturating_duration_since(iv.ts) <= self.gap_ttl);
            if !self.intervals.is_empty() && !suppressed.is_empty() {
                for &sid in suppressed {
                    self.remove_id(sid);
                    if self.intervals.is_empty() {
                        break;
                    }
                }
            }
        }
        self.recompute_contiguous();
    }

    pub fn observe(&mut self, ev_id: i64, now: Instant, suppressed: &HashSet<i64>) {
        self.expire(now, suppressed);
        if ev_id > self.high_water {
            let added_gap = ev_id > self.high_water + 1;
            if added_gap {
                self.intervals.push(GapInterval {
                    lo: self.high_water + 1,
                    hi: ev_id - 1,
                    ts: now,
                });
                if self.intervals.len() > MAX_PENDING_GAPS {
                    let drop_n = self.intervals.len() - MAX_PENDING_GAPS;
                    self.intervals.drain(0..drop_n);
                }
            }
            self.high_water = ev_id;
            if added_gap && !self.intervals.is_empty() && !suppressed.is_empty() {
                for &sid in suppressed {
                    self.remove_id(sid);
                    if self.intervals.is_empty() {
                        break;
                    }
                }
            }
        } else if !self.intervals.is_empty() {
            self.remove_id(ev_id);
        }
        self.recompute_contiguous();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn gap_tracker_expects_tracks_gaps_and_high_water() {
        let now = Instant::now();
        let empty = HashSet::new();
        let mut tracker = GapTracker::new(10, Duration::from_secs(360));
        assert!(!tracker.expects(0));
        assert!(!tracker.expects(10));
        assert!(tracker.expects(11));

        tracker.observe(13, now, &empty);
        assert_eq!(tracker.contiguous_id, 10);
        assert_eq!(tracker.high_water, 13);
        assert!(tracker.expects(11));
        assert!(tracker.expects(12));
        assert!(!tracker.expects(13));
        assert!(tracker.expects(14));

        tracker.observe(11, now, &empty);
        assert_eq!(tracker.contiguous_id, 11);
        assert!(!tracker.expects(11));
        assert!(tracker.expects(12));
        assert!(!tracker.expects(13));
    }

    #[test]
    fn vb_h12_sanitize_json_value_handles_deep_nesting_without_stack_overflow() {
        let mut v = json!({ "msg": "ok", "count": 42, "ratio": 1.5 });
        for _ in 0..300 {
            v = json!({ "n": [v] });
        }
        let cleaned = sanitize_json_value(v);
        let s = serde_json::to_string(&cleaned).unwrap();
        assert!(s.contains("\"msg\":\"ok\""));
        assert!(s.contains("\"count\":42"));
        assert!(s.contains("\"ratio\":1.5"));
    }
}
