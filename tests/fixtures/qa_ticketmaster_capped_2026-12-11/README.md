Query and raw count of each line are verbatim from the deploy logs of 11 Dec 2026 18:45 UTC ("[ticketmaster] fetched ... (N raw ...)"):
before.jsonl = Broomfield, run 48850626465 (two queries, 20 mi and 25 mi); glasgow.jsonl = Glasgow, run 48850626723;
moreno.jsonl = Moreno Valley, run 48850626536. total and lastStart were not logged before A1, hence null. capped follows
DEEP_PAGING_CAP (raw >= 1000), the rule site/src/lib/ticketmaster.ts applies when it writes the line.
