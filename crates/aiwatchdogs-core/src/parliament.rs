//! Register labels shared by assurance evaluation and public reporting.

pub fn normalize_recorded_status(raw_status: &str) -> String {
    let text = raw_status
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
        | "PARTLY_IMPLEMENTED"
        | "PIMP"
        | "PARTIALLY IMPLEMENTED"
        | "PARTLY FULFILLED"
        | "PARTIAL"
        | "PARTLY IMPLEMENTED (PENDING)" => "partly_implemented",
        "DROPPED" | "DROP" | "DRP" | "DROPPED (PENDING CONFIRMATION)" => "dropped",
        "FULLY IMPLEMENTED" | "FULLY_IMPLEMENTED" | "FIMP" | "IMPLEMENTED" | "FULFILLED"
        | "FULLY FULFILLED" => "fully_implemented",
        _ => return text.to_lowercase().replace(' ', "_"),
    }
    .to_string()
}
