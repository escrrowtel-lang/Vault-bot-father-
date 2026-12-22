'use strict';

const path = require('node:path');

// Staging-only PM2 app. The name is unique to Vault BotFather so existing apps are never targeted.
// Start:   pm2 start apps/bot/ecosystem.config.cjs
// Stop:    pm2 stop vault-botfather-staging
// Logs:    pm2 logs vault-botfather-staging
module.exports = {
  apps: [
    {
      name: 'vault-botfather-staging',
      script: path.join(__dirname, 'src', 'index.js'),
      cwd: __dirname,
      node_args: `--env-file=${path.join(__dirname, '..', '..', '.env')}`,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 10,
      min_uptime: '20s',
      max_memory_restart: '300M',
      out_file: '/opt/vault-botfather/logs/bot-out.log',
      error_file: '/opt/vault-botfather/logs/bot-error.log',
      merge_logs: true,
      time: true,
      env: {
        NODE_ENV: 'staging',
      },
    },
  ],
};
