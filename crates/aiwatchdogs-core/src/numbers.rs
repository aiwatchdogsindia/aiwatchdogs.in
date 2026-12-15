//! Strict scalar parsing for imported government records and metric comparison.

use std::borrow::Cow;

use serde_json::Value;

/// Relative tolerance for independent reproduction of audit metrics.
pub const METRIC_TOLERANCE: f64 = 0.01;

/// Symmetric relative comparison with a small absolute allowance at zero.
/// A unit-sized scale floor would allow 0.019 to reproduce 0.010.
pub fn within_tolerance(expected: f64, actual: f64, rel_tol: f64) -> bool {
    if !expected.is_finite() || !actual.is_finite() || !rel_tol.is_finite() || rel_tol < 0.0 {
        return false;
    }
    let scale = expected.abs().max(actual.abs());
    (expected - actual).abs() <= (rel_tol * scale).max(1e-6)
}

/// Check either Western (1,234,567) or Indian (12,34,567) digit groups.
pub fn is_valid_comma_grouping(integer: &str) -> bool {
    let mut groups = integer.rsplit(',');
    let Some(last) = groups.next() else {
        return false;
    };
    if last.len() != 3 || !last.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let mut groups = groups.peekable();
    let mut width = None;
    while let Some(group) = groups.next() {
        if group.is_empty() || !group.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
        if groups.peek().is_none() {
            return group.len() <= width.unwrap_or(3);
        }
        if !matches!(group.len(), 2 | 3) || *width.get_or_insert(group.len()) != group.len() {
            return false;
        }
    }
    false
}

// Grouping is permitted only in the integer part, with one consistent separator.
fn ungroup(s: &str) -> Option<Cow<'_, str>> {
    let Some(sep) = s
        .chars()
        .find(|c| matches!(c, ',' | ' ' | '\u{a0}' | '\u{202f}'))
    else {
        return Some(Cow::Borrowed(s));
    };
    let unsigned = s.strip_prefix(['-', '+']).unwrap_or(s);
    let end = unsigned.find(['.', 'E', 'e']).unwrap_or(unsigned.len());
    let (whole, tail) = unsigned.split_at(end);
    if tail.contains(sep) || (sep != ',' && whole.contains(',')) {
        return None;
    }
    let grouped = if sep == ',' {
        Cow::Borrowed(whole)
    } else {
        Cow::Owned(whole.replace(sep, ","))
    };
    is_valid_comma_grouping(&grouped).then(|| Cow::Owned(s.replace(sep, "")))
}

/// A finite decimal without currency or percentage markers.
pub fn parse_decimal(s: &str) -> Option<f64> {
    let value = ungroup(s.trim())?.parse::<f64>().ok()?;
    value.is_finite().then_some(value)
}

/// Accept an optional sign, an optional INR, Rs., Rs or ₹ prefix, an optional INR or ₹ suffix
/// (including dual `₹ ... INR`), on a monetary scalar.
pub fn to_float_opt_strict(value: Option<&Value>) -> Option<f64> {
    let v = value?;
    if let Some(number) = v.as_f64() {
        return number.is_finite().then_some(number);
    }
    let mut s = v.as_str()?.trim();

    let (leading_sign, raw_after_sign) = if let Some(rest) = s.strip_prefix(['-', '\u{2212}']) {
        s = rest.trim_start();
        (Some(-1.0_f64), Some(rest))
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest.trim_start();
        (Some(1.0_f64), Some(rest))
    } else {
        (None, None)
    };

    let mut prefix_kind: Option<&str> = None;
    if let Some(rest) = s.strip_prefix('₹') {
        s = rest.trim_start();
        prefix_kind = Some("₹");
    } else {
        for prefix in ["INR", "Rs.", "Rs"] {
            if s.get(..prefix.len())
                .is_some_and(|p| p.eq_ignore_ascii_case(prefix))
            {
                s = s[prefix.len()..].trim_start();
                prefix_kind = Some(prefix);
                break;
            }
        }
    }

    // Do not accept whitespace between a leading sign and bare digits (e.g. "- 500").
    if prefix_kind.is_none()
        && raw_after_sign.is_some_and(|rest| rest.starts_with(char::is_whitespace))
    {
        return None;
    }

    if let Some(rest) = s.strip_suffix('₹') {
        if prefix_kind.is_some() {
            return None;
        }
        s = rest.trim_end();
    } else if let Some((body, suffix)) = s.split_at_checked(s.len().saturating_sub(3)) {
        if suffix.eq_ignore_ascii_case("INR") {
            if !matches!(prefix_kind, None | Some("₹")) {
                return None;
            }
            s = body.trim_end();
        }
    }

    let sign = if let Some(sig) = leading_sign {
        if s.starts_with(['-', '+', '\u{2212}']) {
            return None;
        }
        sig
    } else if let Some(rest) = s.strip_prefix('\u{2212}') {
        if rest.starts_with(char::is_whitespace) || rest.starts_with(['-', '+', '\u{2212}']) {
            return None;
        }
        s = rest;
        -1.0
    } else {
        1.0
    };

    let parsed = parse_decimal(s)?;
    let out = if sign < 0.0 {
        if parsed == 0.0 {
            0.0
        } else {
            -parsed
        }
    } else {
        parsed
    };
    out.is_finite().then_some(out)
}

// Avoid passing counts through f64. Even 1.0000000000000001 rounds to 1 there.
// Move the decimal point only if no non-zero digits would be discarded.
fn exact_integer(s: &str) -> Option<i64> {
    let s = ungroup(s.trim())?;
    if let Ok(integer) = s.parse::<i64>() {
        return Some(integer);
    }
    let unsigned = s.strip_prefix(['-', '+']).unwrap_or(&s);
    let (mantissa, exp) = match unsigned.split_once(['e', 'E']) {
        Some((base, power)) => (base, power.parse::<i32>().ok()?),
        None => (unsigned, 0),
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    if (whole.is_empty() && fraction.is_empty())
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let digits = format!("{whole}{fraction}");
    let significant = digits.trim_start_matches('0');
    if significant.is_empty() {
        return Some(0);
    }
    let coefficient = significant.trim_end_matches('0');
    let zeros = i64::from(exp) + i64::try_from(significant.len() - coefficient.len()).ok()?
        - i64::try_from(fraction.len()).ok()?;
    if !(0..=19).contains(&zeros) || coefficient.len() + zeros as usize > 19 {
        return None;
    }
    let sign = if s.starts_with('-') { "-" } else { "" };
    format!("{sign}{coefficient}{}", "0".repeat(zeros as usize))
        .parse()
        .ok()
}

/// Counts, ranks and row numbers must be integral and fit in a signed 64-bit field.
pub fn to_int_opt(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::String(s) => exact_integer(s),
        Value::Number(n) if n.is_i64() || n.is_u64() => n.as_i64(),
        Value::Number(n) => {
            let f = n.as_f64()?;
            // The upper bound rounds up to 2^63 as a float, so keep it exclusive.
            (f.fract() == 0.0 && (i64::MIN as f64..i64::MAX as f64).contains(&f))
                .then_some(f as i64)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn quantities_integer_strings_keep_all_significant_digits() {
        for (raw, n) in [
            ("9,007,199,254,740,993.0", 9007199254740993),
            ("1,20,000", 120000),
            ("1.20e2", 120),
            ("+120e-1", 12),
            ("-9223372036854775808", i64::MIN),
            ("9223372036854775807", i64::MAX),
        ] {
            assert_eq!(to_int_opt(Some(&json!(raw))), Some(n), "{raw}");
        }
        for raw in [
            "9223372036854775808",
            "-9223372036854775809",
            "9007199254740993.1",
            "-0.1",
            "1,2",
            "0.1e-10000",
            "1e999999999999999",
            "1e",
            "1e+",
            "₹1",
            "1%",
            "--1",
            "1..0",
        ] {
            assert_eq!(to_int_opt(Some(&json!(raw))), None, "{raw}");
        }
    }

    #[test]
    fn quantities_validate_separators_before_parsing_money() {
        for raw in [
            "₹ 12,34,567.50",
            "1,234,567.50 INR",
            "rS. 1 234 567.50",
            "1234567.5",
        ] {
            assert_eq!(
                to_float_opt_strict(Some(&json!(raw))),
                Some(1234567.5),
                "{raw}"
            );
        }
        for raw in [
            "1,2",
            "1 2",
            "1₹2",
            "1,23.4",
            "1.2,34",
            "1,234 567",
            "INR 2 INR",
            "1e2,000",
            "1,23,4",
            "19%",
            "inf",
            "NaN",
        ] {
            assert_eq!(to_float_opt_strict(Some(&json!(raw))), None, "{raw}");
        }
    }

    #[test]
    fn monetary_scalars_accept_negative_prefixes_trailing_rupee_and_dual_rupee_inr() {
        for (raw, expected) in [
            ("-₹1,234.50", -1234.5),
            ("- ₹ 1,234.50", -1234.5),
            ("-INR 500", -500.0),
            ("-inr 500.25", -500.25),
            ("-Rs. 1,234", -1234.0),
            ("-Rs 1,234", -1234.0),
            ("\u{2212}₹1,234", -1234.0),
            ("\u{2212}INR 500", -500.0),
            ("₹ \u{2212}1,234.50", -1234.5),
            ("₹ -1,234.50", -1234.5),
            ("+₹1,234.50", 1234.5),
            ("1,234.50₹", 1234.5),
            ("1,234.50 ₹", 1234.5),
            ("-1,234.50 ₹", -1234.5),
            ("\u{2212}1,234.50₹", -1234.5),
            ("₹ 1,234.50 INR", 1234.5),
            ("₹1,234.50 INR", 1234.5),
            ("-₹ 1,234.50 INR", -1234.5),
            ("₹ -1,234.50 INR", -1234.5),
            ("\u{2212}₹ 1,234.50 INR", -1234.5),
        ] {
            assert_eq!(
                to_float_opt_strict(Some(&json!(raw))),
                Some(expected),
                "{raw}"
            );
        }

        for bad in [
            "12,3,45",
            "0,00",
            "12,,345",
            "-₹12,3,45",
            "-INR 0,00",
            "12,,345 ₹",
            "-₹-1,234",
            "+₹-1,234",
            "-₹+1,234",
            "-\u{2212}1,234",
            "- 500",
            "₹ 1,234 ₹",
            "INR 1,234 ₹",
            "Rs. 1,234 INR",
            "INR 2 INR",
            "-₹",
            "-INR",
            "₹ INR",
            "-₹inf",
            "-₹NaN",
            "garbage",
        ] {
            assert_eq!(to_float_opt_strict(Some(&json!(bad))), None, "{bad}");
        }
    }

    #[test]
    fn counts_never_round_trip_through_a_float() {
        for n in [
            i64::MIN,
            i64::MIN + 1,
            -123456789,
            -1,
            0,
            1,
            123456789,
            1 << 53,
            (1 << 53) + 1,
            i64::MAX,
        ] {
            for raw in [
                json!(n),
                json!(n.to_string()),
                json!(format!("{n}.000")),
                json!(format!("{n}00e-2")),
            ] {
                assert_eq!(to_int_opt(Some(&raw)), Some(n), "{raw}");
            }
            assert_eq!(to_int_opt(Some(&json!(format!("{n}.01")))), None);
        }
        for raw in [
            json!(u64::MAX),
            json!(i64::MAX as f64),
            json!(1.2),
            json!(true),
            json!(null),
            json!([]),
            json!({}),
        ] {
            assert_eq!(to_int_opt(Some(&raw)), None, "{raw}");
        }
    }
}
