'use strict';

const core = require('./core');
const { createBinancePay } = require('./binancePay');
const { createUpiMailWatcher, testConnection: testUpiMailConnection } = require('./upiMailWatcher');

module.exports = {
  ...core,
  createBinancePay,
  createUpiMailWatcher,
  testUpiMailConnection,
};
