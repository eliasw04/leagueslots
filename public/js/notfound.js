// An address that leads nowhere (a typing mistake, an old link). The server answers such an address with
// public/404.html, a copy of the page itself, so the visitor keeps the menu, the language and a way back.
import { t } from './i18n.js';
import { esc } from './util.js';

export async function mount(root) {
  root.innerHTML = `<section class="card nf">
    <div class="nf-code" aria-hidden="true">404</div>
    <h1>${esc(t('nf.title'))}</h1>
    <p>${esc(t('nf.body'))}</p>
    <a class="btn btn-gold" href="/play" data-link>${esc(t('nf.home'))}</a>
  </section>`;
}
