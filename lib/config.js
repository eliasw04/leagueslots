// Central configuration. Secrets come only from environment variables and never reach the browser.

const env = process.env;

const appEnv = env.APP_ENV
  || (env.VERCEL_ENV === 'production' ? 'production' : (env.NODE_ENV === 'production' ? 'production' : 'development'));

export const isProd = appEnv === 'production';
export const isDev = !isProd;

function list(value, fallback) {
  if (!value) return fallback;
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

export const config = {
  appEnv,
  baseUrl: (env.PUBLIC_BASE_URL || (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : 'http://localhost:3000')).replace(/\/$/, ''),
  sessionSecret: env.SESSION_SECRET || (isDev ? 'dev-only-insecure-session-secret-change-me' : ''),
  // Neon's pooled connection is preferred for serverless functions when both are set.
  databaseUrl: env.DATABASE_URL_POOLED || env.DATABASE_URL || env.POSTGRES_URL || '',
  pgliteDir: env.PGLITE_DIR || '.data/pglite',
  riotApiKey: env.RIOT_API_KEY || '',
  rso: {
    clientId: env.RSO_CLIENT_ID || '',
    clientSecret: env.RSO_CLIENT_SECRET || '',
    authorizeUrl: 'https://auth.riotgames.com/authorize',
    tokenUrl: 'https://auth.riotgames.com/token',
    scope: 'openid cpid',
  },
  cronSecret: env.CRON_SECRET || '',
  // Password for /admin (pools, fun builds, patch check). Production requires at least 12 characters.
  adminPassword: env.ADMIN_PASSWORD || '',
  // Optional webhook (e.g. a Discord channel) that receives the weekly patch check.
  patchWebhookUrl: (env.PATCH_WEBHOOK_URL || '').trim(),
  ddragonCacheDir: env.DDRAGON_CACHE_DIR || '',
  // Operator contact shown on the privacy page (name, postal address, e-mail). Required before going public.
  operator: (env.OPERATOR_CONTACT || '').replace(/\\n/g, '\n').trim(),
  // Optional Summoner's Rift artwork you are allowed to use, e.g. /assets/rift.jpg. Default: original stylised map.
  // Development-only shortcut to link an account by Riot ID without Riot Sign On.
  // Never available in production, whatever this flag says.
  devLinkEnabled: isDev && env.DEV_LINK !== 'off',
};

config.rso.enabled = Boolean(config.rso.clientId && config.rso.clientSecret);
config.rso.redirectUri = env.RSO_REDIRECT_URI || `${config.baseUrl}/api/auth/callback`;
config.riotApiEnabled = Boolean(config.riotApiKey);

// Game rules. Points and odds live on the server only.
export const RULES = {
  goldChance: Number(env.GOLD_CHANCE || 0.10),
  // role: a "Role only" roll (no champion): a win on the rolled role
  points: { normal: 50, gold: 200, role: 25 },
  // A "Role only" roll is a challenge only when it was rolled from at least this many roles: with five, every role
  // was possible. Picked from fewer, the role is partly the player's choice (with one it is no roll at all), and
  // the roll stays a practice roll. The operator's rule to change.
  roleOnlyMinRoles: 5,
  challengeTtlHours: 24,
  // A game begun before the deadline still counts. Riot lists a game only once it is over (and a few minutes
  // later), so after the deadline the challenge stays open this long for one that may still be running.
  expiryGraceMinutes: 90,
  abandonCooldownMinutes: 10,
  userSyncThrottleSeconds: 60,
  manualRefreshThrottleSeconds: 20,
  minGameSeconds: 300, // shorter games count as remakes
  // Summoner's Rift 5v5: Normal Draft, Ranked Solo/Duo, Normal Blind, Ranked Flex, Swiftplay, Quickplay
  allowedQueues: list(env.ALLOWED_QUEUES, ['400', '420', '430', '440', '480', '490']).map(Number),
  sessionDays: 30,
  roomTtlHours: 12,
  maxRoomMembers: 5,
  teamSizes: [2, 3, 4, 5],
  // A visitor's own pool (champions they took out, see narrowPools in spin.js): every role keeps at least this
  // many champions. And whether a roll from such a narrowed pool can be a challenge: as shipped it cannot (it is a
  // practice roll), so that picking one's pool is no way to easier points. The operator's rule to change.
  minPoolPerRole: 5,
  ownPoolScored: false,
  build: {
    // Gold that is usually spent outside the build (starting items, potions, wards, boots).
    reservedGold: 1500,
    // Share of completed legendary items that must come from the fun build.
    identityRatio: 0.6,
  },
};

export const POSITIONS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

export const LOCALES = {
  en: 'en_US', de: 'de_DE', es: 'es_ES', fr: 'fr_FR', zh: 'zh_CN', ja: 'ja_JP', ko: 'ko_KR',
};

export function publicConfig() {
  return {
    env: config.appEnv,
    rsoEnabled: config.rso.enabled,
    riotApiEnabled: config.riotApiEnabled,
    devLinkEnabled: config.devLinkEnabled,
    operator: config.operator || null,
    rules: {
      goldChance: RULES.goldChance,
      points: RULES.points,
      roleOnlyMinRoles: RULES.roleOnlyMinRoles,
      challengeTtlHours: RULES.challengeTtlHours,
      expiryGraceMinutes: RULES.expiryGraceMinutes,
      teamSizes: RULES.teamSizes,
      minPoolPerRole: RULES.minPoolPerRole,
      ownPoolScored: RULES.ownPoolScored,
    },
  };
}
