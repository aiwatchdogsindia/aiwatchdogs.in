"""Exercise the smoke check's failure paths without a Docker daemon."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "ci-smoke-container.sh"

MOCK_COMMANDS = """
docker() {
    echo "$*" >> "$CALLS"
    case "$1" in
        create) echo fixture-id ;;
        start) if [[ $SCENARIO == start-error ]]; then return 17; fi ;;
        inspect)
            if [[ $3 == '{{.State.Running}}' ]]; then
                if [[ $SCENARIO == timeout ]]; then echo true; else echo false; fi
            else
                echo fixture-state
            fi ;;
        logs) echo fixture-log ;;
        rm) return 42 ;;
    esac
}
curl() { return 7; }
sleep() { SECONDS=$((SECONDS + 360)); }
"""


class ContainerSmokeTests(unittest.TestCase):
    def test_failure_keeps_status_and_captures_evidence_before_removal(self) -> None:
        for scenario, status, message in (
            ("start-error", 17, "Docker state"),
            ("stopped", 1, "stopped before"),
            ("timeout", 1, "within the startup window"),
        ):
            with self.subTest(scenario=scenario), tempfile.TemporaryDirectory() as tmp:
                mocks = Path(tmp) / "mocks.sh"
                calls = Path(tmp) / "docker-calls"
                mocks.write_text(MOCK_COMMANDS)
                result = subprocess.run(
                    ["bash", str(SCRIPT), "fixture", "18002:8000", "/health", "fixture-image"],
                    env={
                        **os.environ,
                        "BASH_ENV": str(mocks),
                        "CALLS": str(calls),
                        "SCENARIO": scenario,
                    },
                    capture_output=True,
                    text=True,
                    timeout=5,
                )
                self.assertEqual(result.returncode, status, result.stderr)
                self.assertIn(message, result.stdout + result.stderr)
                self.assertIn("fixture-state", result.stdout)
                self.assertIn("fixture-log", result.stdout)
                self.assertEqual(
                    calls.read_text().splitlines()[-3:],
                    [
                        "inspect --format {{json .State}} fixture-id",
                        "logs --timestamps fixture-id",
                        "rm -fv fixture-id",
                    ],
                )
