// A shared build (/b/<code>): the same result sheet, read-only. Opening it never starts a challenge.
import { api } from './api.js';
import { t } from './i18n.js';
import { esc } from './util.js';
import { headlineHtml, crumbHtml, layoutHtml, copyShare, ambience } from './result.js';
import { buildLinks } from './ui.js';

export async function mount(root, { params }) {
  root.innerHTML = `<p class="empty">${esc(t('loading'))}</p>`;
  let spin;
  try {
    ({ spin } = await api(`build/${encodeURIComponent(params.code)}`));
  } catch {
    root.innerHTML = `<div class="card empty" style="margin-top:20px">${esc(t('share.invalid'))}
      <div style="margin-top:14px"><a class="btn btn-gold btn-sm" href="/play" data-link>${esc(t('share.cta'))}</a></div></div>`;
    return;
  }
  document.title = `${spin.champion.name} · LeagueSlots`;
  root.innerHTML = `<section class="shared">
    <div class="a-title">${headlineHtml(spin, { eyebrow: t('share.eyebrow'), crumb: crumbHtml(spin, 'LeagueSlots'), plain: true })}</div>
    ${layoutHtml(spin, {
      reveal: true,
      after: `<div class="r-actions">
        ${spin.spinType === 'gold' ? buildLinks(spin.champion.id, spin.position) : ''}
        <button class="btn btn-ghost btn-sm" id="sh-copy">⧉ ${esc(t('res.copyLink'))}</button>
        <span class="spacer"></span>
        <a class="btn btn-gold" href="/play" data-link>${esc(t('share.cta'))}</a>
      </div>
      <p class="r-note">${esc(t('share.note'))}</p>`,
    })}
  </section>`;
  root.querySelector('#sh-copy').addEventListener('click', () => copyShare(spin.share));
  ambience(spin.champion.id);
  return () => { document.title = 'LeagueSlots'; ambience(null); };
}
