'use strict';

const limits = require('./limits');
const ports = require('./ports');
const envFile = require('./envFile');
const provision = require('./provision');
const build = require('./build');

module.exports = { ...limits, ...ports, ...envFile, ...provision, ...build };
