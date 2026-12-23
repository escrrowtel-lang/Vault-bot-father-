'use strict';

const limits = require('./limits');
const ports = require('./ports');
const envFile = require('./envFile');
const provision = require('./provision');

module.exports = { ...limits, ...ports, ...envFile, ...provision };
