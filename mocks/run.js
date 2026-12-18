'use strict';

// Run one mock:  node mocks/run.js electroco|aquaco|topupnet [port]
// Demo defaults come from env so docker compose can set them.

const { MockState, listen } = require('./common');
const { createElectroCoMock } = require('./electroco-mock');
const { createAquaCoMock } = require('./aquaco-mock');
const { createTopUpNetMock, TopUpState } = require('./topupnet-mock');

const [name, portArg] = process.argv.slice(2);
const mode = process.env.MOCK_MODE || 'success';
const delaySeconds = Number(process.env.MOCK_DELAY_SECONDS || (name === 'aquaco' ? 3 : 0));

const builders = {
  electroco: () => createElectroCoMock(new MockState({ mode, delaySeconds }), { secret: process.env.MOCK_ELECTROCO_SECRET || 'dev-secret' }),
  aquaco: () => createAquaCoMock(new MockState({ mode: mode === 'success' && delaySeconds ? 'delay' : mode, delaySeconds })),
  topupnet: () => createTopUpNetMock(new TopUpState({
    mode, callbackDelayMs: Number(process.env.MOCK_CALLBACK_DELAY_SECONDS || 5) * 1000, callbackToken: process.env.MOCK_CALLBACK_TOKEN || null
  }))
};

if (!builders[name]) {
  console.error('usage: node mocks/run.js electroco|aquaco|topupnet [port]');
  process.exit(2);
}
listen(builders[name](), Number(portArg || { electroco: 9001, aquaco: 9002, topupnet: 9003 }[name]), '0.0.0.0')
  .then((port) => console.log(`${name} mock listening on ${port} (mode=${mode})`));
