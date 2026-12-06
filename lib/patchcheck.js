// Weekly patch check: validates pools and fun builds against the newest Data Dragon patch, stores the result
// for the admin page and, if PATCH_WEBHOOK_URL is set, posts a short summary (e.g. to Discord).
import { config } from './config.js';
import { getCore, patchName } from './ddragon.js';
import { gameData } from './gamedata.js';
import { validateGameData } from './validate.js';
import { getSetting, setSetting } from './settings.js';

let fetchImpl = (url, init) => fetch(url, init);
export function setWebhookFetch(fn) { fetchImpl = fn; }

export async function runPatchCheck(db, { notify = false } = {}) {
  const core = await getCore({ fresh: true });
  const data = await gameData(db, { fresh: true });
  const { problems, newChampions } = validateGameData(core, data);
  const prev = await getSetting(db, 'patch_check');
  // Standard builds taken over from a statistics site say which patch they are from. Once the game has moved on,
  // they are still shown (with their patch), and the operator is told that a fresh import is due.
  const current = patchName(core.version);
  const from = {};
  for (const byPosition of Object.values(data.stdbuilds?.builds || {})) {
    for (const b of Object.values(byPosition || {})) if (b?.src?.patch && b.src.patch !== current) from[b.src.patch] = (from[b.src.patch] || 0) + 1;
  }
  const outdatedBuilds = Object.entries(from).map(([patch, n]) => ({ patch, n })).sort((a, b) => b.n - a.n);
  const result = {
    version: core.version,
    previousVersion: prev?.version ?? null,
    checkedAt: new Date().toISOString(),
    problems,
    newChampions,
    outdatedBuilds,
    ok: !problems.length && !newChampions.length,
  };
  await setSetting(db, 'patch_check', result);
  const changed = result.previousVersion && result.previousVersion !== result.version;
  const builtBefore = JSON.stringify(prev?.outdatedBuilds || []) !== JSON.stringify(outdatedBuilds) && outdatedBuilds.length > 0;
  if (notify && config.patchWebhookUrl && (!result.ok || changed || builtBefore)) {
    await sendWebhook(result).catch((err) => console.error('[patch-check] webhook failed:', err.message));
  }
  return result;
}

// Posts a few lines to the webhook (Discord-style). Does nothing without PATCH_WEBHOOK_URL.
export async function notifyWebhook(lines) {
  if (!config.patchWebhookUrl) return false;
  const res = await fetchImpl(config.patchWebhookUrl, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: lines.join('\n').slice(0, 1800) }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return true;
}

async function sendWebhook(r) {
  // The official patch name first, Riot's data version behind it; a hotfix changes only the data version.
  const before = r.previousVersion && r.previousVersion !== r.version
    ? `, vorher ${patchName(r.previousVersion) === patchName(r.version) ? `Daten ${r.previousVersion}` : patchName(r.previousVersion)}` : '';
  const lines = [`LeagueSlots Patch-Check: Patch ${patchName(r.version)} (Daten ${r.version})${before}`];
  if (r.ok) lines.push('Alles in Ordnung, Pools und Fun Builds passen zum Patch.');
  if (r.newChampions.length) lines.push(`Neue Champions ohne feste Position: ${r.newChampions.map((c) => c.name).join(', ')}`);
  if (r.problems.length) lines.push(`${r.problems.length} Problem(e), z. B.: ${r.problems.slice(0, 3).map((p) => p.message).join(' | ')}`);
  if (r.outdatedBuilds?.length) lines.push(`Übernommene Standard-Builds von älterem Patch: ${r.outdatedBuilds.map((o) => `${o.n} × Patch ${o.patch}`).join(', ')}. Neuer Import fällig.`);
  lines.push(`${config.baseUrl}/admin`);
  await notifyWebhook(lines);
}
