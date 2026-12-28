'use strict';

const { AppError, ErrorCodes } = require('./errors');

const PLACEHOLDER = /^REPLACE_ME$/;

/**
 * Parses and validates environment configuration.
 * Missing or placeholder values are reported by name only, never by value.
 * @param {NodeJS.ProcessEnv} env
 * @param {{ requireFor?: string[] }} [opts] groups that must be fully configured
 *   e.g. ['telegram', 'database', 'secrets']
 */
function loadConfig(env = process.env, opts = {}) {
  const groups = {
    telegram: ['TELEGRAM_BOT_TOKEN', 'OWNER_TELEGRAM_ID', 'TELEGRAM_WEBHOOK_SECRET'],
    database: ['DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
    secrets: ['SECRETS_MASTER_KEY'],
    api: ['API_INTERNAL_TOKEN'],
  };

  const missing = [];
  for (const group of opts.requireFor || []) {
    for (const key of groups[group] || []) {
      const v = env[key];
      if (!v || PLACEHOLDER.test(v)) missing.push(key);
    }
  }
  if (missing.length) {
    throw new AppError(
      ErrorCodes.VALIDATION,
      `Missing required configuration: ${missing.join(', ')}`,
      { missing },
    );
  }

  const int = (key, fallback) => {
    const raw = env[key];
    if (raw === undefined || raw === '') return fallback;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n)) {
      throw new AppError(ErrorCodes.VALIDATION, `${key} must be an integer`);
    }
    return n;
  };

  const ownerId = env.OWNER_TELEGRAM_ID;
  if (ownerId && !PLACEHOLDER.test(ownerId) && !/^\d+$/.test(ownerId)) {
    throw new AppError(ErrorCodes.VALIDATION, 'OWNER_TELEGRAM_ID must be numeric');
  }

  return Object.freeze({
    nodeEnv: env.NODE_ENV || 'development',
    logLevel: env.LOG_LEVEL || 'info',
    telegram: Object.freeze({
      token: env.TELEGRAM_BOT_TOKEN,
      ownerId: ownerId ? BigInt(ownerId) : null,
      adminIds: (env.ADMIN_TELEGRAM_IDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => BigInt(s)),
      webhookUrl: env.TELEGRAM_WEBHOOK_URL || null,
      webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,
    }),
    database: Object.freeze({
      url: env.DATABASE_URL,
      supabaseUrl: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    }),
    secrets: Object.freeze({
      masterKey: env.SECRETS_MASTER_KEY,
      keyVersion: int('SECRETS_KEY_VERSION', 1),
    }),
    api: Object.freeze({
      port: int('API_PORT', 3000),
      internalToken: env.API_INTERNAL_TOKEN,
      rateLimitPerMinute: int('RATE_LIMIT_PER_MINUTE', 60),
    }),
    payments: Object.freeze({
      provider: env.PAYMENT_PROVIDER || 'none',
      // UPI auto-verification: polls a Gmail inbox for the UPI app's own
      // "payment received" emails and matches them to an open order by exact
      // amount. Off unless all three of these are set.
      upiId: env.UPI_ID || null,
      upiMailHost: env.UPI_MAIL_HOST || 'imap.gmail.com',
      upiMailUser: env.UPI_MAIL_USER || null,
      upiMailAppPassword: env.UPI_MAIL_APP_PASSWORD || null,
      upiMailSender: env.UPI_MAIL_SENDER || 'famapp',
      // Binance Pay auto-verification: the customer sends only the Binance
      // transaction ID; it's looked up in the shop's own signed Pay history
      // and checked field-by-field. Off unless the API key/secret are set.
      binancePayId: env.BINANCE_PAY_ID || null,
      binanceApiKey: env.BINANCE_API_KEY || null,
      binanceApiSecret: env.BINANCE_API_SECRET || null,
      binanceApiBaseUrl: env.BINANCE_API_BASE_URL || 'https://api.binance.com',
      // Plans are priced in INR paise; Binance Pay settles in USDT, so a
      // manual, owner-set conversion rate is needed to know how much USDT a
      // given INR order is worth. Updated by the owner as the rate moves.
      inrPerUsdt: Number.parseFloat(env.INR_PER_USDT || '0') || null,
    }),
    platform: Object.freeze({
      reserveCpu: Number.parseFloat(env.PLATFORM_RESERVE_CPU || '0.5'),
      reserveMemoryMb: int('PLATFORM_RESERVE_MEMORY_MB', 1024),
      reserveDiskGb: int('PLATFORM_RESERVE_DISK_GB', 5),
      deploymentDataRoot: env.DEPLOYMENT_DATA_ROOT || '/var/lib/vault-botfather/deployments',
      // The VPS's own total CPU cores / RAM, so deployments can be refused once the host
      // would be overcommitted. Unset (null) until the owner sets both — capacity is not
      // enforced until then, matching every other optional safety rail in this file.
      totalCpu: env.HOST_TOTAL_CPU ? Number.parseFloat(env.HOST_TOTAL_CPU) : null,
      totalRamMb: int('HOST_TOTAL_RAM_MB', null),
    }),
    adminWeb: Object.freeze({
      // Read-only dashboard + log viewer for the owner. Binds to 127.0.0.1 only
      // regardless of this setting; reach it over an SSH tunnel or a later
      // nginx vhost of your own choosing. Unset password -> server stays off.
      port: int('ADMIN_WEB_PORT', 3711),
      password: env.ADMIN_WEB_PASSWORD || null,
    }),
    retention: Object.freeze({
      metricsDays: int('METRICS_RETENTION_DAYS', 30),
      errorLogDays: int('ERROR_LOG_RETENTION_DAYS', 14),
    }),
  });
}

module.exports = { loadConfig };
