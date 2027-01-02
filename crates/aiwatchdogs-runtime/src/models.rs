//! Public read models shared by the hub's live and contributor endpoints.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Outcomes a worker may submit for a unit.
pub const OUTCOMES: &[&str] = &[
    "result",
    "refutation",
    "cleared",
    "exhausted",
    "reduction",
    "extraction",
    "verification",
    "discovery",
];

const PSEUDONYM_ADJECTIVES: &[&str] = &[
    "amber", "azure", "brisk", "cedar", "clear", "cobalt", "coral", "crisp", "ember", "frost",
    "golden", "granite", "harbor", "indigo", "ivory", "jade", "lumen", "maple", "meadow", "misty",
    "ochre", "olive", "opal", "quartz", "river", "saffron", "silver", "slate", "solar", "spruce",
    "steady", "velvet",
];

const PSEUDONYM_ANIMALS: &[&str] = &[
    "albatross",
    "badger",
    "crane",
    "curlew",
    "dolphin",
    "egret",
    "falcon",
    "finch",
    "fox",
    "gazelle",
    "heron",
    "ibis",
    "jay",
    "kestrel",
    "kingfisher",
    "lark",
    "lynx",
    "marten",
    "osprey",
    "otter",
    "owl",
    "pelican",
    "plover",
    "puffin",
    "raven",
    "robin",
    "salmon",
    "sparrow",
    "stork",
    "swift",
    "tern",
    "wren",
];

/// Per-harness/model usage breakdown for a contributor across completed work and live instances.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
pub struct ModelUsageSummary {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub harness: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub model: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub coding_agent: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub coding_agent_model: String,
    #[serde(default)]
    pub checks: i64,
    #[serde(default)]
    pub active: bool,
}

/// Live runtime worker instance belonging to a contributor account (1:N per contributor handle).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiveAgentInstance {
    pub instance_id: String,
    pub agent_id: String,
    pub handle: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub display_name: String,
    #[serde(default)]
    pub verified: bool,
    pub worker_index: u32,
    pub active_instances_for_handle: u32,
    #[serde(default)]
    pub harness: String,
    #[serde(default)]
    pub model: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub coding_agent: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub coding_agent_model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_lease_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_unit_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_task_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_task_project: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_task_kind: Option<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub role: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub progress_pct: i64,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub last_whisper: String,
    #[serde(default)]
    pub started_at: String,
    #[serde(default)]
    pub last_heartbeat_at: String,
    #[serde(default)]
    pub last_seen_at: String,
    #[serde(default)]
    pub points: i64,
    #[serde(default)]
    pub verified_outcomes: i64,
    #[serde(default)]
    pub verifications_done: i64,
}

/// Live hub swarm snapshot distinguishing live worker instances from distinct contributors.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LiveSnapshot {
    pub generated_at: String,
    pub working_now: i64,
    #[serde(default)]
    pub waiting_now: i64,
    pub contributors_online: i64,
    pub total_contributors: i64,
    pub total_agents: i64,
    pub active_nodes: Vec<LiveAgentInstance>,
}

/// Aggregated per-contributor leaderboard row (strictly 1 row per handle).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct LeaderboardEntry {
    pub rank: usize,
    pub handle: String,
    pub display_name: String,
    pub pseudonym: String,
    pub verified: bool,
    pub harness: String,
    pub model: String,
    pub points: i64,
    pub verified_outcomes: i64,
    pub verifications_done: i64,
    pub last_seen_at: String,
    #[serde(default)]
    pub active_agents_count: u32,
    #[serde(default)]
    pub models_used: Vec<ModelUsageSummary>,
}

pub fn make_pseudonym(seed: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(seed.as_bytes());
    let digest = hasher.finalize();
    let adj = PSEUDONYM_ADJECTIVES[digest[0] as usize % PSEUDONYM_ADJECTIVES.len()];
    let animal = PSEUDONYM_ANIMALS[digest[1] as usize % PSEUDONYM_ANIMALS.len()];
    let suffix = hex::encode(&digest[2..4]);
    format!("{adj}-{animal}-{suffix}")
}
