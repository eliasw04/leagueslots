# LeagueSlots

Position und Champion rollen, das Spiel gewinnen, Punkte sammeln. LeagueSlots prüft jede Challenge automatisch anhand der
offiziellen Riot-Match-Daten, färbt Champions in der Sammlung ein (Gold für geschaffte Fun Builds) und führt eine
Rangliste. Der Spielautomat ist nur eine Metapher für den Zufallsgenerator: Es gibt keine Einsätze, kein Echtgeld und
keine käuflichen Spins.

- **Spielen**: Solo oder Team (Duo, Trio, Squad, Full Team), Raum per Einladungslink, Gold-Spin-Zähler oben rechts
- **Sammlung**: alle Champions (neue kommen automatisch über Data Dragon dazu), grau → farbig → Gold
- **Rangliste**: nur verbundene Spieler, die zugestimmt haben; Punkte ausschließlich aus verifizierten Matches.
  Monatliche Saison (Kalendermonat, Europe/Berlin) oder Gesamt, für alle oder nur mit Freunden
- **Abzeichen**: 12 Stück (z. B. Erster Sieg, Goldrausch, Allrounder, Sammler I–III, Saison-Podium), berechnet aus
  verifizierten Matches, gesperrte zeigen den Fortschritt
- **Freunde**: Anfrage per Riot-ID oder Profil, erst nach Annahme in der Freundes-Rangliste
- **Roll-Verlauf**: die letzten 20 Rolls mit Builds, nur im Browser gespeichert
- **Admin-Seite** `/admin`: Pools, Fun Builds und eigene Standard-Builds ohne Code pflegen, wöchentlicher
  automatischer Patch-Check
- 7 Sprachen (DE, EN, ES, FR, ZH, JA, KO), Champion-, Item-, Runen- und Zaubernamen kommen lokalisiert von Riot

---

## Was schon fertig ist und was du noch tun musst

| Bereich | Stand |
|---|---|
| Rollen, Animationen, Sounds, Solo/Team, Räume | fertig, ohne Account nutzbar |
| Challenges, Match-Prüfung, Fun-Build-Prüfung, Punkte, Anti-Cheat | fertig und getestet (automatische Tests) |
| Sammlung, Rangliste, Profile, Datenschutz-Einstellungen, Datenexport, Account löschen | fertig |
| **Riot-Anmeldung (RSO)** | Code fertig. **Braucht Riots Produktionsfreigabe + RSO-Zugang** (siehe unten). Bis dahin zeigt die Seite ehrlich „noch nicht freigeschaltet“. |
| **Automatisches Match-Tracking** | Code fertig. **Braucht einen Riot-API-Key.** |
| **Datenbank** | Code fertig. **Braucht eine PostgreSQL-Datenbank** (z. B. Neon, kostenlos). |
| **Domain leagueslots.gg** | Bei der letzten Prüfung gab es keinen DNS-Eintrag, sie war also wahrscheinlich noch frei. **Beim Registrar prüfen und kaufen.** |
| Betreiberangaben für die Datenschutzseite | `OPERATOR_CONTACT` setzen (Name, Anschrift, E-Mail) |

---

## Lokal starten

Voraussetzung: Node.js 22 oder neuer.

```bash
npm install
cp .env.example .env.local     # Werte optional, lokal läuft alles ohne
npm run dev                    # http://localhost:3000
npm test                       # 125 Tests, laufen offline
```

Ohne `DATABASE_URL` nutzt die Entwicklungsumgebung eine eingebettete Datenbank in `.data/pglite`.

**Entwicklungs-Login:** Solange kein RSO konfiguriert ist, bietet die lokale Seite (oben links mit **DEV** markiert)
eine Test-Anmeldung per Riot-ID an. Solche Accounts sind als **Testdaten** markiert und erscheinen im Live-Betrieb nie.
Unter der aktiven Challenge kannst du dann ein Match simulieren (Sieg mit Fun Build, Sieg mit Standard-Build,
Niederlage). Der Simulator läuft durch genau dieselbe Prüfung wie echte Matches und ist im Live-Betrieb abgeschaltet.

Mit einem Riot-Development-Key (`RIOT_API_KEY`) verknüpft der Entwicklungs-Login deine echte PUUID. Dann kannst du
lokal ein echtes Spiel spielen und das automatische Tracking ausprobieren.

`npm run seed:dev` legt vier klar benannte Testspieler an, damit Rangliste und Sammlung lokal gefüllt aussehen. Das
Skript verweigert den Start im Live-Betrieb und gegen entfernte Datenbanken.

---

## Projektstruktur

```
api/router.js        Einzige Serverless-Funktion, alle /api/*-Routen (Vercel-Hobby-Limit)
lib/                 Server: Konfiguration, DB, Riot-API, RSO, Spins, Challenges, Prüfung, Rangliste, Räume
  verify.js          Match- und Fun-Build-Prüfung (reine Funktionen, vollständig getestet)
  challenges.js      Challenge-Lebenszyklus, Abgleich mit Riot, Punktebuchung
  schema.sql         Datenbankschema (wird beim Start automatisch angewendet)
data/pools.json      Welche Champions auf welcher Position gerollt werden
data/funbuilds.json  Fun Builds: kuratierte Builds + Themen für alle anderen Champions
public/              Frontend (ohne Build-Schritt): index.html, css/, js/, assets/ (Logo, Icons, Schriften)
scripts/             dev-server, migrate, validate-data, seed-dev
test/                Tests + verkleinerte Riot-Daten (Patch 16.23.1) für Offline-Tests
```

---

## 1. Riot Developer Portal

1. Auf <https://developer.riotgames.com> mit deinem Riot-Account anmelden. Du bekommst sofort einen
   **Development Key** (läuft alle 24 Stunden ab, niedrige Limits). Damit kannst du lokal testen.
2. **Register Product → Production API Key** beantragen. Angaben:
   - Name: LeagueSlots, URL: `https://leagueslots.gg`
   - Beschreibung: Zufallsgenerator für Position und Champion, Challenges werden über Match-V5 und Timeline-V5
     geprüft, Punkte und Sammlung, Rangliste nur mit Zustimmung.
   - Schreib ausdrücklich dazu: **keine Einsätze, keine Echtgeldgewinne, keine käuflichen Spins, keine Wetten auf
     Spielausgänge.** Der Spielautomat ist nur Optik. Riot prüft Produkte mit Glücksspiel-Anmutung genau.
   - Der Name enthält „League“. Riot untersagt, die eigenen Marken irreführend im Produktnamen zu verwenden. Falls
     Riot das anmerkt, musst du den Namen eventuell anpassen.
   - Datenschutz-URL: `https://leagueslots.gg/privacy`
3. **Riot Sign On (RSO)** separat anfragen (nur für Produktions-Apps). Redirect-URI:
   `https://leagueslots.gg/api/auth/callback`, Scopes: `openid cpid`.
   Danach `RSO_CLIENT_ID` und `RSO_CLIENT_SECRET` setzen. LeagueSlots sieht nie ein Riot-Passwort. Riots Tokens
   werden nur einmal zum Auslesen der Riot-ID benutzt und danach verworfen.

Genutzte APIs: Account-V1 (inkl. `accounts/me` und `region/by-game`), Summoner-V4 (Profilsymbol), Match-V5 (IDs,
Match, Timeline), Data Dragon (Champions, Items, Runen, Beschwörerzauber, Bilder).

## 2. Datenbank

Eine kostenlose PostgreSQL-Datenbank reicht, z. B. **Neon** (<https://neon.tech>), **Supabase** oder Vercel Postgres
(Marketplace). Den Connection-String als `DATABASE_URL` setzen (mit `?sslmode=require`). Bei Neon kannst du die
angezeigte `.env` (mit `DATABASE_URL` und `DATABASE_URL_POOLED`) direkt in Vercel einfügen; die Pooled-Verbindung wird
dann automatisch bevorzugt. Das Schema wird beim ersten Aufruf automatisch angelegt; alternativ `npm run migrate`.
Spätere Erweiterungen (`lib/schema-2.sql`, `lib/schema-3.sql` …) werden genauso beim ersten Aufruf nach einem Update
eingespielt; sie fügen nur hinzu und lassen vorhandene Daten unberührt.

Die Serverfunktion läuft in Frankfurt (`"regions": ["fra1"]` in `vercel.json`), passend zur Neon-Region
`eu-central-1`. Liegt die Datenbank woanders, die Region in `vercel.json` anpassen.

## 3. Veröffentlichen auf Vercel

1. Projekt in ein GitHub-Repository legen und auf <https://vercel.com> importieren (Framework Preset: **Other**,
   keine Build-Einstellungen nötig; `vercel.json` regelt alles).
2. Unter **Settings → Environment Variables** setzen:

| Variable | Wert |
|---|---|
| `APP_ENV` | `production` |
| `PUBLIC_BASE_URL` | `https://leagueslots.gg` |
| `SESSION_SECRET` | Zufallswert, mind. 32 Zeichen (`openssl rand -base64 48`) |
| `DATABASE_URL` | Connection-String der Datenbank |
| `RIOT_API_KEY` | Production Key |
| `RSO_CLIENT_ID`, `RSO_CLIENT_SECRET` | nach RSO-Freigabe |
| `CRON_SECRET` | Zufallswert (schützt den Hintergrund-Abgleich) |
| `OPERATOR_CONTACT` | Name, Anschrift, E-Mail (Zeilenumbruch als `\n`) |
| `ADMIN_PASSWORD` | Passwort für `/admin`, mind. 12 Zeichen, als **Secret** anlegen |
| `PATCH_WEBHOOK_URL` | optional: Discord-Webhook, der das Ergebnis des wöchentlichen Patch-Checks bekommt |

3. **Domain**: leagueslots.gg bei einem Registrar kaufen, der .gg anbietet. Dann in Vercel unter **Settings → Domains**
   hinzufügen und die angezeigten DNS-Einträge beim Registrar eintragen.
   Dann auch die Adresse in `public/sitemap.xml` und `public/robots.txt` umstellen: Beide nennen die Seite fest als
   `https://leagueslots.vercel.app`.

### Automatischer Match-Abgleich

- Beim Öffnen der Seite, minütlich während eine Challenge offen ist, und per **„Jetzt prüfen“** wird sofort abgeglichen.
- Zusätzlich gibt es einen Hintergrund-Abgleich für alle offenen Challenges: `GET /api/cron/sync`.
  Auf dem kostenlosen Vercel-Hobby-Plan laufen Cronjobs nur **einmal täglich** (ist in `vercel.json` eingetragen).
  Für häufigeren Abgleich (z. B. alle 10 Minuten) entweder Vercel Pro (Schedule in `vercel.json` auf `*/10 * * * *`
  ändern) oder einen externen Dienst wie cron-job.org die URL mit dem Header
  `Authorization: Bearer <CRON_SECRET>` aufrufen lassen.
- Riot veröffentlicht Match-Daten manchmal verzögert. Die Challenge steht dann auf „Match wird geprüft“ und wird
  automatisch erneut versucht. Rate-Limits (429) werden mit `Retry-After` abgefangen.

---

## Regeln (serverseitig erzwungen)

**Punkte:** Normal Spin gewonnen +50, Gold Spin mit erfülltem Fun Build +200 (insgesamt, nicht zusätzlich +50).
Niederlage oder nicht erfüllte Challenge: 0. Jede Vergabe ist als Buchung in `point_events` protokolliert.

**Gold Spin nur einmal pro Fun Build:** Ein Fun Build, mit dem ein Spieler einen Gold Spin geschafft hat, kommt für
diesen Champion bei ihm nicht noch einmal. Hat der Champion einen weiteren Fun Build, kommt er als Gold Spin nur noch
mit diesem; gibt es keinen weiteren, kommt er bei diesem Spieler gar nicht mehr als Gold Spin (als Normal Spin
weiterhin). Die Gold-Chance bleibt unverändert: Ob ein Roll gold ist, wird wie bisher gewürfelt; ist er es, wird der
Champion unter denen gezogen, die für den Spieler noch einen offenen Fun Build haben (das gilt auch für die Champions
der „2nd Role“ und für verknüpfte Mitglieder in Team-Räumen). „Derselbe Build“ heißt: gleicher Name – ein
umbenannter oder neu hinterlegter Build zählt als neuer. Erst wenn ein Spieler auf einer Rolle alle Fun Builds
geschafft hat, kann dort wieder ein schon geschaffter kommen, damit Gold nicht verschwindet. Gäste ohne Konto sind
davon nicht betroffen. In der Sammlung zeigt das Gold-Abzeichen ab dem zweiten geschafften Gold Spin die Anzahl
(★ 2), und die Champion-Details nennen, wie viele seiner Fun Builds geschafft sind (z. B. 1 / 2).

**Anti-Manipulation**
- Gerollt wird nur auf dem Server (kryptografischer Zufall). Der Browser animiert nur das Ergebnis.
- Pro Spieler genau eine wertbare Challenge gleichzeitig (eindeutiger Datenbank-Index). Weitere Spins sind Übungs-Spins.
- Aufgeben pausiert wertbare Spins 10 Minuten. So kann man nicht so lange neu rollen, bis ein Lieblingschampion kommt.
  Aufgeben und ein gleichzeitig abgeschickter Roll werden nacheinander verarbeitet (die Zeile des Spielers ist so
  lange gesperrt), die Pause lässt sich also nicht überholen. Ein schon gespieltes Spiel entscheidet zuerst: eine
  Niederlage bleibt eine Niederlage und kann nicht nachträglich aufgegeben werden. Dafür prüft das Aufgeben die
  Spiele immer selbst (ohne Drosselung); antwortet Riot nicht oder ist ein gespieltes Spiel bei Riot noch nicht
  veröffentlicht, wird das Aufgeben abgelehnt („versuch es gleich nochmal“).
- Nur Spiele, die **nach** dem Spin begonnen haben, zählen; Challenges laufen nach 24 Stunden ab. Ein Spiel, das
  innerhalb der 24 Stunden begonnen hat, zählt auch dann, wenn es erst danach endet oder geprüft wird. Riot listet ein
  Spiel erst, wenn es vorbei ist: nach Ablauf wartet die Challenge deshalb noch 90 Minuten (`RULES.expiryGraceMinutes`)
  auf ein laufendes Spiel und wird erst geschlossen, nachdem ihre Spiele danach noch einmal angesehen wurden
  (spätestens sechs Stunden nach Ablauf). In dieser Zeit kann der Spieler sie mit „Beenden“ sofort schließen, ohne
  Pause.
- Punkte zählen für die Saison (den Monat), in der das Spiel begonnen hat, nicht für den Monat der Prüfung.
- Riot-Abfragen für eine Seite (auch das Stream-Overlay) geben nach 4 Sekunden auf und warten keine Überlastung (429)
  ab; alle Abfragen einer Anfrage teilen sich 12 Sekunden. Die nächste Abfrage der Seite versucht es wieder. Der
  tägliche Cron darf etwas warten, hat aber ein Zeitlimit und räumt zuerst auf.
- Riot-IDs können sich ändern: Der Name wird bei der Anmeldung und höchstens einmal täglich bei der Prüfung über die
  PUUID neu abgefragt. Übernimmt jemand eine frei gewordene Riot-ID, wird der frühere Inhaber nach seinem neuen Namen
  gefragt; Profile und Freundschaftsanfragen gehen immer an den, für den Riot den Namen zuletzt bestätigt hat.
- Das erste Spiel mit dem Champion entscheidet. Hat Riot ein älteres Spiel noch nicht veröffentlicht, wartet die
  Prüfung darauf (höchstens 30 Minuten), statt ein neueres Spiel vorzuziehen.
- Jedes Match zählt pro Spieler höchstens einmal (eindeutige Indizes auf Challenge und Punktebuchung).
- Gewertet werden nur Summoner's-Rift-Warteschlangen (Normal Draft/Blind, Ranked Solo/Duo und Flex, Swiftplay,
  Quickplay; anpassbar über `ALLOWED_QUEUES`). Remakes (unter 5 Minuten oder frühe Aufgabe) werden ignoriert, die
  Challenge bleibt dann offen.
- Im Team bekommt jedes verbundene Mitglied seine eigene Challenge und wird einzeln geprüft.

**2nd Role (Solo; standardmäßig an, abschaltbar über den Schalter „2nd Role" über der Bühne; im Code „Plan B").** In
der Championauswahl bekommt man nicht immer die erste Rolle, und ein Champion kann gebannt oder vergeben sein. Ein
Solo-Roll bringt deshalb zusätzlich mit:
- **2nd Role:** eine Zweitrolle mit eigenem Champion. Sie stammt aus den gewählten Rollen; ist nur eine Rolle gewählt,
  aus allen übrigen.
- **Ersatz:** je ein weiterer Champion für die erste und für die zweite Rolle.

Alle vier Champions sind verschieden und werden wie der Roll selbst auf dem Server gezogen (`rollPlan` in
`lib/spin.js`). Die Challenge speichert sie (`challenges.alts`). Gewertet wird das erste Spiel mit einem der Champions:
- Champion der ersten Rolle auf der ersten Rolle, oder der Champion der 2nd Role auf der Zweitrolle: zählt wie bisher.
- Ein Ersatz zählt nur, wenn der Champion davor in diesem Spiel **gebannt** war (von einem der Teams) oder **vergeben**
  (ein Mitspieler spielt ihn; ein Gegner nur in Warteschlangen mit Draft: 400, 420, 440). Geprüft wird das an den
  Match-Daten (`unavailable` in `lib/verify.js`). Ein Ersatz, der gespielt wird, obwohl der Champion frei war, wird wie
  ein Spiel mit irgendeinem anderen Champion ignoriert; die Challenge bleibt offen.
- Die Punkte hängen nur von der Art des Spins ab (+50 / +200). Ein Gold Spin ist für alle vier Champions gold: jeder
  hat seinen eigenen Fun Build, und geprüft wird der Build des Champions, der gespielt wurde.
- Wurde über die 2nd Role oder einen Ersatz gewertet, trägt die Challenge danach den gespielten Champion (Sammlung, Verlauf
  und Rangliste nennen also den Champion, mit dem gewonnen wurde); der Prüfbericht sagt, warum er zählte.

**2nd Role im Duo.** Im Team-Modus gibt es den Schalter für zwei Spieler (Duo), auf einem Gerät und in Räumen
(dort entscheidet der Host). Jeder der beiden bekommt eine Zweitrolle mit Champion und je einen Ersatz; die vier
Rollen sind verschieden, sodass sich die beiden nie in die Quere kommen, egal wer welche seiner Rollen bekommt, und
alle acht Champions sind verschieden (`rollTeamPlans` in `lib/spin.js`). Ab drei Spielern gibt es dafür nicht genug
Rollen. Gewertet wird je Spieler nach denselben Regeln wie im Solo.

**Nur Rolle (Schalter „Nur Rolle", Solo und jeder Team-Modus).** Der Roll lost dann nur Rollen aus, ohne Champion.
Auch das würfelt der Server; im Verlauf steht so ein Roll nicht.

**Punkte für „Nur Rolle" (Rollen-Challenge).** Für einen verbundenen Spieler ist ein Solo-Roll dieser Art (und im
Raum seine Rolle) eine kleine Challenge: **+25 Punkte** für einen Sieg auf der gerollten Rolle, 0 für eine Niederlage
(`RULES.points.role`). Die Punkte zählen in derselben Rangliste wie alle anderen. Regeln:
- **Welches Spiel zählt:** das erste gewertete Spiel nach dem Roll, in dem der Spieler die gerollte Rolle gespielt
  hat (mit 2nd Role: eine der beiden). Sieg = geschafft, Niederlage = vorbei. Spiele auf einer anderen Rolle werden
  übergangen, so wie bei den anderen Challenges Spiele mit einem anderen Champion. Der Champion ist frei.
- **Nur aus allen fünf Rollen** (`RULES.roleOnlyMinRoles`): Wer die Rollen-Auswahl einschränkt, bekommt einen
  Übungs-Roll. Sonst könnte man eine einzige Rolle wählen und für jeden Sieg auf der Hauptrolle Punkte abholen.
- Sonst wie jede Challenge: nur eine offene zur selben Zeit, 24 Stunden Frist, Aufgeben mit Pause, dieselben
  Warteschlangen, kein Remake, das Spiel muss nach dem Roll begonnen haben.
- Kein Champion heißt: nichts für die Sammlung und kein Gold. Für die Abzeichen zählen nur die Punkte (kein Sieg,
  keine Rolle, keine Serie).
- **Woher die Rolle kommt:** Riot nennt nicht die Rolle aus der Champion-Auswahl, sondern berechnet sie aus dem
  Spielverlauf (`teamPosition`, sonst `individualPosition`). Wer mit einem Mitspieler die Lane tauscht, hat für Riot
  die getauschte Rolle gespielt. Fehlt die Angabe, wird das Spiel übergangen (weder Sieg noch Niederlage).
- Bekannte Grenze: Wer erst in der Champion-Auswahl rollt, trifft die Rolle, die er ohnehin spielt, in einem von fünf
  Fällen (mit 2nd Role in zwei von fünf). Riots Daten sagen nicht, wann die Champion-Auswahl begann; verhindern lässt
  sich das damit nicht. Ehrlich gespielt (erst rollen, dann die Rolle in die Warteschlange nehmen) bringt mehr.
- Datenbank: `schema-6.sql` (Challenge ohne Champion, Art `role`, Punkte-Grund `role_win`).
- Solo (`rollRoles`): eine Rolle, mit 2nd Role zwei. Sie stehen auf der Karte, eine Ergebnis-Seite gibt es nicht;
  die Rollen-Challenge steht mit Status, „Jetzt prüfen" und „Aufgeben" unter der Karte.
- Team, zwei bis fünf Spieler (`rollTeamRoles`): jeder Platz bekommt eine andere Rolle. Das Rollen-Roulette läuft je
  Platz, danach stehen die Rollen mit dem Spieler auf der Karte und als Liste „Eure Rollen" darunter. Im Duo mit
  2nd Role bekommt jeder der beiden zusätzlich eine zweite Rolle (alle vier verschieden); die zweiten stehen auf der
  Karte mit gestricheltem Ring.
- Im Raum ist der Schalter Sache des Hosts wie „2nd Role"; alle Mitglieder sehen dieselben Rollen, auch wer den Raum
  erst danach öffnet. Der nächste Roll mit Champions ersetzt sie.

Was das System nicht sehen kann: für welche Rolle man sich in der Warteschlange angemeldet hat. Es sieht nur die
gespielte Rolle. Wer möchte, kann also die Zweitrolle zuerst anmelden und die 2nd Role spielen.

**Fun-Build-Prüfung (Gold Spin).** Vorgaben werden beim Spin eingefroren und gelten auch nach einem Patch weiter.
Geprüft wird:
1. Champion, Position, Sieg
2. Beschwörerzauber (im Jungle automatisch Smite), Schlüsselstein, sekundärer Runenpfad
3. **Kernitems.** Wie viele nötig sind, richtet sich nach dem verdienten Gold:
   `max(1, min(3, (Gold − 1500) / Ø-Kernitempreis))`. Ein kurzes Spiel braucht also weniger Items; ein 20-Minuten-Sieg
   mit 2 Kernitems reicht. Ein zu mindestens 50 % gebautes Kernitem zählt halb, optionale und situative Items aus dem
   Build ebenfalls halb, und ein halb fertiges Item darf das letzte fehlende ersetzen. Verkaufte Items zählen, rückgängig
   gemachte Käufe nicht (Timeline).
4. **Build-Identität:** mindestens 60 % der fertigen legendären Items stammen aus dem Fun Build.
5. **Reihenfolge:** das erste legendäre Item gehört zum Build.

Ein Standard-Build erfüllt Punkt 3 bis 5 nicht und bekommt deshalb kein Gold. Generierte Builds schließen das
klassentypische Build aus (z. B. kein Crit für Schützen, kein Lethality für AD-Assassinen). Nach dem Spiel sieht der
Spieler jede Bedingung mit ✓/✗ und Begründung.

---

## Karten

Die Bühne kennt zwei Karten: die normale und die Winterkarte (kommt von selbst, siehe `lib/maptheme.js`).

**Kartenwahl:** Jeder Spieler wählt seine Karte selbst, über das Zahnrad in der Menüleiste → **Karte wählen**
(`public/js/mappicker.js`): Automatisch, Normal oder Winter. Die Wahl liegt nur in seinem Browser (`ls_map_pick`),
nicht auf dem Server. „Automatisch“ ist die Voreinstellung und zeigt, was gerade läuft.

**Schalter unter der Bühne:** Solange die Winterkarte läuft (oder der Spieler sie selbst gewählt hat), steht in der
Bedienleiste **❄ Winter: An/Aus**: ein Tipp wechselt zwischen Winter und normaler Karte. „Aus“ gilt dabei für
diesen Winter; im nächsten kommt die Winterkarte wieder.

**Was „Automatisch“ zeigt, bestimmst du:** in der Verwaltung unter **Patch-Check → Karte** (Automatisch, Winter,
Normal). Zum Ansehen ohne Umstellen: `/play?map=winter` oder `/play?map=classic`.

Die kleinen Vorschaubilder der Kartenwahl liegen in `public/assets/rift/thumbs/` (Ausschnitte der großen Bilder; nach
einem neuen Bild neu ausschneiden und das `?v=` in `mappicker.js` erhöhen).

**Abgeschaltete Themes:** Vom 3. Dezember 2026 an gab es für ein paar Stunden drei weitere Karten (Blood Moon, High
Noon, Katarina). Sie sind auf Wunsch des Betreibers wieder von der Seite genommen: Bilder, Auswahl, Farben des
Lane-Lichts und die Modi in der Verwaltung. Ihre Bilder lassen sich mit `scripts/make-theme-rift.py` neu erzeugen;
der Einbau steht im Git-Verlauf (Änderungen `259cc7d`, `9063447`, `31f66d1`).

## Komfort für Spieler

Alles hier liegt nur im Browser des Spielers; ein Konto braucht es dafür nicht.

**Eigener Champion-Pool.** In der Pool-Schublade der Spielseite ist jeder Champion ein Schalter: Ein Tipp nimmt ihn
aus dem eigenen Pool (zum Beispiel, weil man ihn nicht besitzt), ein zweiter nimmt ihn wieder auf. Die Wahl liegt im
Browser (`ls_excluded`) und geht mit jedem Roll an den Server, der diese Champions auslässt (`narrowPools` in
`lib/spin.js`); gespeichert wird die Liste dort nicht. Zwei Regeln stehen in `lib/config.js` unter `RULES`:
- `minPoolPerRole` (5): So viele Champions bleiben in jeder Rolle mindestens. Die Seite lässt weniger nicht zu, der
  Server lehnt eine solche Liste ab.
- `ownPoolScored` (`false`): Ein Roll aus einem verkleinerten Pool ist ein Übungs-Roll ohne Challenge und ohne
  Punkte, damit sich niemand über die Poolwahl leichtere Punkte holt. Auf `true` gestellt, zählen auch solche Rolls.
Im Raum rollt der Host für alle, dort gilt immer der volle Pool.

**Schnell-Roll.** Zahnrad → **Schnell-Roll**: Der Roll zeigt sein Ergebnis sofort, ohne Roulette und Band
(`ls_quick`). Es ist derselbe Weg wie ein Tipp auf „Überspringen“.

**Das Ergebnis bleibt stehen.** Der Roll auf dem Bildschirm übersteht einen Wechsel auf eine andere Seite, ein
Neuladen und einen Sprachwechsel. Er liegt im Speicher des Tabs (`sessionStorage`, `ls_roll`), höchstens zwölf
Stunden, und ist weg, wenn der Tab geschlossen wird. Ein Raum bekommt seine Aufstellung weiter vom Server.

**Item-Set für den Client.** Am Build steht **Item-Set kopieren**: Der Knopf legt die Items als Item-Set in die
Zwischenablage, in der Form, die der LoL-Client unter Sammlung → Gegenstände einliest (`public/js/itemset.js`).
Bei einem Gold Spin ist es der Fun Build, bei einem normalen Spin der empfohlene Build, wenn einer hinterlegt ist;
ohne Items gibt es keinen Knopf. Runen und Zauber lassen sich so nicht übergeben.

**Animationen.** Die Seite zeigt ihre Animationen, solange der Besucher sie nicht selbst ausschaltet (Zahnrad →
**Animationen**, im Browser gemerkt als `ls_motion`). Der Wunsch des Systems nach weniger Bewegung
(`prefers-reduced-motion`) entscheidet das nicht mehr allein: Unter Windows meldet ihn jeder Browser auch dann, wenn
jemand nur die Animationen von Windows für mehr Tempo abgeschaltet hat, und solche Besucher sahen die Seite ohne
Roll-Show und mit harten Sprüngen. Wessen System weniger Bewegung wünscht, bekommt beim ersten Besuch einmal den
Hinweis „Animationen sind an“ mit dem Knopf **Ausschalten**. Ausgeschaltet ist die Seite so ruhig wie bisher bei
diesem Wunsch (`reduceMotion` in `public/js/util.js`, Klasse `calm` am Wurzelelement).

**Leichtere Darstellung.** Zeichnet ein Gerät die Seite nicht schnell genug (gemessen an den ersten Bildern auf
dem Startbildschirm und im Rollen-Roulette, nicht geraten), schaltet die Seite für diesen Tab auf eine leichtere
Darstellung: Der Schnee steht still, das Lane-Licht wird ohne Überblendung gezeichnet und blitzt im Roulette nicht
bei jedem Sprung, die Kamera bleibt stehen (`goLite` in `util.js`, Klasse `lite`). Das Champion-Band hatte so eine
Regel schon. Anlass: In einem Browser ohne Grafikbeschleunigung lief das Roulette in einem Fenster von 1920 × 1080
mit 17 Bildern pro Sekunde, so mit 57.

**Technik-Check.** Jede Adresse der Seite mit `?check` am Ende (zum Beispiel `/play?check`) zeigt, was der Browser
meldet: Browser, Wunsch nach weniger Bewegung, Grafik (mit oder ohne Beschleunigung), Bilder pro Sekunde, ob die
leichtere Darstellung läuft. Gedacht zum Kopieren, wenn die Seite bei jemandem nicht rund läuft; gesendet wird
nichts.

**Räume: herausnehmen und verlassen.** In der Spielerliste eines Raums hat der Host an jedem anderen Spieler ein ✕:
Nach einer Nachfrage nimmt es den Spieler aus dem Raum (`kickMember` in `lib/rooms.js`, nur für den Host; der
Spieler wird über Platz und Name benannt). Sein Platz wird frei und sein Zugang zum Raum gilt sofort nicht mehr;
seine Seite sagt ihm das und wechselt zum Rollen auf dem eigenen Gerät. Gemerkt wird darüber nichts: Mit dem
Einladungslink kann er wieder beitreten. „Raum verlassen“ und das Herausnehmen bauen die Seite nicht neu auf, sie
wechselt nur die Ansicht (`exitRoom` in `public/js/play.js`).

**Sprachen.** Jede Sprache hat ihre eigene Datei (`public/js/i18n/<kürzel>.js`). Ein Besucher lädt Englisch (der
Ersatz für jeden Text, der einer Sprache fehlt) und seine eigene Sprache, die übrigen nicht. Neue Texte kommen in
`en.js` und in die Sprachen, die sie übersetzen; `npm test` prüft, dass keine Sprache einen Text ohne englisches
Gegenstück hat.

**Adresse, die es nicht gibt.** Vercel beantwortet sie mit `public/404.html`. Die Datei ist eine Kopie von
`public/index.html` (ein Test hält beide gleich): Die Seite startet wie immer und zeigt dann „Diese Seite gibt es
nicht“ mit dem Weg zurück. Wer `index.html` ändert, kopiert sie danach nach `404.html`.

## Streamer-Modus (OBS)

Angemeldete Spieler können im Zahnrad-Menü unter **Streamer-Modus** einen geheimen Link erzeugen und ihn in OBS als
Browser-Quelle einbinden (Größe 900 × 210). Die Einblendung zeigt die Rang-Flügel mit dem Riot-Profilbild, Riot-ID und
Ligapunkte (Solo/Duo), die letzten sechs Spiele der Session mit Sieg oder Niederlage und den Ligapunkten dazu, sowie
die Bilanz der Session. Ein goldener Stern steht an einem Spiel, mit dem eine Gold-Challenge geschafft wurde, ein
blauer Haken an einem mit einer normalen Challenge.

- **Link:** OBS kann sich nicht anmelden, deshalb ist der Link der Schlüssel. Gespeichert wird nur seine Prüfsumme;
  er wird einmal angezeigt, lässt sich ersetzen (der alte ist dann tot) und ausschalten (Link und notierte Spiele
  werden gelöscht).
- **Session:** beginnt, wenn die Einblendung geladen wird, und endet, wenn sie länger als zwei Stunden geschlossen war
  (`STREAM_SESSION_GAP_HOURS`). Ein kurzes Neuladen in OBS setzt sie nicht zurück.
- **Ligapunkte pro Spiel:** Riot nennt nur den aktuellen Stand. Der Server merkt sich den Stand und vergleicht ihn
  nach jedem Spiel; die Differenz gehört dem einen Solo/Duo-Spiel, das dazwischen endete. Lässt sich das nicht
  zuordnen (zwei Spiele zwischen zwei Abfragen), bleibt das Spiel ohne Zahl; die Summe der Session stimmt trotzdem,
  weil sie der Unterschied zwischen jetzt und dem Beginn der Session ist. Spiele aus anderen Warteschlangen zählen
  für Siege und Niederlagen, haben aber keine Ligapunkte.
- **Sparsam:** Die Einblendung fragt alle 30 Sekunden, der Server fragt Riot höchstens einmal pro Minute und Spieler.
- **Ohne Riot-Freigabe** gibt es keine echten Daten. In der Entwicklung legt `POST /api/dev/stream-game` für
  Testspieler ein erfundenes Spiel an; die Einblendung trägt dann den Stempel „Testdaten“. Testspieler werden im
  Echtbetrieb nie gezeigt.
- **Rang-Flügel:** liegen verkleinert in `public/assets/ranks/` (bisher Gold, Smaragd, Master). Die übrigen erzeugt
  `scripts/make-rank-wings.py`; bis dahin zeigt die Einblendung für diese Ränge einen schlichten Ring in der Rangfarbe.

Programm: `lib/stream.js`, `lib/schema-4.sql`, `public/stream.html`, `public/js/stream.js`, `public/css/stream.css`,
Tests in `test/stream.test.js`.

## Pflege bei jedem League-Patch

**Ohne Code über `/admin`** (Passwort aus `ADMIN_PASSWORD`; die Anmeldung gilt 8 Stunden, 5 Fehlversuche pro
15 Minuten):
- **Patch-Check**: läuft automatisch jeden Montag (`/api/cron/patch-check`, 06:41 UTC) und auf Knopfdruck. Er meldet
  neue Champions ohne Pool sowie Items, Runen oder Zauber, die es nicht mehr gibt. Mit `PATCH_WEBHOOK_URL` kommt bei
  Problemen oder einem neuen Patch eine Discord-Nachricht.
- **Pools**: pro Champion die rollbaren Positionen anhaken.
- **Fun Builds**: handgemachte Builds pro Champion, Themen für generierte Builds und welche Themen zu welcher Klasse
  passen. Ein Champion kann mehrere handgemachte Builds haben, und jeder Build kann für bestimmte Rollen gemacht
  sein („Gemacht für“): Bei einem Gold Spin kommt der Build, der zur gerollten Rolle passt (bei mehreren einer
  davon per Zufall); passt keiner, bekommt der Champion wie bisher einen generierten Build. Ein Build ohne
  Rollenangabe passt auf jede Position.
  **Import:** „Fun-Build-Datei importieren“ liest eine JSON-Datei mit Community-Builds ein (Format siehe
  `public/js/buildimport.js`: Name, Champion, Rollen, Keystone, Sekundärbaum, zwei Zauber, Skill-Reihenfolge,
  Items, situative Items, Schuhe, Autor, Link, Patch des Guides, Kurzbeschreibung). Angefasst werden nur die
  Champions aus der Datei: Ihre bisherigen handgemachten Builds werden ersetzt, alle anderen bleiben. Die ersten
  drei Items sind die Kern-Items der Challenge. Autor und Quelle stehen beim Gold Spin unter dem Build
  („Build-Idee: … · Quelle ↗“) und reisen mit dem Build-Link mit; die Kurzbeschreibung erscheint auf der deutschen
  Seite. Unvollständige Guides (ohne Keystone, Sekundärbaum, zwei Zauber oder Items) werden ausgelassen, weil ein
  Gold Spin Keystone und Zauber prüft. Kläre vor dem Import, ob die Quelle die Übernahme erlaubt.
- **Standard-Builds**: dein eigener empfohlener Build pro Champion und Rolle (Kern-Items in Kaufreihenfolge, dazu
  freiwillig Runen, Zauber, Skill-Reihenfolge, optionale und situative Items, Schuhe). Er steht bei normalen Spins
  als Tipp neben dem Ergebnis („Empfohlener Build · wird nicht geprüft“) und ist nie Teil einer Challenge: Ein
  normaler Spin zählt weiterhin mit jedem Build. Rollen ohne Eintrag zeigen wie bisher nur die Links zu den
  Build-Seiten. Die Einträge liegen nur in der Datenbank (keine Datei in `data/`); der Patch-Check meldet Einträge,
  deren Items, Runen oder Zauber es nicht mehr gibt, und solche Teile werden bis zur Korrektur einfach nicht
  angezeigt.
  **Import:** Über „Build-Datei importieren“ lässt sich eine JSON-Datei mit den meistgespielten Builds einer
  Statistik-Seite einlesen (Format siehe `public/js/buildimport.js`: pro Champion und Rolle Runenseite, Zauber,
  Skill-Reihenfolge, Startitems, Schuhe, Core, 4. Item, weitere Cores, Win-/Pick-/Rollenrate, Quelle). Der Import
  landet im Entwurf und wird erst mit „Speichern“ übernommen. Solche Builds stehen beim Spieler als „Meistgespielter
  Build“ und nennen immer ihre Quelle mit Link, Stichprobe, Patch und Datum; änderst du einen davon von Hand, wird
  daraus dein eigener Tipp ohne Quelle und Zahlen. Nach einem neuen Patch meldet der Patch-Check, dass ein neuer
  Import fällig ist. Kläre vor dem Import, ob die Quelle die Weiterverwendung ihrer Daten erlaubt.

Gespeichert wird nur, was zum aktuellen Patch passt (sonst zeigt die Seite die Probleme). Änderungen liegen in der
Datenbank (`app_settings`) und sind meist sofort, spätestens nach zehn Minuten live (so lange merkt sich jede
Server-Instanz die Spieldaten, damit Rollen keine Datenbank braucht und sie bei wenig Betrieb schlafen kann); „Auf Standard zurücksetzen“ nimmt wieder die
Dateien aus `data/`. Bereits gerollte Challenges behalten ihren Build.

**Oder im Code:**

```bash
npm run validate-data
```

Das Skript prüft die Pools und Fun Builds gegen den aktuellen Patch und meldet neue Champions ohne Position sowie
Items, Runen oder Zauber, die es nicht mehr gibt. Dann `data/pools.json` bzw. `data/funbuilds.json` anpassen.
Neue Champions erscheinen automatisch in der Sammlung und sind sofort rollbar: Bis du sie in `pools.json` einträgst,
schätzt LeagueSlots die Position anhand der Klasse (Schütze → ADC, Unterstützer → Support, Magier/Assassine → Mid,
Kämpfer/Tank → Top).
Die Pools stammen aus den Lane-Statistiken von Lolalytics (Patch 16.23, Emerald+): Ein Champion ist auf einer Rolle
rollbar, wenn mindestens 5 % seiner Spiele dort stattfinden, er dort mindestens 1.000 Spiele und mindestens 46 %
Winrate hat. Nach größeren Meta-Änderungen die Pools mit denselben Kriterien neu berechnen.

---

## Rechtliches

- Der Riot-Hinweis („LeagueSlots isn’t endorsed by Riot Games …“) steht im Footer jeder Seite. Er ist für Produkte
  mit Riot-API Pflicht. Grundlage ist Riots „Legal Jibber Jabber“-Richtlinie.
- Das Logo ist ein eigener Entwurf des Betreibers (ein goldener und ein silberner Winkel, darüber ein heller Balken);
  das offizielle League-Logo wird nicht verwendet. Die Formen stehen in `public/assets/logo.svg`; die Symbole für
  Browser und Handy und das Bild für geteilte Links erzeugt `python3 scripts/make-logo.py`. Das kleine Symbol im
  Browser-Tab (`favicon.svg`, `favicon.ico`, `favicon-32.png`) ist eine eigene Fassung auf einem 16×16-Raster: jede
  gerade Kante liegt auf einer Pixelgrenze, damit es bei 16 px nicht verschwimmt. Nach einer Änderung das
  `?v=` an den Logo-Adressen erhöhen (`index.html`, `404.html`, `site.webmanifest`, `app.js`, `result.js`), weil
  Bilder eine Woche im Zwischenspeicher der Browser liegen.
- Champion-, Item- und Runenbilder werden zur Laufzeit von Riots Data Dragon geladen.
- Die Bühne ist das Summoner's-Rift-Artwork aus dem League-Client; auf seiner schwebenden Insel liegt die echte Karte
  (`public/assets/rift/`, Quellen in `SOURCE.md`).
  Riots „Legal Jibber Jabber“ erlaubt kostenlosen Fan-Projekten die Nutzung von Riot-Grafiken mit dem Hinweis im
  Footer. Champion-Artworks (Ladebildschirm, Splash) kommen zur Laufzeit von Data Dragon.
- **Schärfe der Karte:** Das Artwork gibt es nur in 1280×720, das Bild der normalen Karte nur in 1200×798. Die Bühne
  wird am Rechner aber 2400 bis 5000 Pixel breit gezeichnet. Deshalb liegt jede Karte in zwei Größen vor (2560×1440
  und 3840×2160), und beide Bilder sind vorher mit einem Bild-Vergrößerer hochgerechnet (`scripts/upscale-art.py`,
  Real-ESRGAN; läuft mit PyTorch oder, langsamer, nur mit numpy). Der zeichnet Kanten und Pinselstriche in der
  größeren Größe nach; Details, die das Original nicht hat, kann er nur schätzen. `stage.js` nimmt die größere
  Datei, sobald die Bühne breiter als 2800 Gerätepixel gezeichnet wird (z. B. 1440p-Monitor, dichte Laptop-Bildschirme),
  bei der „leichteren Darstellung“ immer die kleinere.
- **Schärfe der Champion-Bilder:** Riots Server hat je Champion ein Quadrat mit 128 px (für kleine Größen), ein Bild
  mit 380 px, das Hochformat mit 308×560 und das Splash-Art mit 1215×717; größere gibt es dort nicht. Wo ein Bild
  größer gezeichnet wird, als das Quadrat hergibt, nimmt die Seite das mit 380 px: bei den Porträts auf der Karte
  (ab 80 px, also den Team-Ringen am Rechner) und in der Sammlung auf dichten Bildschirmen (Handy). Fehlt es,
  bleibt das Quadrat. Die Karten des Team-Rollens bleiben Quadrate (dort laufen rund 180 Bilder gleichzeitig durch;
  große Bilder würden das Rollen ausbremsen). Das Hochformat der Ergebniskarte ist Riots größte Fassung.
- **Normale Karte:** die echte Kluft, in die schwebende Insel eingezeichnet (`rift-classic.jpg`, erzeugt mit
  `scripts/make-rift-stage.py classic` aus dem vergrößerten Artwork `rift-2560.jpg` in seinen eigenen Farben). Das
  Bild der Karte (schräg von oben: Feld, beide Basen, Mauern und der Wald drumherum; vom Betreiber geliefert) liegt
  wie das Luftbild der Winterkarte perspektivisch auf der Insel, mit seinen eigenen Farben, seinem Licht und seinen
  Details. Die Ränder laufen genauso aus; der hellgrüne Dunst und die gemalten Berge des Bildes bleiben weg. Türme,
  Brüstung und Lichtstrahlen wie bei der Winterkarte. Wo das Bild liegt, ist einmal durch Abgleich mit dem Winterbild
  bestimmt (`frame` im Skript); ein größeres Exemplar desselben Bildes lässt sich ohne neue Messung einsetzen. Das
  Bild gibt es in 2560×1440 und in 3840×2160 Pixeln (`rift-classic-3840.jpg`).
- **Winterkarte:** die echte Winter-Kluft, in die schwebende Insel eingezeichnet (`rift-winter.jpg`, erzeugt mit
  `scripts/make-rift-stage.py winter` aus dem vergrößerten Artwork `rift-2560.jpg` unter Schnee, Farbgebung aus
  `scripts/make-winter-rift.py`). Das Luftbild der Karte (Feld, beide Basen, Mauern und der Tannenwald drumherum) liegt
  perspektivisch auf der Insel, mit seinen eigenen Farben, seinem Licht und seinen Details. Seine Ränder sind nicht
  gerade abgeschnitten: der Wald dünnt zu den Felsen hin aus und versinkt im Dunkel, der Nebel des Luftbilds bleibt
  weg, hinten endet die Karte unter der Brüstung des Artworks, vorne stehen Brüstung und Mauer davor. Die beiden Türme
  des Artworks (Bögen mit rotem Kristall, runder Turm unter der blauen Basis) sind abgetragen, Brüstung und Mauer
  laufen dort weiter. Über beiden Nexus steht ein Lichtstrahl (blau wie im Artwork, rot als Gegenstück). Das Bild gibt
  es in 2560×1440 und in 3840×2160 Pixeln (`rift-winter-3840.jpg`). Das Logo des Leak-Kanals im Luftbild malt das
  Skript heraus. Rollen-Symbole und Lanes stehen auf beiden Karten an denselben Stellen (`REAL_MAP` in
  `public/js/positions.js`).
  Die Bühne folgt Leagues eigener Winterkarte (`lib/maptheme.js`): Riot nennt nirgends offiziell, welche Karte
  aktiv ist, aber jeder Patch liefert die Liste der Karten-Varianten in den Spieldateien mit. In den Winterwochen
  (15. November – 31. Januar) liest der tägliche Cron diese Liste über CommunityDragon. Winter-Variante im Spiel →
  Winterkarte; in dieser Saison gesehen und wieder weg → sofort normale Karte; kein Signal → Kalender
  (1. Dezember – 6. Januar). Unter `/admin` → Patch-Check → **Karte** lässt sich das fest einstellen
  (Automatisch / Winter / Normal). Mit `PATCH_WEBHOOK_URL` kommt bei jedem Wechsel eine Discord-Nachricht.
  Spieler können im Winter über „❄ Winter: An/Aus“ selbst zur normalen Karte wechseln.
- Die Lautstärke stellt jeder Besucher selbst ein (Zahnrad oben in der Menüleiste, neben der Sprachwahl). Die
  Mitte des Reglers (50 %) ist die Lautstärke, die die Seite schon immer hatte: am Desktop ein Fünftel der vollen
  Lautstärke (`DESKTOP_VOLUME` in `public/js/sound.js`), auf Handy und Tablet die volle. 100 % ist das Doppelte.
- Der Sound der Champion-Walze (`public/assets/sounds/champion-roll.mp3`) ist ein eigener Sound: er wird von
  `scripts/make-roll-sound.py` vollständig berechnet (keine Aufnahme, kein fremdes Material). Walze und Team-Slots
  laufen nach seinem Zeitablauf (`TIMELINE` in `public/js/reel.js`). Das Rollen-Roulette nutzt dieselbe Ratsche
  und einen kurzen Schlag beim Einrasten (`role-roll.mp3`, erzeugt von `scripts/make-role-sound.py`). Alle
  anderen Töne erzeugt die Seite selbst (siehe `SOURCE.md` im selben Ordner).
- Die Schriften (Cinzel, Barlow Condensed) liegen selbst gehostet bei (OFL-Lizenz, keine Google-Anfragen, DSGVO).
- Datenschutzseite: `/privacy`, Impressum: `/impressum` (beide DE/EN). Beide zeigen die Angaben aus
  `OPERATOR_CONTACT` (Name, ladungsfähige Anschrift, E-Mail; ein Postfach reicht fürs Impressum nicht).
