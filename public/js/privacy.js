// Privacy notice (German and English; other languages show the English text).
import { getLang } from './i18n.js';
import { esc } from './util.js';
import { state } from './app.js';

const DE = (contact) => `
  <h1>Datenschutz</h1>
  <p>LeagueSlots ist ein kostenloses Fan-Projekt für League of Legends. Es gibt keine Einsätze, keine Echtgeldgewinne und keine käuflichen Spins. Diese Seite erklärt, welche Daten wir verarbeiten und warum.</p>

  <h2>Verantwortlich</h2>
  <p class="contact">${contact}</p>

  <h2>Ohne Riot-Account</h2>
  <p>Du kannst ohne Anmeldung rollen. Dabei speichern wir nichts über dich auf dem Server. Die Hosting-Plattform verarbeitet technisch notwendige Zugriffsdaten (z. B. IP-Adresse, Zeitpunkt) zur Auslieferung und Absicherung der Seite. Zum Schutz vor Missbrauch zählen wir Anfragen pro IP-Adresse kurzzeitig im Arbeitsspeicher.</p>

  <h2>Riot-Account verbinden</h2>
  <p>Die Anmeldung läuft ausschließlich über die offizielle Riot-Sign-On-Seite von Riot Games. LeagueSlots sieht und speichert niemals dein Riot-Passwort. Die von Riot ausgestellten Zugangstokens nutzen wir nur einmalig, um deine Riot-ID abzufragen, und verwerfen sie danach.</p>
  <p>Wir speichern: deine PUUID (interne Riot-Kennung), Riot-ID mit Tagline, Server-Region, die ID deines Profilsymbols, deine gezogenen Challenges (Champion, Position, Spin-Typ, Fun Build), die Match-IDs und Prüfergebnisse der dafür ausgewerteten Spiele, deine Punkte-Buchungen und deine Einstellungen. Zur automatischen Prüfung rufen wir über die offizielle Riot-API deine Match-Historie und Match-Daten ab, nur für Spiele nach dem jeweiligen Spin.</p>
  <p>Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO (Bereitstellung der von dir genutzten Funktionen).</p>

  <h2>Rangliste und öffentliches Profil</h2>
  <p>In der Rangliste und auf öffentlichen Profilen erscheinst du nur, wenn du zustimmst (Art. 6 Abs. 1 lit. a DSGVO). Sichtbar sind dann Riot-ID, Profilsymbol, Punkte, Sammlung und geschaffte Fun Builds; die Challenge-Historie nur, wenn du sie zusätzlich freigibst. Die Zustimmung kannst du jederzeit unter „Datenschutz &amp; Einstellungen“ widerrufen.</p>
  <p>Saison-Ranglisten (ein Kalendermonat) und Abzeichen werden aus denselben verifizierten Matches berechnet; dafür speichern wir nichts zusätzlich.</p>

  <h2>Freunde</h2>
  <p>Andere angemeldete Spieler können dir über deine Riot-ID eine Freundschaftsanfrage schicken. Wir speichern die offene Anfrage (wer, an wen, wann) und nach deiner Annahme die Freundschaft. Erst wenn du annimmst, seht ihr euch gegenseitig in der Freundes-Rangliste und könnt eure Profile öffnen – auch wenn eines davon nicht öffentlich ist. Abgelehnte Anfragen werden sofort gelöscht, Freundschaften kannst du jederzeit beenden. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO.</p>

  <h2>Streamer-Modus</h2>
  <p>Wenn du den Streamer-Modus einschaltest, erzeugen wir einen geheimen Link für eine Einblendung in deinem Stream. Wir speichern davon nur eine Prüfsumme. Solange die Einblendung geöffnet ist, rufen wir über die offizielle Riot-API deinen Rang und deine Ligapunkte (Solo/Duo) sowie die Spiele der laufenden Session ab und speichern Champion, Ergebnis, Zeitpunkt und die Veränderung der Ligapunkte. Wer den Link kennt, sieht in der Einblendung deine Riot-ID, dein Profilsymbol, deinen Rang und diese Spiele. Du kannst den Link jederzeit ersetzen oder den Modus ausschalten; beim Ausschalten löschen wir den Link und die dafür gespeicherten Spiele.</p>

  <h2>Cookies und lokaler Speicher</h2>
  <ul>
    <li><code>ls_session</code> – hält dich angemeldet (30 Tage, HttpOnly). Auf dem Server liegt nur ein Hash davon.</li>
    <li><code>ls_in</code> – merkt nur, dass in diesem Browser jemand angemeldet ist (30 Tage, Inhalt „1“). So fragt die Seite den Server nur bei angemeldeten Nutzern nach dem Konto; Zugriff gibt dieses Cookie keinen.</li>
    <li><code>ls_oauth</code> – schützt die Riot-Anmeldung vor Fälschung (10 Minuten).</li>
    <li>Im lokalen Speicher deines Browsers merken wir uns Sprache, Sound und Lautstärke, die gewählte Karte, Positionsfilter, Spielmodus, die Schalter „2nd Role“, „Nur Rolle“, „Schnell-Roll“ und „Animationen“, Teamgröße, Sammlungsfilter, den Gold-Spin-Zähler ohne Account, Zugangsschlüssel zu Team-Räumen und welche Champions du aus deinem Pool genommen hast. Außerdem liegt dort dein Roll-Verlauf (die letzten 20 Rolls mit Builds). Der Roll, der gerade auf dem Bildschirm steht, wird zusätzlich bis zum Schließen des Tabs gemerkt, damit er einen Seitenwechsel oder ein Neuladen übersteht. Diese Daten bleiben auf deinem Gerät. Einzige Ausnahme: Die Liste der herausgenommenen Champions wird bei jedem Roll mitgeschickt, damit der Server sie auslässt; gespeichert wird sie dort nicht.</li>
  </ul>
  <p>Es gibt keine Werbe- oder Analyse-Cookies und kein Tracking.</p>

  <h2>Empfänger</h2>
  <ul>
    <li><b>Riot Games</b> – Anmeldung (Riot Sign On), Riot-API für Account- und Match-Daten. Champion-, Item- und Runenbilder werden direkt vom Riot-CDN (Data Dragon) geladen; dabei erhält Riot deine IP-Adresse.</li>
    <li><b>Hosting</b> (Vercel) und <b>Datenbank-Anbieter</b> als Auftragsverarbeiter. Dabei kann eine Übermittlung in die USA stattfinden (EU-Standardvertragsklauseln bzw. EU-US Data Privacy Framework).</li>
  </ul>

  <h2>Speicherdauer</h2>
  <p>Deine Daten bleiben gespeichert, bis du deinen Account löschst; dabei werden auch Freundschaften und Anfragen gelöscht. Sitzungen laufen nach 30 Tagen ab, Team-Räume nach 12 Stunden Inaktivität.</p>

  <h2>Deine Rechte</h2>
  <p>Du hast das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit und Widerspruch sowie auf Beschwerde bei einer Datenschutz-Aufsichtsbehörde. Unter „Datenschutz &amp; Einstellungen“ kannst du alle Daten als Datei herunterladen und deinen Account sofort vollständig löschen.</p>

  <h2>Riot Games</h2>
  <p>LeagueSlots isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>`;

const EN = (contact) => `
  <h1>Privacy</h1>
  <p>LeagueSlots is a free fan project for League of Legends. There are no stakes, no real-money prizes and no paid spins. This page explains which data we process and why.</p>

  <h2>Controller</h2>
  <p class="contact">${contact}</p>

  <h2>Without a Riot account</h2>
  <p>You can roll without signing in; nothing about you is stored on our server. The hosting platform processes technically necessary access data (such as IP address and time) to deliver and protect the site. To prevent abuse, we briefly count requests per IP address in memory.</p>

  <h2>Connecting your Riot account</h2>
  <p>Sign-in happens only on the official Riot Sign On page of Riot Games. LeagueSlots never sees or stores your Riot password. We use the tokens issued by Riot once to read your Riot ID and then discard them.</p>
  <p>We store: your PUUID (Riot’s internal player ID), Riot ID with tagline, server region, profile icon ID, the challenges you roll (champion, position, spin type, Fun Build), the match IDs and verification results of the games we checked, your points ledger and your settings. To verify challenges we read your match history and match data through the official Riot API — only for games played after the spin.</p>
  <p>Legal basis: Art. 6(1)(b) GDPR (providing the features you use).</p>

  <h2>Leaderboard and public profile</h2>
  <p>You only appear on the leaderboard and on public profiles if you agree (Art. 6(1)(a) GDPR). Shown are your Riot ID, profile icon, points, collection and completed Fun Builds; your challenge history only if you also enable it. You can withdraw consent any time under “Privacy &amp; settings”.</p>
  <p>Season rankings (one calendar month) and badges are calculated from the same verified matches; nothing extra is stored for them.</p>

  <h2>Friends</h2>
  <p>Other signed-in players can send you a friend request using your Riot ID. We store the open request (who, to whom, when) and, once you accept, the friendship. Only after you accept do you see each other in the friends ranking and can open each other’s profiles — even if one of them is not public. Declined requests are deleted immediately, and you can end a friendship at any time. Legal basis: Art. 6(1)(b) GDPR.</p>

  <h2>Streamer mode</h2>
  <p>If you turn on streamer mode, we create a secret link for an overlay in your stream. We store only a hash of it. While the overlay is open, we use the official Riot API to read your rank and league points (Solo/Duo) and the games of the running session, and we store champion, result, time and the change in league points. Anyone who knows the link sees your Riot ID, profile icon, rank and these games in the overlay. You can replace the link or turn the mode off at any time; turning it off deletes the link and the games stored for it.</p>

  <h2>Cookies and local storage</h2>
  <ul>
    <li><code>ls_session</code> – keeps you signed in (30 days, HttpOnly). The server only keeps a hash of it.</li>
    <li><code>ls_in</code> – only notes that somebody is signed in in this browser (30 days, content “1”). This way the page asks the server for the account only for signed-in users; the cookie gives no access to anything.</li>
    <li><code>ls_oauth</code> – protects the Riot sign-in against forgery (10 minutes).</li>
    <li>Your browser’s local storage remembers language, sound and volume, the map you chose, position pools, play mode, the 2nd Role, Role only, Quick roll and Animations switches, team size, collection filter, the guest Gold Spin counter, team room keys and which champions you took out of your pool. It also holds your roll history (your last 20 rolls with their builds). The roll that is on screen is also kept until the tab is closed, so that it survives a change of page or a reload. This data stays on your device. The one exception: the list of champions you took out is sent along with every roll, so that the server leaves them out; it is not stored there.</li>
  </ul>
  <p>There are no advertising or analytics cookies and no tracking.</p>

  <h2>Recipients</h2>
  <ul>
    <li><b>Riot Games</b> – sign-in (Riot Sign On) and the Riot API for account and match data. Champion, item and rune images load directly from Riot’s CDN (Data Dragon), which receives your IP address.</li>
    <li><b>Hosting</b> (Vercel) and the <b>database provider</b> as processors. Data may be transferred to the USA (EU Standard Contractual Clauses or the EU-US Data Privacy Framework).</li>
  </ul>

  <h2>Retention</h2>
  <p>Your data is kept until you delete your account; friendships and requests are deleted with it. Sessions expire after 30 days, team rooms after 12 hours of inactivity.</p>

  <h2>Your rights</h2>
  <p>You have the right to access, rectification, erasure, restriction, data portability and objection, and to lodge a complaint with a data protection authority. Under “Privacy &amp; settings” you can download all your data and delete your account immediately.</p>

  <h2>Riot Games</h2>
  <p>LeagueSlots isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.</p>`;

export function mount(root) {
  const de = getLang() === 'de';
  const operator = state.config?.operator;
  const contact = operator
    ? esc(operator)
    : esc(de ? 'Betreiberangaben fehlen noch (OPERATOR_CONTACT setzen: Name, Anschrift, E-Mail).' : 'Operator details missing (set OPERATOR_CONTACT: name, postal address, e-mail).');
  root.innerHTML = `<article class="prose">${de ? DE(contact) : EN(contact)}</article>`;
}
