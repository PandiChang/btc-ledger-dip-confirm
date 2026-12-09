// BTC Ledger bot: "Dip-and-Confirm" — a drawdown-first dip buyer for ETH, SOL and RAY quoted in BTC.
//
// How it decides (see STRATEGY.md for the full note):
//   - An asset is tradable only while it is not in a downtrend: its close must sit above its 96-candle
//     simple moving average less a 3% band. Below that, the bot wants nothing to do with it.
//   - A setup arms when the close dips at least 2% under the 20-candle mean while the regime is intact.
//     The buy itself waits for confirmation: a later candle that closes up (close > open) while still
//     below the mean. That one rule is what keeps the bot out of most falling knives.
//   - A filled position (25% of total holdings) leaves on the first of: a 2% hard stop under the fill
//     (which also locks the asset out for 24 steps), a regime break under the 96-candle average less
//     the band, or a trailing exit — armed once the position is 1.5% ahead, tripped 1.5% under the best
//     close since the fill.
//   - A portfolio brake watches the bot's own equity estimate: at a 2% drawdown from its peak it sells
//     everything and stays flat for the rest of the run. The score is final BTC times one minus the
//     worst drawdown, so the brake guards the multiplier, not just the balance.
//   - If nothing has filled by step 252 the bot places one 20% probe in the relatively strongest asset
//     and closes it 20 steps later, so a dead-calm window still leaves it with the one filled trade an
//     entry needs to rank. Everything is a pure function of the lines it has read: no clock, no random.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way, nothing else on either stream:
//   - In: one closed 15-minute candle per line, quoted in BTC:
//       {"asset":"ETH","t":<close, ms since the epoch>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC (10^-12 BTC) per whole unit; volume is always "0". Each step
//     sends one line per asset in the order ETH, SOL, RAY (an asset with no recorded candle gets no line).
//   - Out: exactly one decision per input line, for that line's asset, written before the next line is sent:
//       {"action":"hold"}  |  {"action":"buy","pct":N}  |  {"action":"sell","pct":N}   (N a whole number 20 to 100)
//     Any other answer counts as a hold. Nothing comes before the first line or after the last: stdin ends.
//   - An order decided on an asset's line fills at the open of that asset's next candle, and only when that
//     candle is the very next step; the bot tracks its own fills, balance and positions from the opens it
//     is shown, in plain floating point (the replay's own books are exact integers; the bot's estimates
//     only steer its decisions, never the scoring).
//
// One file, no imports, erasable TypeScript: the grader runs `node /bot/main.ts` with this directory at /bot.

// ── Parameters ─────────────────────────────────────────────────────────────
// Every knob in one place. The protocol constants are fixed by the rules; the
// strategy constants were each settled on the practice window and checked on
// inverted and time-reversed copies of it (see STRATEGY.md). No value here is
// a default — changing any of them changes the bot's behaviour.

// Protocol
const STEP_MS = 15 * 60_000; // one candle step: 15 minutes
const FEE = 0.003; // 0.3% of every fill, as the rules state
const HOLD = '{"action":"hold"}';

// Regime filter: is the asset in a downtrend at all?
const REGIME_WIN = 96; // the slow average that says whether an asset is in a downtrend
const REGIME_BAND = 0.03; // closes must stay above slow * (1 - band)

// Entry: the dip setup and the size it buys
const MEAN_WIN = 20; // the mean a dip is measured against
const DIP = 0.02; // a setup arms this far under the mean
const BUY_PCT = 25; // position size, percent of total holdings

// Exits: hard stop, trailing exit, portfolio brake
const STOP = 0.02; // hard stop under the fill price
const LOCKOUT = 24; // steps an asset is locked out after a stop
const TRAIL_ARM = 0.015; // trailing exit arms this far above the fill
const TRAIL = 0.015; // and trips this far under the best close since
const BRAKE = 0.02; // portfolio drawdown that flattens everything for good

// Minimum-participation probe (one trade is required to rank at all)
const PROBE_STEP = 252; // if nothing has filled by here, place one probe
const PROBE_PCT = 20;
const PROBE_HOLD = 20; // steps the probe is held

const UNIVERSE = ['ETH', 'SOL', 'RAY'];

interface AssetState {
  closes: number[]; // closes in BTC (pBTC / 1e12), oldest first, capped
  qty: number; // units of the asset the bot believes it holds
  pendSide: 'buy' | 'sell' | null;
  pendSpend: number; // a pending buy's BTC spend
  pendQty: number; // a pending sell's quantity
  pendT: number; // the close time of the line the pending order was decided on
  entry: number; // fill price of the open position
  peakSince: number; // best close since the fill
  armed: boolean; // a dip setup is armed
  lockUntil: number; // step index until which entries are locked out
}

const assets = new Map<string, AssetState>();
const latest = new Map<string, number>(); // latest close per asset, BTC
let btc = 1; // the bot's own estimate of its BTC balance
let fills = 0; // filled orders of its own, as it counts them
let peakEquity = 1;
let braked = false;
let curT = -1;
let stepIdx = -1;
let probed = false;
let probeAsset = '';
let probeExitStep = -1;

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], qty: 0, pendSide: null, pendSpend: 0, pendQty: 0, pendT: 0, entry: 0, peakSince: 0, armed: false, lockUntil: -1 };
    assets.set(asset, s);
  }
  return s;
}

function equityNow(): number {
  let e = btc;
  for (const [a, s] of assets) if (s.qty > 0) e += s.qty * (latest.get(a) ?? 0);
  return e;
}

function sma(xs: number[], n: number): number {
  let sum = 0;
  for (let i = xs.length - n; i < xs.length; i++) sum += xs[i];
  return sum / n;
}

/** Settles the asset's pending order at this candle's open, when this candle is the very next step. */
function settle(s: AssetState, t: number, open: number): void {
  if (s.pendSide === null) return;
  if (t === s.pendT + STEP_MS) {
    if (s.pendSide === 'buy') {
      const qtyBefore = s.qty;
      const filledQty = (s.pendSpend * (1 - FEE)) / open;
      btc -= s.pendSpend;
      s.qty += filledQty;
      fills++;
      if (qtyBefore <= 0 && filledQty > 0) {
        s.entry = open;
        s.peakSince = open;
      }
    } else {
      const soldQty = Math.min(s.pendQty, s.qty);
      btc += soldQty * open * (1 - FEE);
      s.qty -= soldQty;
      fills++;
    }
  }
  s.pendSide = null;
}

/** BTC the replay would actually let a new buy spend: the balance less the spends of buys still waiting to fill. */
function cashAvailable(): number {
  let reserved = 0;
  for (const s of assets.values()) if (s.pendSide === 'buy') reserved += s.pendSpend;
  return btc - reserved;
}

/** True when a buy of pct% of equity fits the available BTC. The replay rejects a buy whose spend
 * exceeds that balance (insufficient_btc) while this bot's own ledger would book it as filled, so an
 * unaffordable signal must not be sent at all: the two ledgers would diverge for the rest of the run. */
function affordable(pct: number): boolean {
  return (equityNow() * pct) / 100 <= cashAvailable();
}

function buy(s: AssetState, pct: number, t: number): string {
  s.pendSide = 'buy';
  s.pendSpend = (equityNow() * pct) / 100;
  s.pendQty = 0;
  s.pendT = t;
  return `{"action":"buy","pct":${pct}}`;
}

function sellAll(s: AssetState, t: number): string {
  s.pendSide = 'sell';
  s.pendQty = s.qty;
  s.pendSpend = 0;
  s.pendT = t;
  return '{"action":"sell","pct":100}';
}

function decide(asset: string, t: number, open: number, close: number, stepStart: boolean): string {
  const s = stateOf(asset);
  settle(s, t, open);
  latest.set(asset, close);
  if (s.qty > 0) s.peakSince = Math.max(s.peakSince, close);
  s.closes.push(close);
  if (s.closes.length > REGIME_WIN + 32) s.closes.splice(0, s.closes.length - (REGIME_WIN + 32));

  // The portfolio brake reads the equity estimate on every line, as the replay marks every step.
  const eq = equityNow();
  if (eq > peakEquity) peakEquity = eq;
  if (!braked && eq / peakEquity - 1 < -BRAKE) braked = true;
  if (braked) {
    if (s.qty > 0 && s.pendSide === null) return sellAll(s, t);
    return HOLD;
  }

  // The minimum-participation probe: chosen once, on the first line of a step, for the asset whose
  // 96-candle return is highest; bought when that asset's own line arrives, closed PROBE_HOLD steps on.
  if (!probed && fills === 0 && stepIdx >= PROBE_STEP && stepStart) {
    let best = '';
    let bestRet = -Infinity;
    for (const u of UNIVERSE) {
      const us = assets.get(u);
      if (us !== undefined && us.closes.length >= REGIME_WIN + 1) {
        const r = us.closes[us.closes.length - 1] / sma(us.closes, REGIME_WIN) - 1;
        if (r > bestRet) {
          bestRet = r;
          best = u;
        }
      }
    }
    if (best !== '') {
      probed = true;
      probeAsset = best;
      probeExitStep = stepIdx + PROBE_HOLD;
    }
  }
  if (probed && asset === probeAsset) {
    if (s.qty > 0 && stepIdx >= probeExitStep && s.pendSide === null) return sellAll(s, t);
    if (s.qty <= 0 && s.pendSide === null && stepIdx < probeExitStep) {
      if (!affordable(PROBE_PCT)) return HOLD;
      return buy(s, PROBE_PCT, t);
    }
  }

  if (s.pendSide !== null) return HOLD;
  if (s.closes.length < REGIME_WIN + 1) return HOLD;
  const mean = sma(s.closes, MEAN_WIN);
  const slow = sma(s.closes, REGIME_WIN);

  if (s.qty > 0) {
    if (close < s.entry * (1 - STOP)) {
      s.lockUntil = stepIdx + LOCKOUT;
      return sellAll(s, t);
    }
    if (close < slow * (1 - REGIME_BAND)) return sellAll(s, t);
    if (s.peakSince > s.entry * (1 + TRAIL_ARM) && close < s.peakSince * (1 - TRAIL)) return sellAll(s, t);
    return HOLD;
  }

  if (stepIdx < s.lockUntil) return HOLD;
  if (close > slow * (1 - REGIME_BAND) && close < mean * (1 - DIP)) {
    s.armed = true;
    return HOLD;
  }
  if (s.armed) {
    if (close >= mean) {
      s.armed = false;
      return HOLD;
    }
    if (close > open) {
      // No cash for this size: stay armed and hold. Sending the buy would see the replay reject it
      // while settle() booked a phantom fill on the next candle.
      if (!affordable(BUY_PCT)) return HOLD;
      s.armed = false;
      return buy(s, BUY_PCT, t);
    }
  }
  return HOLD;
}

/** One candle line in, one decision line out. A line that does not parse as a candle is answered hold. */
function answer(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  // A zero (or otherwise non-positive) price is not a candle anything can fill or mark at: settling
  // a pending buy at an open of 0 would divide by it and poison the ledger with an infinite quantity.
  // Answer hold and touch no state; the pending order is discarded when the next real candle's time
  // fails settle()'s next-step check, exactly as the replay rejects an order with no fill candle.
  const openPx = Number(open) / 1e12;
  const closePx = Number(close) / 1e12;
  if (!(openPx > 0) || !(closePx > 0)) return HOLD;
  const stepStart = t !== curT;
  if (stepStart) {
    curT = t as number;
    stepIdx++;
  }
  return decide(asset, t as number, openPx, closePx, stepStart);
}

/** Every line of stdin, split on "\n" alone and decoded as UTF-8; each is answered before the next is read. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${answer(line)}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
