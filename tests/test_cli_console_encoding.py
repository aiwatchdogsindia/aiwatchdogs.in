"""Console encoding tests for the CLI entrypoint."""

from __future__ import annotations

import io
import sys

import pytest

from aiwatchdogs.cli.main import ensure_utf8_streams


def test_ensure_utf8_streams_reconfigures_cp1252_stdout(monkeypatch: pytest.MonkeyPatch) -> None:
    buffer = io.BytesIO()
    stream = io.TextIOWrapper(buffer, encoding="cp1252")
    monkeypatch.setattr(sys, "stdout", stream)

    ensure_utf8_streams()

    assert stream.encoding is not None
    assert stream.encoding.replace("-", "").lower() == "utf8"
    stream.write("₹")
    stream.flush()
    assert buffer.getvalue().decode("utf-8") == "₹"


def test_importing_cli_does_not_reconfigure_streams() -> None:
    import subprocess

    code = (
        "import io, sys\n"
        "buf = io.BytesIO()\n"
        "sys.stdout = io.TextIOWrapper(buf, encoding='cp1252')\n"
        "import aiwatchdogs.cli.main\n"
        "sys.stderr.write(sys.stdout.encoding)\n"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stderr.strip() == "cp1252"


def test_cli_command_reconfigures_streams(monkeypatch: pytest.MonkeyPatch) -> None:
    from typer.testing import CliRunner

    from aiwatchdogs.cli import main as cli_main

    calls: list[bool] = []
    monkeypatch.setattr(cli_main, "ensure_utf8_streams", lambda: calls.append(True))
    CliRunner().invoke(cli_main.app, ["status", "--help"])
    assert calls
