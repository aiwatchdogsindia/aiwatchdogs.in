#![forbid(unsafe_code)]

use std::fs;
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use aiwatchdogs_cli::config::AgentConfig;
use aiwatchdogs_cli::providers::{call_llm_provider_with_usage, ProviderInfo};
use aiwatchdogs_cli::runner::{AgentRunner, AgentRunnerOptions, HubClient};
use aiwatchdogs_core::safety::compute_sha256;
use aiwatchdogs_engines::gigw_matrix::W1_CHECKS;
use serde_json::{json, Value};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

mod common;
use common::EnvGuard;

fn cli_bin() -> &'static str {
    env!("CARGO_BIN_EXE_aiwatchdogs")
}

fn valid_w1_artifact(domains: &[&str]) -> Value {
    let mut checks = serde_json::Map::new();
    for &k in W1_CHECKS {
        checks.insert(k.to_string(), json!("not_observed"));
    }
    checks.insert("contact_link".into(), json!("observed"));
    checks.insert("email".into(), json!("observed"));
    checks.insert("gov_email_domain".into(), json!("observed"));
    checks.insert("rti_link".into(), json!("observed"));
    checks.insert("pio_faa_disclosure".into(), json!("observed"));

    let obs: Vec<Value> = domains
        .iter()
        .map(|d| {
            json!({
                "domain": d,
                "observed_at": "2026-12-05T10:00:00Z",
                "outcome": "observed",
                "reason": null,
                "pages": [format!("https://{d}/")],
                "checks": checks
            })
        })
        .collect();
    json!({ "observations": obs })
}

#[tokio::test]
async fn aw004_provider_client_ignores_ambient_http_proxy_env() {
    let mut env = EnvGuard::write().await;

    // Trap proxy listener: if reqwest routes through HTTP_PROXY/ALL_PROXY, this counter increments.
    let trap_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind trap");
    let trap_addr = trap_listener.local_addr().expect("trap addr");
    let trap_hits = Arc::new(AtomicUsize::new(0));
    let trap_hits_srv = Arc::clone(&trap_hits);
    let trap_handle = tokio::spawn(async move {
        while let Ok((mut sock, _)) = trap_listener.accept().await {
            trap_hits_srv.fetch_add(1, Ordering::SeqCst);
            let mut buf = [0u8; 512];
            let _ = sock.read(&mut buf).await;
            let _ = sock
                .write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
                .await;
        }
    });

    // Direct local mock OpenAI-compatible provider
    let mock_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
    let mock_addr = mock_listener.local_addr().expect("mock addr");
    let mock_handle = tokio::spawn(async move {
        if let Ok((mut sock, _)) = mock_listener.accept().await {
            let mut buf = [0u8; 4096];
            let _ = sock.read(&mut buf).await;
            let body = json!({
                "choices": [{
                    "message": {"content": "{\"ok\":true}"}
                }],
                "usage": {"prompt_tokens": 10, "completion_tokens": 5}
            })
            .to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        }
    });

    let proxy_url = format!("http://{trap_addr}");
    env.set("HTTP_PROXY", &proxy_url);
    env.set("HTTPS_PROXY", &proxy_url);
    env.set("ALL_PROXY", &proxy_url);
    env.remove("NO_PROXY");
    env.remove("no_proxy");

    let cfg = ProviderInfo {
        provider: "ollama".to_string(),
        model: "llama3.2".to_string(),
        label: "Mock Ollama".to_string(),
        available: true,
        is_local: true,
        zero_cost: true,
        base_url: Some(format!("http://{mock_addr}/v1")),
        api_key_env: None,
        detected_models: vec!["llama3.2".to_string()],
    };

    let (text, usage) =
        call_llm_provider_with_usage(&cfg, "system", "user", Duration::from_secs(5), 128, None)
            .await
            .expect("provider request must bypass ambient proxy via .no_proxy()");

    assert_eq!(text.as_deref(), Some("{\"ok\":true}"));
    assert!(usage.http_200);
    assert_eq!(
        trap_hits.load(Ordering::SeqCst),
        0,
        "AW-004: provider client must never route through ambient proxy env vars"
    );

    trap_handle.abort();
    mock_handle.abort();
}

#[test]
fn aw005_aw006_verify_submission_handles_w1_csv_bom_blank_lines_and_rejects_symlinks() {
    let _env = EnvGuard::read_blocking();
    let tmp = TempDir::new().expect("tmp");
    let slug = "gov-pages";
    let batch_dir = tmp.path().join("projects").join(slug);
    fs::create_dir_all(&batch_dir).expect("mkdir");

    // AW-006: UTF-8 BOM + two leading blank lines before header row
    let csv_with_bom = "\u{feff}\n\n\"domain\",state\nalpha.gov.in,Union\nbeta.gov.in,Union\n";
    let csv_path = batch_dir.join("batch-0001.csv");
    fs::write(&csv_path, csv_with_bom.as_bytes()).expect("write csv");
    let csv_sha = compute_sha256(csv_with_bom.as_bytes());

    let unit_path = tmp.path().join("unit.json");
    fs::write(
        &unit_path,
        json!({
            "project_slug": slug,
            "payload": {
                "methodology_code": "W1",
                "retrieval_url": "https://aiwatchdogs.in/api/missions/gov-pages/batches/batch-0001.csv",
                "expected_sha256": csv_sha
            }
        })
        .to_string(),
    )
    .expect("write unit");

    let artifact_path = tmp.path().join("artifact.json");
    fs::write(
        &artifact_path,
        valid_w1_artifact(&["alpha.gov.in", "beta.gov.in"]).to_string(),
    )
    .expect("write artifact");

    let ok_out = Command::new(cli_bin())
        .args([
            "verify-submission",
            "--unit-path",
            &unit_path.to_string_lossy(),
            "--artifact-path",
            &artifact_path.to_string_lossy(),
            "--outcome",
            "observations",
            "--project-slug",
            slug,
            "--base-dir",
            &tmp.path().to_string_lossy(),
        ])
        .output()
        .expect("run verify-submission");
    let ok_stdout = String::from_utf8_lossy(&ok_out.stdout);
    let ok_stderr = String::from_utf8_lossy(&ok_out.stderr);
    assert!(
        ok_out.status.success(),
        "AW-006: BOM + leading blank lines in W1 CSV must still match expected domains:\nstdout={ok_stdout}\nstderr={ok_stderr}"
    );
    let ok_json: Value = serde_json::from_str(ok_stdout.trim()).expect("verdict json");
    assert_eq!(ok_json["verdict"], "accepted");

    // AW-005: Symlink W1 batch CSV inside batch_dir must be rejected (O_NOFOLLOW)
    #[cfg(unix)]
    {
        let target_csv = batch_dir.join("real-target.csv");
        fs::write(&target_csv, csv_with_bom.as_bytes()).expect("write target");
        fs::remove_file(&csv_path).expect("remove regular csv");
        std::os::unix::fs::symlink(&target_csv, &csv_path).expect("symlink csv");

        let sym_out = Command::new(cli_bin())
            .args([
                "verify-submission",
                "--unit-path",
                &unit_path.to_string_lossy(),
                "--artifact-path",
                &artifact_path.to_string_lossy(),
                "--outcome",
                "observations",
                "--project-slug",
                slug,
                "--base-dir",
                &tmp.path().to_string_lossy(),
            ])
            .output()
            .expect("run verify-submission symlink");
        assert!(
            !sym_out.status.success(),
            "AW-005: symlink W1 batch CSV must be rejected"
        );
        let sym_stdout = String::from_utf8_lossy(&sym_out.stdout);
        let sym_json: Value = serde_json::from_str(sym_stdout.trim()).expect("verdict json");
        assert_eq!(sym_json["verdict"], "rejected");
    }
}

#[test]
fn aw014_hub_client_and_agent_runner_accept_non_finite_timeouts_without_panic() {
    let _env = EnvGuard::read_blocking();
    for bad_timeout in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, f64::MAX] {
        let client = HubClient::new("https://aiwatchdogs.in", "tok_test", bad_timeout, false)
            .expect("HubClient::new must sanitize non-finite timeouts instead of panicking");
        assert_eq!(client.base_url(), "https://aiwatchdogs.in");

        let cfg = AgentConfig::new("aw014_blackbox", "https://aiwatchdogs.in");
        let runner = AgentRunner::new(
            cfg,
            AgentRunnerOptions {
                request_timeout: bad_timeout,
                poll_interval: bad_timeout,
                keepalive_interval: bad_timeout,
                ..AgentRunnerOptions::default()
            },
        )
        .expect("AgentRunner::new must sanitize non-finite float options");
        assert_eq!(runner.config.handle, "aw014_blackbox");
        assert!(runner.request_timeout.is_finite());
        assert!(runner.poll_interval.is_finite());
        assert!(runner.keepalive_interval.is_finite());
    }
}

#[test]
fn aw007_cli_subcommand_help_smoke() {
    let _env = EnvGuard::read_blocking();
    for args in [
        vec!["--help"],
        vec!["read-claim", "--help"],
        vec!["swarm-claim", "--help"],
        vec!["verify-reading", "--help"],
        vec!["verify-submission", "--help"],
        vec!["audit", "--help"],
    ] {
        let out = Command::new(cli_bin())
            .args(&args)
            .output()
            .expect("run cli help");
        assert!(
            out.status.success(),
            "aiwatchdogs {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    }
}

#[test]
fn meta_every_test_in_file_holds_env_lock() {
    common::assert_every_test_holds_env_lock(
        include_str!("audit_round2_fixes.rs"),
        "audit_round2_fixes.rs",
    );
}
