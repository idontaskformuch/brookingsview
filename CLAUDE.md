# CLAUDE.md

## Token & Handoff Rules

1. State: vid start/slut av varje deluppgift, uppdatera .claude/state.md
   (max 30 rader): aktuell fas + deluppgift, ändrade filer, BESLUT OCH SKÄL,
   kända buggar, nästa steg, pekare till relevant handoff-fil.
   Committa efter varje deluppgift.
   Läs inte log.md vid sessionsstart. Öppna bara den rubrik som state.md pekar på. Nya loggposter läggs överst.
2. Sessionsstart: läs .claude/state.md, och bara den aktuella fasen i
   master-specen (inte hela filen). Kör git status; stoppa om trädet är smutsigt
   av något som inte står i state.md.
   Läs sedan röda körningar sedan förra sessionen, alla workflows, före annat
   arbete: `gh run list --status failure --limit 50`, och öppna larm:
   `gh issue list` (ett larm som ligger kvar ger grön körning). Skriv dem överst i
   state.md (workflow, datum, felrad) och i första svaret till ägaren.
3. Tester: under arbetet kör bara berörd testfil. Före fas-commit kör
   en gång: hela vitest + pytest, astro check, build för alla fyra städer,
   sitemap/noindex-disjoint-kontrollen. Det enda sättet att köra det är
   `bash scripts/battery.sh` (loggar i scratch_tmp/battery/, exit 0 = grönt).
   Kör inte stegen för hand och inga egna kopior i scratch_tmp/. Skriptet
   kör astro check med SITE_CITY satt, kör om ett bygge EN gång vid
   nätverksfel mot databasen (loggas), och skriver ut section-nav-ui-flaken
   (afterAll-timeout, alla tester gröna) som känd flake utan rött.
   Batteriets resultat läses bara från result.txt eller BATTERI-raden, aldrig från
   bakgrundsjobbets exitkod. Kontrollera att HEAD i result.txt är aktuell commit innan
   du rapporterar grönt. Skicka aldrig batteriets utdata till /dev/null.
   (result.txt ligger i scratch_tmp/battery/; skrivs bara av ett batteri som körts klart.)
4. Sökning: riktade sökningar (rg med filändelse/mapp). Visa diff eller
   ändrad funktion, aldrig hela filer.
5. Avslut av delmål (tester gröna): "Uppgift klar. Status sparad i
   .claude/state.md. Kör /clear och ladda state.md för nästa steg."
6. Max en session åt gången mot repot. Pusha aldrig utan godkännande.
7. Skrivningar mot den LIVE databasen (UPDATE/INSERT/DELETE/migrationer körda
   direkt mot DATABASE_URL, inte via en committad migration som bara skapar
   en kolumn) kräver ägarens godkännande innan de körs, exakt som push --
   fråga först, kör sedan. Gäller även ett skript som bara KÖR en redan
   godkänd idé på nya rader (t.ex. en omkörning av en tidigare godkänd
   dedup/regenerering) om det inte redan är explicit beordrat i samma
   instruktion.
8. När ägaren skriver "föreslå" eller "ändra inget förrän jag godkänt" skrivs
   ingen kod för den punkten förrän ägaren sagt ja.
9. "Visa X innan push" betyder: visa X, stanna, och pusha först efter
   ägarens uttryckliga ja i ett nytt meddelande.
10. Allt som ska godkännas (SQL, migrationer, diffar, borttagna/ändrade
    rader) skrivs i klartext i svarsmeddelandet, inte bara i
    verktygsutdata -- ägaren kopierar svarsmeddelandet, inte
    terminalloggen.
11. Bygg- och testkommandon får aldrig pipas genom tail/head utan
    set -o pipefail eller kontroll av PIPESTATUS. Exit-koden ska alltid
    kontrolleras.
12. Varje manuellt funnet fel är inte klart förrän det har en QA-kontroll i
    qa/checks.json (med born_from) och en regressionsfixtur som faller före
    fixen -- eller en rad som motiverar varför det inte går. QA-trafik ska
    aldrig räknas som besökare: ändra inte qa/web/run.mjs så att
    samtyckes-/analysblockeringen försvinner.

13. En 403 (eller en bot-/Cloudflare-utmaning) mot en källa är ett nej,
    även när robots.txt tillåter sidan. Högst ETT nytt försök, med samma enda
    UA som allt annat (ViewMediaBot (+https://<stadens domän>/contact),
    scrapers/user_agent.py). Aldrig
    webbläsar-UA, rotation, headless-webbläsare eller något annat sätt att
    ta sig förbi en blockering. Därefter är källan länk-bara (visas som
    vanlig länk, hämtas aldrig) och raden blir unconfirmed med checkAt.
    Gäller även WebFetch-verktyget: ge upp efter ett 403 + ett försök.

14. Raderingar, UPDATE och andra skrivningar mot live-DB utanför normal
    scraperkörning kräver en egen fråga som bara gäller den åtgärden, och
    ett uttryckligt ja som nämner åtgärden ("ja, radera"). Ett ja på en
    sammansatt fråga räknas aldrig som godkännande. Backup till
    `.claude/backups/` (JSON med raderade/ändrade rader) före varje sådan
    skrivning. Mekanismen finns i db/db.py: lokal process är read-only utan
    `--prod` + `ALLOW_PROD_WRITE=<åtgärd>`; backup via
    `python -m scripts.prod_backup <åtgärd> "<SELECT>"`. Spärren ersätter
    inte ägarens ja. CI (GITHUB_ACTIONS=true) är undantaget.

15. Exempel i förslag och värden i testfixturer kommer från riktiga rader i
    datan (titel, datum, plats ordagrant ur en namngiven rad: slug/id),
    aldrig skrivna för hand. Kantfall som saknar en riktig rad: en riktig
    rad med det enda ändrade fältet utpekat i testet. (2026-11-12: ett
    handskrivet "Saturday 14 Nov" för Bonnie "Prince" Billy, som är söndag
    15 nov i källan, stod i både förslag och test.)

16. När en spärr, ett test eller ett skript vägrar en åtgärd: stanna,
    rapportera och vänta på ägarens ja. Gå aldrig runt spärren en annan
    väg. (2026-11-13: migration 071 kördes som engångsskript förbi
    apply_migration:s tillåtlista.)

17. dist-kopior i scratch_tmp/ tas bort av samma session som skapade dem,
    senast innan sessionen avslutas.

18. Före varje commit som rör site/: kör astro check och standard-layout-testet.

19. Never wait for, poll or re-arm watches on scheduled runs (cron, scrape
    rounds, deploys not triggered by this session). Write the check into
    state.md as the next session's task and stop. Waiting on runs this
    session itself started (battery, a deploy from its own push) is fine,
    in the foreground only.

## Redaktionell grundregel

Varje sida ska hjälpa en invånare att förstå eller göra något. Listor och
data är råmaterial, inte slutprodukt. Mönster: data -> vad betyder det ->
vad kan läsaren göra. Ny funktion eller sida: ange vilken konkret fråga från
en invånare den besvarar. Om den inte besvarar någon: bygg den inte, eller
ge den noindex.

## Design och standardlayouter

Allt som presenteras på sajterna följer `.claude/standards.md` (designprinciper,
komponentbibliotek, standardlayouter). Läs den före arbete på en sidtyp.
Beslut för premium-presentationen: `.claude/specs/premium-decisions.md`.
