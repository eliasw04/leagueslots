// Legal notice (Impressum, § 5 DDG). Operator details come from OPERATOR_CONTACT on the server.
import { getLang } from './i18n.js';
import { esc } from './util.js';
import { state } from './app.js';

const DISCLAIMER = 'LeagueSlots isn’t endorsed by Riot Games and doesn’t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.';

const DE = (contact) => `
  <h1>Impressum</h1>
  <p>Angaben gemäß § 5 DDG und § 18 Abs. 1 MStV</p>
  <p class="contact">${contact}</p>
  <h2>Über LeagueSlots</h2>
  <p>LeagueSlots ist ein kostenloses Fan-Projekt für League of Legends. Es gibt keine Einsätze, keine Echtgeldgewinne und keine käuflichen Spins.</p>
  <p>Informationen zum Umgang mit deinen Daten findest du in der <a href="/privacy" data-link>Datenschutzerklärung</a>.</p>
  <h2>Riot Games</h2>
  <p>${DISCLAIMER}</p>`;

const EN = (contact) => `
  <h1>Legal notice</h1>
  <p>Information pursuant to § 5 DDG and § 18 (1) MStV (German law)</p>
  <p class="contact">${contact}</p>
  <h2>About LeagueSlots</h2>
  <p>LeagueSlots is a free fan project for League of Legends. There are no stakes, no real-money prizes and no paid spins.</p>
  <p>How your data is handled is explained in the <a href="/privacy" data-link>privacy notice</a>.</p>
  <h2>Riot Games</h2>
  <p>${DISCLAIMER}</p>`;

export function mount(root) {
  const de = getLang() === 'de';
  const operator = state.config?.operator;
  const contact = operator
    ? esc(operator)
    : esc(de ? 'Betreiberangaben fehlen noch (OPERATOR_CONTACT setzen: Name, Anschrift, E-Mail).' : 'Operator details missing (set OPERATOR_CONTACT: name, postal address, e-mail).');
  root.innerHTML = `<article class="prose">${de ? DE(contact) : EN(contact)}</article>`;
}
