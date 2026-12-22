'use strict';

const { loadConfig, createLogger } = require('../../../packages/shared/src');
const { createTelegramClient } = require('./telegram');
const { createHandlers } = require('./handlers');
const { createHealthServer } = require('./server');
const { createCatalog } = require('./catalog');
const { createCommerce } = require('./commerce');
const { createTemplates } = require('./templates');
const { createSupport } = require('./support');
const { createRepos } = require('./repos');
const { createOfferCatalog } = require('./offers');
const { runExpiryReminders } = require('./expiry');
const { runUnpaidReminders } = require('./reminders');
const { runAutoConfirm } = require('./payments');

const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const config = loadConfig(process.env, { requireFor: ['telegram'] });
  const logger = createLogger({ level: config.logLevel, service: 'vault-bot' });
  const telegram = createTelegramClient({ token: config.telegram.token });
  const state = { startedAt: Date.now(), lastPollAt: null, lastUpdateAt: null, pollErrors: 0 };
  const repos = createRepos();
  const catalog = createOfferCatalog({ base: createCatalog(), repos });
  const commerce = createCommerce({ catalog });
  const reminded = new Set();
  const usedTxIds = new Set();
  // Payment sources are attached here once a rail is approved. With PAYMENT_PROVIDER=none, nothing is auto-confirmed.
  const paymentSource = config.payments.provider === 'none' ? null : null;
  const handlers = createHandlers({
    ownerId: config.telegram.ownerId,
    api: telegram,
    catalog,
    commerce,
    templates: createTemplates(),
    support: createSupport(),
    repos,
    startedAt: state.startedAt,
    logger,
  });

  const port = config.api.port;
  const server = createHealthServer({ state });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  logger.info('health endpoint listening', { host: '127.0.0.1', port });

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
