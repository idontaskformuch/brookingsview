"""scripts/battery.sh result.txt (owner 2026-12-11): the battery's only result is <log>/result.txt (or the BATTERI line), never a
background job's exit code.

Born from 2026-12-10: bc9751be was reported green because `battery.sh > /dev/null 2>&1; echo "battery exit $?"` made the job's
exit code 0 (the echo's) while the battery was red on content-first in all four towns. Now the supervisor removes result.txt
before the body starts and writes it only when the body has ended by itself; an aborted battery leaves none. GRÖNT needs exit 0,
no failed step and every step run. Before the fix there was no result.txt at all and these fail.

Same guard as tests/test_battery_lock.py: BATTERY_BODY and BATTERY_LOCK must be honoured, or a test would start a real battery."""
import os
import re
import subprocess
from pathlib import Path

import pytest

from tests.test_battery_lock import ROOT, ROOT_UP, LONG_NODE_JS, alive, bash, wait_for

SCRIPT = ROOT / "scripts" / "battery.sh"


@pytest.fixture(autouse=True)
def _never_start_a_real_battery():
    script = SCRIPT.read_text(encoding="utf-8")
    assert '"$BATTERY_BODY"' in script and "BATTERY_LOCK:-" in script, \
        "battery.sh no longer honours BATTERY_BODY/BATTERY_LOCK; refusing to start it from a test (it would run itself recursively)"


def env(tmp_path: Path, body: str, total: int) -> dict:
    return {**os.environ, "BATTERY_LOCK": (tmp_path / "b.lock").as_posix(), "BATTERY_BODY": body,
            "BATTERY_TOTAL_STEPS": str(total)}


def run(tmp_path: Path, body: str, total: int = 2) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", "scripts/battery.sh", (tmp_path / "log").as_posix()], cwd=ROOT_UP,
                          env=env(tmp_path, body, total), capture_output=True, text=True, encoding="utf-8", timeout=60)


def result(tmp_path: Path) -> dict:
    lines = (tmp_path / "log" / "result.txt").read_text(encoding="utf-8").splitlines()
    return dict(line.split(": ", 1) for line in lines)


def steps(*rows: tuple[str, int]) -> str:
    """A body that records steps the way step() does (name TAB exit in $BATTERY_STEPS)."""
    return "; ".join(f"printf '%s\\t%s\\n' '{n}' {c} >> \"$BATTERY_STEPS\"" for n, c in rows)


def head() -> str:
    return subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT_UP, capture_output=True, text=True).stdout.strip()


def test_all_steps_green_writes_gront_with_head(tmp_path):
    r = run(tmp_path, steps(("pytest", 0), ("vitest", 0)))
    assert r.returncode == 0, (r.stdout, r.stderr)
    res = result(tmp_path)
    assert res["status"] == "GRÖNT" and res["fallerade"] == "inga" and res["steg"] == "2 av 2"
    assert res["head"] == head() and res["träd vid start"] in ("rent", "smutsigt") and res["klar"]


def test_a_failed_step_is_rott_and_named(tmp_path):
    run(tmp_path, steps(("pytest", 0), ("content-first glasgow", 1)) + "; exit 1")
    res = result(tmp_path)
    assert res["status"] == "RÖTT" and res["fallerade"] == "content-first glasgow" and res["exit"] == "1"


def test_steps_not_run_is_rott_even_with_exit_0(tmp_path):
    """The 2026-12-10 shape: exit 0 is not green unless every step ran."""
    r = run(tmp_path, steps(("pytest", 0)), total=85)
    assert r.returncode == 0
    res = result(tmp_path)
    assert res["status"] == "RÖTT" and res["steg"] == "1 av 85"


def test_an_aborted_battery_leaves_no_result_txt(tmp_path):
    """A result.txt from an earlier green run is removed at start; a battery stopped mid-run writes none."""
    log = tmp_path / "log"
    log.mkdir()
    (log / "result.txt").write_text("status: GRÖNT\n", encoding="utf-8")
    pidfile, script = tmp_path / "node.pid", tmp_path / "long.js"
    script.write_text(LONG_NODE_JS, encoding="utf-8")
    body = steps(("pytest", 0)) + f"; node {script.as_posix()} {pidfile.as_posix()}; echo after-node"
    proc = subprocess.Popen(["bash", "scripts/battery.sh", log.as_posix()], cwd=ROOT_UP, env=env(tmp_path, body, 2),
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    lock = tmp_path / "b.lock"
    try:
        assert wait_for(lambda: pidfile.exists() and pidfile.read_text().strip() != ""), "the body's node never started"
        assert wait_for(lambda: lock.exists() and len(lock.read_text().split()) >= 2), "the lock never got the body's PID"
        assert not (log / "result.txt").exists(), "the earlier result.txt was not removed at start"
        node_pid = int(pidfile.read_text())
        bash(f"kill -TERM {lock.read_text().split()[0]}")
        out, err = proc.communicate(timeout=30)
        assert proc.returncode == 143 and "AVBRUTET" in err, (out, err)
        assert wait_for(lambda: not alive(node_pid), 10)
        assert not (log / "result.txt").exists() and not (log / "result.txt.tmp").exists()
    finally:
        if proc.poll() is None:
            proc.kill()


def test_step_counts_match_the_steps_in_the_script():
    """FIXED_STEPS and TOWN_STEPS must equal the step calls in battery_body, or a full green run would read as steps missing."""
    text = SCRIPT.read_text(encoding="utf-8")
    body = text[text.index("battery_body() {"):text.index('echo "battery slut')]
    before, loop = body.split("for t in $TOWNS; do", 1)
    calls = lambda s: [l for l in s.splitlines() if re.search(r'(^|;\s*)step [\w"$(]', l.strip()) and not l.strip().startswith("#")]
    loop_calls = [l for l in calls(loop) if "snapshot" not in l]
    assert int(re.search(r"^FIXED_STEPS=(\d+)", text, re.M).group(1)) == len(calls(before))
    assert int(re.search(r"^TOWN_STEPS=(\d+)", text, re.M).group(1)) == len(loop_calls)
