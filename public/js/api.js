let currentLang = 'en';
export const setApiLang = (lang) => { currentLang = lang; };

export class ApiError extends Error {
  constructor(status, code, message, data) {
    super(message || code || `HTTP ${status}`);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function api(path, { method = 'GET', body, roomToken } = {}) {
  const headers = { 'x-lang': currentLang };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (roomToken) headers['x-room-token'] = roomToken;
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method, headers, credentials: 'same-origin',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new ApiError(res.status, data?.error, data?.message, data);
  return data;
}

export const ddImg = {
  champion: (v, id) => `https://ddragon.leagueoflegends.com/cdn/${v}/img/champion/${id}.png`,
};
