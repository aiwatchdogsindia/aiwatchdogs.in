//! Register labels shared by assurance evaluation and public reporting.

/// Normalize a parliamentary assurance register status while preserving unrecognized
/// annotations as snake_case so engine evaluation remains fail-closed on ambiguous text.
pub fn normalize_recorded_status(raw_status: &str) -> String {
    let text = raw_status
        .chars()
        .map(|c| if c == '_' || c == '-' { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_uppercase();
    // A pending request to drop an assurance is not a recorded decision.
    // Recognize the register values and their documented annotations only.
    match text.as_str() {
        "" => "unknown",
        "PENDING" | "P" => "pending",
        "PARTLY IMPLEMENTED"
        | "PIMP"
        | "PARTIALLY IMPLEMENTED"
        | "PARTLY FULFILLED"
        | "PARTIALLY FULFILLED"
        | "PARTIAL"
        | "PARTLY IMPLEMENTED (PENDING)" => "partly_implemented",
        "DROPPED" | "DROP" | "DRP" | "DROPPED (PENDING CONFIRMATION)" => "dropped",
        "FULLY IMPLEMENTED" | "FIMP" | "IMPLEMENTED" | "FULFILLED" | "FULLY FULFILLED" => {
            "fully_implemented"
        }
        _ => return text.to_lowercase().replace(' ', "_"),
    }
    .to_string()
}

/// Map normalized register statuses and historical P6 reporting aliases onto the four
/// canonical public-reporting buckets (`pending`, `partly_implemented`, `dropped`,
/// `fully_implemented`) or `"unknown"`.
pub fn canonical_recorded_status(raw_status: &str) -> &'static str {
    match normalize_recorded_status(raw_status).as_str() {
        "pending"
        | "overdue_pending"
        | "overdue_pending_assurance"
        | "not_fulfilled"
        | "not_implemented"
        | "unfulfilled"
        | "unimplemented"
        | "in_progress"
        | "under_consideration" => "pending",
        "partly_implemented" | "partly_implemented_assurance" => "partly_implemented",
        "dropped" | "dropped_without_fulfillment" | "withdrawn" | "lapsed" => "dropped",
        "fully_implemented" | "delayed_or_unreadable_followup" => "fully_implemented",
        _ => "unknown",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_recorded_status_handles_separators_and_keeps_ambiguous_labels_distinct() {
        for (raw, expected) in [
            ("PENDING", "pending"),
            ("p", "pending"),
            ("partly_fulfilled", "partly_implemented"),
            ("partially fulfilled", "partly_implemented"),
            ("partially-implemented", "partly_implemented"),
            ("PARTLY IMPLEMENTED (PENDING)", "partly_implemented"),
            ("implemented", "fully_implemented"),
            ("fulfilled", "fully_implemented"),
            ("fully-fulfilled", "fully_implemented"),
            ("DROPPED (PENDING CONFIRMATION)", "dropped"),
            ("NOT PENDING", "not_pending"),
            ("DROP REQUEST PENDING", "drop_request_pending"),
            ("   ", "unknown"),
        ] {
            assert_eq!(normalize_recorded_status(raw), expected, "{raw}");
        }
    }

    #[test]
    fn canonical_recorded_status_maps_legacy_reporting_aliases() {
        for (raw, expected) in [
            ("pending", "pending"),
            ("in progress", "pending"),
            ("in_progress", "pending"),
            ("under consideration", "pending"),
            ("under-consideration", "pending"),
            ("not fulfilled", "pending"),
            ("not_fulfilled", "pending"),
            ("not_implemented", "pending"),
            ("unfulfilled", "pending"),
            ("unimplemented", "pending"),
            ("overdue_pending", "pending"),
            ("overdue_pending_assurance", "pending"),
            ("partly_fulfilled", "partly_implemented"),
            ("partially fulfilled", "partly_implemented"),
            ("partially implemented", "partly_implemented"),
            ("partly_implemented_assurance", "partly_implemented"),
            ("implemented", "fully_implemented"),
            ("fulfilled", "fully_implemented"),
            ("fully_fulfilled", "fully_implemented"),
            ("dropped", "dropped"),
            ("dropped_without_fulfillment", "dropped"),
            ("withdrawn", "dropped"),
            ("lapsed", "dropped"),
            ("NOT PENDING", "unknown"),
            ("DROP REQUEST PENDING", "unknown"),
            ("unknown", "unknown"),
        ] {
            assert_eq!(canonical_recorded_status(raw), expected, "{raw}");
        }
    }
}
