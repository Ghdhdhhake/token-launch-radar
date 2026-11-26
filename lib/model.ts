// The token radar's model: one sealed snapshot in, one ranked board of pre-token protocols out.
//
// The board's question is narrow: what would a protocol's token be worth if it issued one at the
// snapshot's figures, and how likely is a launch worth farming for? Nothing here reads a protocol's
// name to decide its score: the same functions score every row, from the snapshot's own numbers.
//
// The value model, in one pass (each factor is a function below, and the dashboard shows them all):
//
//   multiple     the mcap/TVL multiple of the protocols that already trade, grouped by category:
//                a category's own median when at least MIN_COMPS tokenized protocols price it,
//                else the median of the protocol's primary chain, else the global median. Every
//                comparable ratio is winsorized into [RATIO_FLOOR, RATIO_CAP] first, so one wild
//                print (a 400x market cap on a thin TVL) cannot price a whole category.
//   base_fdv     tvl_usd x multiple: the fully diluted value the comparables imply for this TVL.
//   momentum     a bounded read of change_7d: hot TVL growth is worth something, never everything.
//   maturity     how long the protocol has run with no token. A track record earns trust up to
//                about three years; past that, still having no token starts to argue the protocol
//                is built to run without one, and the factor eases back down.
//   breadth      each extra chain a protocol's TVL already spans is distribution a token would
//                inherit on day one, worth a small step per chain up to five.
//   probability  a launch-likelihood discount built from scale, growth, breadth and age: the
//                board prices an expected launch, not a certain one.
//   implied      round(base_fdv x momentum x maturity x breadth x probability), at least $1.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label: the dashboard names it, so a reader can tell one model from another. */
export const MODEL_VERSION = 'radar-2';

/** A comparable ratio is never trusted outside this band, however the market printed it. */
export const RATIO_FLOOR = 0.02;
export const RATIO_CAP = 3;
/** A category or chain median is only used when at least this many tokenized protocols price it. */
export const MIN_COMPS = 4;

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The middle value of a non-empty list, taken on a sorted copy so callers keep their order. */
function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A number held inside [lo, hi]. */
function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Round to 6 decimal places: enough for a multiple, and stable across runs and machines. */
function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Round to 4 decimal places, for the factors the dashboard shows. */
export function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

// ---------------------------------------------------------------- comparables

/** The mcap/TVL multiples of the protocols that already trade, grouped for fallback lookups. */
export interface CompTable {
  /** The median multiple over every tokenized protocol with a market cap and a TVL. */
  global: number;
  /** Category medians, only for categories with at least MIN_COMPS priced protocols. */
  byCategory: Map<string, number>;
  /** Primary-chain medians, only for chains with at least MIN_COMPS priced protocols. */
  byChain: Map<string, number>;
  /** How many tokenized protocols priced the table at all. */
  priced: number;
}

/** Whether a protocol's token already trades in the snapshot's record: it carries a market cap. */
export function isTokenized(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null && (p.gecko_id !== null || p.symbol !== null);
}

/**
 * Build the comparable table from the snapshot itself: every tokenized protocol with a market cap
 * contributes mcap/TVL, winsorized, to the global pool, its category's pool and its first chain's.
 */
export function comparableMultiples(snapshot: Snapshot): CompTable {
  const all: number[] = [];
  const catPools = new Map<string, number[]>();
  const chainPools = new Map<string, number[]>();
  const push = (map: Map<string, number[]>, key: string, v: number) => {
    const pool = map.get(key);
    if (pool === undefined) map.set(key, [v]);
    else pool.push(v);
  };
  for (const p of snapshot.protocols) {
    if (!isTokenized(p) || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd! / p.tvl_usd, RATIO_FLOOR, RATIO_CAP);
    all.push(ratio);
    if (p.category !== null) push(catPools, p.category, ratio);
    if (p.chains.length > 0) push(chainPools, p.chains[0]!, ratio);
  }
  const medians = (pools: Map<string, number[]>): Map<string, number> => {
    const out = new Map<string, number>();
    for (const key of [...pools.keys()].sort()) {
      const pool = pools.get(key)!;
      if (pool.length >= MIN_COMPS) out.set(key, round6(median(pool)));
    }
    return out;
  };
  return {
    global: all.length > 0 ? round6(median(all)) : 0.15,
    byCategory: medians(catPools),
    byChain: medians(chainPools),
    priced: all.length,
  };
}

/** Which pool priced a protocol: its category, its primary chain, or the whole market. */
export type MultipleSource = 'category' | 'chain' | 'global';

/** The multiple one protocol is priced at, and the pool it came from. */
export function compMultipleFor(table: CompTable, p: SnapshotProtocol): { multiple: number; source: MultipleSource } {
  if (p.category !== null) {
    const byCat = table.byCategory.get(p.category);
    if (byCat !== undefined) return { multiple: byCat, source: 'category' };
  }
  if (p.chains.length > 0) {
    const byChain = table.byChain.get(p.chains[0]!);
    if (byChain !== undefined) return { multiple: byChain, source: 'chain' };
  }
  return { multiple: table.global, source: 'global' };
}

// ---------------------------------------------------------------- factors

/**
 * Momentum: the seven-day TVL change, bounded. A protocol doubling its TVL in a week earns at most
 * x1.40 and one in free fall loses at most x0.80, so a single hot week never makes a ranking.
 */
export function momentumFactor(change7d: number | null): number {
  const c = clamp(change7d ?? 0, -40, 80);
  return round4(1 + (c / 100) * 0.5);
}

/**
 * Maturity: the age read both ways. The factor climbs from 0.84 at listing to 1.02 at two years as
 * the protocol proves it can run, holds to three years, then eases to 0.78 by six years: a protocol
 * that has run that long with no token is increasingly likely to be built to run without one. An
 * unlisted age is read as 540 days, near the middle of the climb.
 */
export function maturityFactor(age: number | null): number {
  const a = age ?? 540;
  if (a <= 730) return round4(0.84 + (a / 730) * 0.18);
  if (a <= 1095) return 1.02;
  return round4(Math.max(0.78, 1.02 - ((a - 1095) / 1095) * 0.24));
}

/** Breadth: TVL already spread over more chains is distribution a launch inherits, x1.05 a chain. */
export function breadthFactor(chainCount: number): number {
  return round4(1 + 0.05 * Math.min(Math.max(chainCount - 1, 0), 4));
}

/**
 * Launch probability: the discount for the launch not being certain, assembled from the record.
 * Scale argues a launch is worth doing (and worth an airdrop to defend), growth argues the team is
 * pushing, breadth argues there is a community to drop to; great age with no token argues the
 * opposite, and a protocol only weeks old has not yet shown enough to price confidently.
 */
export function launchProbability(p: SnapshotProtocol, age: number | null): number {
  let q = 0.5;
  if (p.tvl_usd >= 50_000_000) q += 0.12;
  if (p.tvl_usd >= 500_000_000) q += 0.06;
  if (p.change_7d !== null && p.change_7d > 5) q += 0.08;
  if (p.change_7d !== null && p.change_7d < -20) q -= 0.06;
  if (p.chains.length >= 3) q += 0.05;
  if (age !== null && age > 1825) q -= 0.12;
  if (age !== null && age < 90) q -= 0.04;
  return round4(clamp(q, 0.25, 0.85));
}

/** One protocol's full score: every factor, so the dashboard can show the arithmetic, not just the answer. */
export interface ScoreBreakdown {
  multiple: number;
  multiple_source: MultipleSource;
  base_fdv_usd: number;
  momentum: number;
  maturity: number;
  breadth: number;
  probability: number;
  age_days: number | null;
  implied_value_usd: number;
}

/** Score one pre-token protocol against the comparable table. */
export function scoreProtocol(p: SnapshotProtocol, table: CompTable, asOf: string): ScoreBreakdown {
  const age = ageDays(asOf, p.listed_at);
  const { multiple, source } = compMultipleFor(table, p);
  const baseFdv = p.tvl_usd * multiple;
  const momentum = momentumFactor(p.change_7d);
  const maturity = maturityFactor(age);
  const breadth = breadthFactor(p.chains.length);
  const probability = launchProbability(p, age);
  const implied = Math.max(1, Math.round(baseFdv * momentum * maturity * breadth * probability));
  return {
    multiple,
    multiple_source: source,
    base_fdv_usd: Math.round(baseFdv),
    momentum,
    maturity,
    breadth,
    probability,
    age_days: age,
    implied_value_usd: implied,
  };
}

// ---------------------------------------------------------------- selection

/** DefiLlama's version-marker rule: a name ending in a release is a later deployment of a protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Names that begin with an exchange's name are that exchange's own products. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
/** A whole word wrapped, staked or staking marks a product of an asset that already exists. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/**
 * Categories whose pre-token entries are asset plumbing: a wrapped or bridged form of an asset, or
 * a staking receipt for one. Above the watchlist floor the house kept them off its list for exactly
 * this reason, and a radar that prices WBTC as a future launch has misread the record.
 */
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'Stablecoin Wrapper',
]);

/** Whether a protocol records no token: both of the snapshot's token fields are null. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is an asset product rather than a protocol awaiting its own launch. */
export function isAssetProduct(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  return WRAPPED_WORD.test(p.name) || EXCHANGE_PREFIX.test(p.name);
}

/**
 * Whether the board may rank a protocol that is not on the watchlist. Every watchlist slug is
 * ranked regardless: the list is the house's own floor. Beyond it, the radar ranks protocols that
 * record no token, are not an exchange itself, and are not an asset product; below the floor a
 * versioned deployment still counts (a V2 is often the live product of a tokenless protocol),
 * while at or above the floor the board follows the watchlist's own caution and leaves versioned
 * deployments and asset products out.
 */
export function isRankableBeyondWatchlist(p: SnapshotProtocol, floorUsd: number): boolean {
  if (!recordsNoToken(p)) return false;
  if (p.category === 'CEX') return false;
  if (EXCHANGE_PREFIX.test(p.name) || WRAPPED_WORD.test(p.name)) return false;
  if (p.tvl_usd >= floorUsd) {
    if (VERSIONED.test(p.name)) return false;
    if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return false;
  }
  return true;
}

// ---------------------------------------------------------------- farm plans

/** Roughly what one transaction costs on a chain, in dollars: the tiers a farmer budgets by. */
const GAS_USD: Record<string, number> = {
  Ethereum: 12,
  Bitcoin: 6,
  Tron: 1,
  Solana: 0.1,
  Base: 0.4,
  Arbitrum: 0.4,
  Optimism: 0.4,
  Polygon: 0.3,
  Avalanche: 0.5,
  Binance: 0.3,
  Sui: 0.2,
  Aptos: 0.2,
  'Hyperliquid L1': 0.2,
  Monad: 0.2,
};

/** The gas cost of one transaction on a chain the table does not name: a mid-tier dollar. */
export function gasUsdFor(chain: string): number {
  return GAS_USD[chain] ?? 2;
}

/** How much capital one farm position needs, from the protocol's own TVL: bigger ponds, bigger ticket. */
export function capitalFor(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 500;
  if (tvlUsd >= 250_000_000) return 250;
  if (tvlUsd >= 50_000_000) return 150;
  if (tvlUsd >= 10_000_000) return 100;
  return 50;
}

/** How long a position must sit to count as real usage: younger protocols ask for a longer window. */
export function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 45;
  if (age < 730) return 30;
  return 21;
}

/** The playbook a category farms by: protocols in a group are farmed the same way, whatever their name. */
export function playbookFor(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp')) return 'lending';
  if (c.includes('dex')) return 'dexs';
  if (c.includes('derivative') || c.includes('option') || c.includes('perpetual')) return 'derivatives';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('staking') || c.includes('restak') || c.includes('btc')) return 'staking';
  if (c.includes('curator') || c.includes('allocator') || c.includes('collateral')) return 'curator';
  if (c.includes('yield') || c.includes('farm') || c.includes('basis') || c.includes('liquidity')) return 'yield';
  if (c.includes('rwa')) return 'rwa';
  if (c.includes('stable')) return 'stable';
  if (c.includes('prediction')) return 'prediction';
  if (c.includes('chain')) return 'chain';
  return 'generic';
}

/** The three middle pieces of each playbook: the core position, the recurring activity that keeps it qualifying, and what that activity costs and takes. */
const PLAYBOOK_STEPS: Record<string, { core: string; recur: string; recurCost: string; recurTime: string }> = {
  lending: {
    core: 'Supply ${cap} of USDC to {name} on {chain}, borrow about 40% against it and re-supply the borrow once, so the wallet shows both sides of the market.',
    recur: 'Rebalance the borrow weekly to keep the health factor above 1.6, and repay and re-borrow once a month so the activity spans several snapshots.',
    recurCost: '{gas} of gas a week',
    recurTime: '10 minutes a week',
  },
  dexs: {
    core: 'Add ${cap} of liquidity to {name}\'s busiest stable pool on {chain} and make ten small swaps through the same wallet in the first week.',
    recur: 'Swap small amounts through {name} weekly and re-centre the liquidity monthly; steady volume reads as usage, one big day reads as farming.',
    recurCost: '{gas} of gas a week',
    recurTime: '10 minutes a week',
  },
  derivatives: {
    core: 'Deposit ${cap} of USDC margin on {name} and open one small hedged position, long and short in equal size, so the account trades without directional risk.',
    recur: 'Roll the hedge weekly and keep the account\'s volume spread over at least eight separate weeks; volume streaks are what perps points programs count.',
    recurCost: '{gas} of gas a week',
    recurTime: '15 minutes a week',
  },
  bridge: {
    core: 'Bridge ${cap} of USDC from {chain2} to {chain} through {name}, then put the bridged funds to work in one app on the far side instead of bridging straight back.',
    recur: 'Bridge a smaller amount in the opposite direction once a month and vary the routes; round trips in both directions are the usage bridges record.',
    recurCost: '{gas} of gas a month',
    recurTime: '15 minutes a month',
  },
  staking: {
    core: 'Stake ${cap} of the chain\'s asset through {name} on {chain} and hold the receipt token, unstaked and unspent, so the position is provable.',
    recur: 'Add a small top-up stake monthly and claim rewards only when they appear on {name}\'s own page; compounding quietly beats churning the position.',
    recurCost: '{gas} of gas a month',
    recurTime: '5 minutes a month',
  },
  curator: {
    core: 'Deposit ${cap} into a {name} vault on {chain} whose curator publishes its strategy, and keep the vault shares in the farming wallet.',
    recur: 'Check the vault\'s allocation monthly and move only if the curator changes strategy; vault programs reward duration of deposit more than movement.',
    recurCost: 'no gas unless you move the position',
    recurTime: '10 minutes a month',
  },
  yield: {
    core: 'Deposit ${cap} into {name}\'s main vault on {chain} and leave auto-compounding on, so yield and any points accrue to the same wallet.',
    recur: 'Harvest or restake the yield once a month and top the position up after large TVL moves; a position that only shrinks reads as abandoned.',
    recurCost: '{gas} of gas a month',
    recurTime: '10 minutes a month',
  },
  rwa: {
    core: 'Mint ${cap} of {name}\'s yield asset on {chain} after its onboarding check, and hold the asset rather than trading it into a secondary pool.',
    recur: 'Hold through at least two full yield distributions and keep the onboarding documents; real-world-asset programs screen holders at distribution time.',
    recurCost: 'no gas to hold',
    recurTime: '5 minutes a month',
  },
  stable: {
    core: 'Mint ${cap} of the stable asset through {name} on {chain} against clean collateral, and hold or lend the minted amount rather than selling it at once.',
    recur: 'Adjust collateral monthly to keep the position safely above the liquidation line, and use the minted stable in one other protocol each month.',
    recurCost: '{gas} of gas a month',
    recurTime: '10 minutes a month',
  },
  prediction: {
    core: 'Fund ${cap} on {name} and place small positions on five liquid markets, sized so no single outcome costs more than a fifth of the stake.',
    recur: 'Trade two or three markets a week and let positions settle rather than selling early; settled volume is the record prediction markets keep.',
    recurCost: '{gas} of gas a week',
    recurTime: '15 minutes a week',
  },
  chain: {
    core: 'Bridge ${cap} to {chain} and hold a balance there, then use three native apps of the chain in the first week so the wallet reads as a resident, not a visitor.',
    recur: 'Keep a weekly transaction streak on {chain}: one swap, one transfer, one app interaction; chain-level programs count active weeks above raw volume.',
    recurCost: '{gas} of gas a week',
    recurTime: '10 minutes a week',
  },
  generic: {
    core: 'Deposit ${cap} of USDC into {name} on {chain} through its main product and keep the position open; a wallet that only visits and never holds rarely qualifies.',
    recur: 'Make one qualifying action a week, a deposit, a swap, a vote or a claim, and keep the streak unbroken for the whole holding window.',
    recurCost: '{gas} of gas a week',
    recurTime: '10 minutes a week',
  },
};

/** Fill a step template with one protocol's own figures. */
function fill(template: string, p: SnapshotProtocol, capital: number, gasText: string): string {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const chain2 = p.chains.length > 1 ? p.chains[1]! : 'Ethereum';
  return template
    .replaceAll('{name}', p.name)
    .replaceAll('{chain}', chain)
    .replaceAll('{chain2}', chain2)
    .replaceAll('{gas}', gasText)
    .replaceAll('${cap}', `$${capital}`);
}

/**
 * A protocol's farm plan: five steps, each stating the action, what it costs and how long it takes.
 * The plan is a function of the protocol's category (its playbook), its chains (gas and routes),
 * its TVL (the capital a position needs) and its age (the holding window) — never of its name
 * beyond naming the protocol the reader is farming.
 */
export function farmStepsFor(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasUsdFor(chain);
  const gasText = gas < 1 ? `about $${gas.toFixed(2)}` : `about $${Math.round(gas)}`;
  const capital = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const book = PLAYBOOK_STEPS[playbookFor(p.category)] ?? PLAYBOOK_STEPS.generic!;
  const steps = [
    `Set up a fresh wallet for ${p.name} on ${chain}; keep its seed phrase offline and never farm from an exchange wallet. Cost: ${gasText} of gas to fund and approve. Time: 10 minutes.`,
    `${fill(book.core, p, capital, gasText)} Cost: $${capital} of capital, ${gasText} of gas. Time: 20 minutes.`,
    `${fill(book.recur, p, capital, gasText)} Cost: ${fill(book.recurCost, p, capital, gasText)}. Time: ${book.recurTime}.`,
    `Hold for at least ${hold} days, and vote or claim on ${p.name}'s own pages whenever a snapshot or points check appears. Cost: the $${capital} stays in the position. Time: ${hold} days.`,
    `Log every transaction hash and date in a farm journal, and check ${p.name}'s announcements monthly for a points or token post. Cost: nothing. Time: 10 minutes a month.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

// ---------------------------------------------------------------- the board

/** One row of board.json: the ranked board's row, with the model's arithmetic on it. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    multiple: number;
    multiple_source: MultipleSource;
    base_fdv_usd: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    launch_probability: number;
  };
  farm_steps: string[];
}

/**
 * The ranked board: every watchlist slug, plus every other rankable pre-token protocol the
 * selection admits, scored by scoreProtocol and ranked by implied value, slug breaking ties so
 * two runs of the same snapshot write the same board byte for byte.
 */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const table = comparableMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => watch.has(p.slug) || isRankableBeyondWatchlist(p, snapshot.floor_usd));
  const scored = chosen.map((p) => ({ p, s: scoreProtocol(p, table, snapshot.as_of) }));
  scored.sort((a, b) => b.s.implied_value_usd - a.s.implied_value_usd || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    watchlist: watch.has(p.slug),
    age_days: s.age_days,
    implied_value_usd: s.implied_value_usd,
    model: {
      multiple: s.multiple,
      multiple_source: s.multiple_source,
      base_fdv_usd: s.base_fdv_usd,
      momentum_multiplier: s.momentum,
      maturity_multiplier: s.maturity,
      breadth_multiplier: s.breadth,
      launch_probability: s.probability,
    },
    farm_steps: farmStepsFor(p, s.age_days),
  }));
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, values and farm steps. */
export function validateBoard(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${i + 1} outvalues rank ${i}`;
  }
  if (board.length >= 2 && byRank[0]!.implied_value_usd === byRank[byRank.length - 1]!.implied_value_usd) {
    return 'every row shares one implied value: a board that ranks nothing by value is not a ranking';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has a farm step of ${len} characters`;
    }
  }
  return null;
}

// ---------------------------------------------------------------- dashboard data

/** One board row as the dashboard's data file carries it: compact keys, factors included, four steps. */
export interface DashRow {
  rank: number;
  slug: string;
  name: string;
  cat: string | null;
  chains: string[];
  tvl: number;
  chg7: number | null;
  age: number | null;
  val: number;
  wl: boolean;
  mult: number;
  mom: number;
  mat: number;
  brd: number;
  prob: number;
  steps: string[];
}

/** A farm step held to the dashboard's 200 characters: whole when it fits; else without its time tail; else cut on a sentence boundary, so it never ends mid-word. */
export function dashStep(step: string): string {
  if (step.length <= 200) return step;
  const noTime = step.replace(/ Time: [^.]*\.$/, '');
  if (noTime.length <= 200 && noTime.length >= 20) return noTime;
  const cut = step.slice(0, 200);
  const sentence = cut.lastIndexOf('. ');
  if (sentence > 100) return cut.slice(0, sentence + 1);
  const word = cut.lastIndexOf(' ');
  return `${(word > 120 ? cut.slice(0, word) : cut).trimEnd()}.`;
}

/** A board row's compact dashboard form. */
export function dashRow(row: BoardRow): DashRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    cat: row.category,
    chains: row.chains,
    tvl: row.tvl_usd,
    chg7: row.change_7d,
    age: row.age_days,
    val: row.implied_value_usd,
    wl: row.watchlist,
    mult: row.model.multiple,
    mom: row.model.momentum_multiplier,
    mat: row.model.maturity_multiplier,
    brd: row.model.breadth_multiplier,
    prob: row.model.launch_probability,
    steps: row.farm_steps.slice(0, 4).map(dashStep),
  };
}

/**
 * The dashboard's data file: one global, the meta on the first line and one row per line after it,
 * so the dossier's text cap shows the head of the data whole instead of cutting one giant line.
 */
export function rowsScript(board: BoardRow[], snapshot: Snapshot): string {
  const meta = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    model_version: MODEL_VERSION,
  };
  const lines = board.map((r) => JSON.stringify(dashRow(r)));
  return `window.RADAR=${JSON.stringify(meta).slice(0, -1)},"rows":[\n${lines.join(',\n')}\n]};\n`;
}

// ---------------------------------------------------------------- snapshot parsing

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}
