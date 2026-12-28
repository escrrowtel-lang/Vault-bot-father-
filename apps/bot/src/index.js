'use strict';

const { loadConfig, createLogger } = require('../../../packages/shared/src');
const { createTelegramClient } = require('./telegram');
const { createHandlers } = require('./handlers');
const { createHealthServer } = require('./server');
const { createAdminServer } = require('./adminServer');
const { createCatalog } = require('./catalog');
const { createCommerce } = require('./commerce');
const { createSupport } = require('./support');
const { createRepos } = require('./repos');
const { createOfferCatalog } = require('./offers');
const { runExpiryReminders } = require('./expiry');
const { runUnpaidReminders } = require('./reminders');
const { runAutoConfirm } = require('./payments');
const { createPaymentWatchers } = require('./paymentWatchers');
const { createDeployments } = require('./deployments');
const { createDeployRunner } = require('./deployRunner');

const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const config = loadConfig(process.env, { requireFor: ['telegram'] });
  // ringSize keeps the last 500 redacted log records in memory so the admin panel can show them;
  // harmless to leave enabled even when the panel itself is off (ADMIN_WEB_PASSWORD unset).
  const logger = createLogger({ level: config.logLevel, service: 'vault-bot', ringSize: 500 });
  const telegram = createTelegramClient({ token: config.telegram.token });
  const state = { startedAt: Date.now(), lastPollAt: null, lastUpdateAt: null, pollErrors: 0 };
  const repos = createRepos();
  const catalog = createOfferCatalog({ base: createCatalog(), repos });
  const commerce = createCommerce({ catalog });
  const support = createSupport();
  const reminded = new Set();
  const usedTxIds = new Set();
  // Payment sources are attached here once a rail is approved. With PAYMENT_PROVIDER=none, nothing is auto-confirmed.
  const paymentSource = config.payments.provider === 'none' ? null : null;

  // Deployment pipeline: once a bot-licence order is paid, collects the customer's env
  // values and builds + runs that bot's own Docker image on the licence's plan resources.
  const deployments = createDeployments();
  const deployRunner = createDeployRunner();

  // UPI-email and Binance Pay automatic payment verification (see docs/PAYMENTS.md). Each
  // method is simply off until its own env vars are fully set; nothing here assumes either is.
  // notifyPaid is set up below, once `handlers` exists, so every payment path (owner click,
  // UPI auto-match, Binance submission) goes through the exact same onPaid logic.
  let onPaid = async () => {};
  const paymentWatchers = createPaymentWatchers({
    config: config.payments,
    commerce,
    logger,
    notifyPaid: async (purchase, licence) => onPaid(purchase, licence),
  });
  logger.info('payment auto-verification status', {
    upi: paymentWatchers.upiConfigured,
    binance: paymentWatchers.binanceConfigured,
  });
  const stopPaymentWatchers = paymentWatchers.start();

  const handlers = createHandlers({
    ownerId: config.telegram.ownerId,
    api: telegram,
    catalog,
    commerce,
    support,
    repos,
    paymentWatchers,
    deployments,
    deployRunner,
    hostCapacity: {
      totalCpu: config.platform.totalCpu,
      totalRamMb: config.platform.totalRamMb,
      reserveCpu: config.platform.reserveCpu,
      reserveMemoryMb: config.platform.reserveMemoryMb,
    },
    startedAt: state.startedAt,
    logger,
  });
  onPaid = handlers.onPaid;

  const port = config.api.port;
  const server = createHealthServer({ state });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  logger.info('health endpoint listening', { host: '127.0.0.1', port });

  // Read-only web admin panel (dashboard + log viewer), same process so it shares this
  // live in-memory state. Off by default: set ADMIN_WEB_PASSWORD to turn it on.
  let adminServer = null;
  if (config.adminWeb.password) {
    adminServer = createAdminServer({ password: config.adminWeb.password, commerce, support, repos, logger });
    await new Promise((resolve, reject) => {
      adminServer.once('error', reject);
      adminServer.listen(config.adminWeb.port, '127.0.0.1', resolve);
    });
    logger.info('admin panel listening', { host: '127.0.0.1', port: config.adminWeb.port });
  } else {
    logger.info('admin panel disabled (set ADMIN_WEB_PASSWORD to enable)');
  }

  let stopping = false;
  let offset = 0;
  let backoff = RETRY_MIN_MS;

  async function pollLoop() {
    while (!stopping) {
      try {
        const updates = await telegram.getUpdates({ offset, timeout: 25 });
        state.lastPollAt = Date.now();
        backoff = RETRY_MIN_MS;
        for (const update of updates) {
          offset = update.update_id + 1;
          try {
            await handlers.handleUpdate(update);
            state.lastUpdateAt = Date.now();
          } catch (err) {
            logger.error('handler failed', { updateId: update.update_id, message: err.message });
          }
        }
      } catch (err) {
        state.pollErrors += 1;
        logger.warn('telegram poll failed, retrying', { message: err.message, retryInMs: backoff });
        await sleep(backoff);
        backoff = Math.min(backoff * 2, RETRY_MAX_MS);
      }
    }
  }

  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    logger.info('shutting down', { signal });
    server.close(() => process.exit(0));
    adminServer?.close();
    stopPaymentWatchers();
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  const reminderTimer = setInterval(() => {
    runExpiryReminders({ commerce, api: telegram, now: new Date(), reminded })
      .then((sent) => sent.length && logger.info('expiry reminders sent', { count: sent.length }))
      .catch((err) => logger.warn('expiry reminder run failed', { message: err.message }));
  }, 6 * 60 * 60 * 1000);
  reminderTimer.unref();

  const unpaidTimer = setInterval(() => {
    runUnpaidReminders({ commerce, api: telegram, catalog, now: new Date(), reminded, hours: 6 })
      .then((sent) => sent.length && logger.info('unpaid order reminders sent', { count: sent.length }))
      .catch((err) => logger.warn('unpaid reminder run failed', { message: err.message }));
  }, 60 * 60 * 1000);
  unpaidTimer.unref();

  if (paymentSource) {
    setInterval(() => {
      runAutoConfirm({
        commerce,
        source: paymentSource,
        usedTxIds,
        onConfirmed: async ({ purchase, licence }) => {
          await telegram.sendMessage(
            Number(purchase.customerId),
            `Payment received for order #${purchase.id}. Licence ${licence.id} is active.`,
          );
        },
      }).catch((err) => logger.warn('auto payment check failed', { message: err.message }));
    }, 60 * 1000).unref();
  }

  logger.info('bot polling started', { ownerConfigured: config.telegram.ownerId !== null });
  await pollLoop();
}

main().catch((err) => {
  // Config errors list missing key names only; never print values.
  console.error(JSON.stringify({ level: 'error', message: err.message, missing: err.details?.missing }));
  process.exit(1);
});
