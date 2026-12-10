'use strict';

const { createWalletRouter } = require('./router');
const { createWalletHandlers, TOPUP_METHODS } = require('./handlers');
const { StaticTokenAuthenticator, extractBearerToken } = require('./auth');
const { SimulatedCardGateway } = require('./card-gateway');
const { ApiError, errorToResponse, STATUS_BY_WALLET_CODE } = require('./http-errors');

module.exports = {
  createWalletRouter,
  createWalletHandlers,
  TOPUP_METHODS,
  StaticTokenAuthenticator,
  extractBearerToken,
  SimulatedCardGateway,
  ApiError,
  errorToResponse,
  STATUS_BY_WALLET_CODE
};
