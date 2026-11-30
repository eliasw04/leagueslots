// Small key/value store for admin data and the last patch check.
export async function getSetting(db, key) {
  const { rows } = await db.query('SELECT value, updated_at FROM app_settings WHERE key = $1', [key]);
  return rows[0] ? { ...rows[0].value, _updatedAt: rows[0].updated_at } : null;
}

export async function setSetting(db, key, value) {
  await db.query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(value)]);
}

export async function deleteSetting(db, key) {
  await db.query('DELETE FROM app_settings WHERE key = $1', [key]);
}
