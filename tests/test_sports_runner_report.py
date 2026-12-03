"""sports/runner.py (owner 2026-12-03 (4)): C1 -- a source that is only skipped keeps the run green (red only for an error);
C3 -- the reason of a skip or an error is printed per source and written to the run summary, without query strings, token values or
whole response bodies.

Real values: glasgow sportspress_calendar:queens-park, sport_sources_health.last_skip_reason "robots.txt answered 202: skipped"
(2026-11-30); brookings_sd internal:sdsu-club-hockey's #24 warning text "the feed answered with an empty body"; the 30 Nov
glasgow-sports outcome (three ok, two skipped) that went red."""
from sports import runner

QP = "sportspress_calendar:queens-park"


def test_skipped_only_is_green_an_error_is_red_and_no_sources_stays_red():
    nov30 = {"sportmonks:scottish-premiership": "ok", QP: "skipped", "sportspress_calendar:queens-park-women": "skipped",
             "clanihc_fixtures:glasgow-clan": "ok", "gladiators_fixtures:gladiators-men": "ok", "gladiators_fixtures:gladiators-women": "ok"}
    assert runner.exit_code(nov30) == 0
    assert runner.exit_code({**nov30, "clanihc_fixtures:glasgow-clan": "error"}) == 1
    assert runner.exit_code({}) == 1


def test_safe_reason_drops_query_strings_and_token_values_and_cuts_long_text():
    assert runner.safe_reason("robots.txt answered 202: skipped") == "robots.txt answered 202: skipped"
    # only the token in the URL is added to a real kind of message (the Sportmonks adapter reads https://api.sportmonks.com/v3/...)
    got = runner.safe_reason("HTTPError: 500 for https://api.sportmonks.com/v3/football/fixtures/between/x/y?api_token=SECRET123&page=2")
    assert "SECRET123" not in got and "api_token" not in got and got.endswith("between/x/y?…")
    assert "abc" not in runner.safe_reason("RuntimeError: Authorization: abc rejected")
    body = "the feed answered with an empty body " + "<html>" * 400
    out = runner.safe_reason(body)
    assert len(out) == runner.REASON_LIMIT + 1 and out.endswith("…") and "\n" not in out


def test_skip_and_error_reasons_are_printed_and_kept_for_the_summary(capsys, tmp_path):
    notes: list = []
    runner._note(notes, QP, "skipped", "robots.txt answered 202: skipped")
    runner._note(notes, "internal:sdsu-club-hockey", "error", "RuntimeError: /events/ answered 500 (after one retry)")
    printed = capsys.readouterr().out
    assert f"[sports:{QP}] skipped: robots.txt answered 202: skipped" in printed
    summary = tmp_path / "summary.md"
    runner.write_summary("glasgow", {QP: "skipped", "sportmonks:scottish-premiership": "ok"}, notes, env={"GITHUB_STEP_SUMMARY": str(summary)})
    out = capsys.readouterr().out
    assert f"::warning title=sport source skipped::{QP}: skipped: robots.txt answered 202: skipped" in out
    assert "::error title=sport source error::internal:sdsu-club-hockey: error:" in out
    text = summary.read_text(encoding="utf-8")
    assert f"- {QP}: skipped: robots.txt answered 202: skipped" in text and "- sportmonks:scottish-premiership: ok" in text
