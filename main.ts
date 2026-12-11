// Steady Runner: a deterministic paper-trading bot for the make.fun
// "Pump.fun 6h Paper Sprint: Free Entry Trading Bot Arena" bounty.
// The strategy lives in strategy.ts; the SDK shim is the kit's
// sdk/ts/makefun-bot.ts, vendored byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createRunner, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createRunner(DEFAULT_PARAMS));
