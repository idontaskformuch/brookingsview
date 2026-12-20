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
import time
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


def _kill_pid(pid: int) -> None:
    """Kill one process and its children, quietly if it is already gone (the Windows PID on Windows)."""
    if not alive(pid):
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True)
    else:
        try:
            os.kill(pid, 9)
        except OSError:
            pass
    end = time.time() + 10       # own loop, not wait_for: cleanup must not depend on a helper a test may replace
    while alive(pid) and time.time() < end:
        time.sleep(0.25)
    assert not alive(pid), f"process {pid} started by the test still runs"


def _kill_tree(proc: subprocess.Popen, lock: Path) -> None:
    """Stop the battery the way a caller does: TERM to its supervisor (first PID in the lock, an msys PID), whose trap kills the
    body's whole tree. taskkill /T on bash's Windows PID does not reach msys children, which keep the pipes open (2026-12-11, in
    the battery: communicate() hung 30 s). Then the Windows tree and the process itself; the pipes are closed, never waited on."""
    if proc.poll() is None and lock.exists() and lock.read_text().split():
        bash(f"kill -TERM {lock.read_text().split()[0]} 2>/dev/null")
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            pass
    if proc.poll() is None:
        _kill_pid(proc.pid)
        proc.kill()
    try:
        proc.communicate(timeout=20)
    except (subprocess.TimeoutExpired, ValueError):
        for pipe in (proc.stdout, proc.stderr):
            if pipe:
                pipe.close()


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
        # Everything this test started dies here, also when an assertion above failed (2026-12-11: a run that failed under load
        # left the body's node running; proc.kill() alone ends bash, not its children on Windows).
        # The node first, then the battery's tree; the second runs even if the first raises.
        try:
            if pidfile.exists() and pidfile.read_text().strip():
                _kill_pid(int(pidfile.read_text()))
        finally:
            _kill_tree(proc, lock)


def test_a_failing_aborted_battery_test_still_kills_the_node_it_started(tmp_path, monkeypatch):
    """2026-12-11: the aborted-battery test, failing under load after its body's node had started, left that node running (the
    finally only killed bash). Here the lock check fails on purpose; the test must fail AND leave no process it started."""
    import tests.test_battery_result as me
    real, calls = me.wait_for, []

    def lock_check_fails(cond, seconds=20):
        calls.append(1)
        return False if len(calls) == 2 else real(cond, seconds)

    monkeypatch.setattr(me, "wait_for", lock_check_fails)
    with pytest.raises(AssertionError, match="the lock never got the body's PID"):
        me.test_an_aborted_battery_leaves_no_result_txt(tmp_path)
    node_pid = int((tmp_path / "node.pid").read_text())
    assert not alive(node_pid), f"node {node_pid} started by the failed test still runs"
    assert wait_for(lambda: not (tmp_path / "b.lock").exists(), 10), "the battery's lock is still held: its supervisor lives"


def test_step_counts_match_the_steps_in_the_script():
    """FIXED_STEPS and TOWN_STEPS must equal the step calls in battery_body, or a full green run would read as steps missing."""
    text = SCRIPT.read_text(encoding="utf-8")
    body = text[text.index("battery_body() {"):text.index('echo "battery slut')]
    before, loop = body.split("for t in $TOWNS; do", 1)
    calls = lambda s: [l for l in s.splitlines() if re.search(r'(^|;\s*)step [\w"$(]', l.strip()) and not l.strip().startswith("#")]
    loop_calls = [l for l in calls(loop) if "snapshot" not in l]
    assert int(re.search(r"^FIXED_STEPS=(\d+)", text, re.M).group(1)) == len(calls(before))
    assert int(re.search(r"^TOWN_STEPS=(\d+)", text, re.M).group(1)) == len(loop_calls)


def test_battery_runs_every_deploy_build_check_per_town():
    # QA build.battery-runs-verify-dist (owner 20 Dec 2026): chicago-deploy 50592507949 stopped on portal-credit after a green battery,
    # because the battery ran a hand-picked subset of scripts/verify_dist.sh. Now it runs verify_dist.sh itself for every town, with the
    # Ticketmaster horizon file the deploy's build_verify.sh sets.
    src = (Path(__file__).resolve().parent.parent / "scripts" / "battery.sh").read_text(encoding="utf-8")
    body = src[src.index("for t in $TOWNS; do"):]
    assert 'bash ../scripts/verify_dist.sh "$t" dist' in body
    assert 'step "verify-dist $t" $rc' in body
    assert 'export TM_HORIZON_FILE="$LOG/tm-horizon-$t.jsonl"' in body
