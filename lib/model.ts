// Token Radar, model radar-3: one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol the snapshot records as pre-token AND launchable:
// a protocol whose record carries no token (no market cap, no CoinGecko id, no symbol)
// and which is not a wrapped, staked or bridged product of a token that already trades,
// not a centralised exchange, not a versioned copy (a name ending in V2, 2.0 and the
// like) and not named after an exchange. That is the house watchlist's own rule,
// applied to the whole snapshot instead of only to the $50M floor: the watchlist
// is the floor, never the ceiling, so the board adds every other protocol the rule
// keeps. The rest of the snapshot is set aside with its reason and counted on the
// dashboard, never silently dropped: 758 protocols in, every one accounted for.
//
// Implied value is fitted from the snapshot itself, never from a hand-kept list of
// names. For a protocol p:
//
//   multiple(p) = the median market-cap / TVL of the live-token protocols in p's
//                 own category, winsorized at the 10th/90th percentile and shrunk
//                 toward the global median when the category has few comparables:
//                 (n * median + 5 * global) / (n + 5). Fewer than 3 comparables
//                 and the category falls back to the global median outright.
//                 The multiple is clamped to [0.02, 1.00].
//   growth(p)   = 1 + clamp(change_7d, -20, +20) / 100   (no 7d change: 1.00)
//   age(p)      = 1 + 0.05 * min(age_years, 4)           (no listing date: 1.00)
//   odds(p)     = the share of protocols in p's category that already record a
//                 token, shrunk toward 1/2 when the category is small:
//                 (k * rate + 3 * 0.5) / (k + 3), plus 0.10 * min(age_years, 3) / 3
//                 for a protocol that has run longer with no token, clamped
//                 to [0.05, 0.95]. The odds are the peers' own record, not a guess.
//   implied(p)  = round(tvl_usd * multiple * growth * age * odds), at least $1.
//
// The same function scores every row, and the same function runs again on a future
// snapshot, so the radar finds the next launches early instead of re-ranking
// yesterday's list. The fit is tested twice held-out: the live-token comparables
// are split in two by a hash of their slug, the multiples are fitted on one half
// and used to predict the other half's market caps, then the halves swap. Both
// median absolute log errors are printed into the dashboard, so a reader can see
// exactly how much the multiples can be trusted.

/** One protocol entry: exactly the ten fields the sealed input carries. */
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

/** The model's constants, as the dashboard states them. */
export interface ModelConstants {
  winsor_low: number;
  winsor_high: number;
  shrink_weight: number;
  min_comparables: number;
  multiple_floor: number;
  multiple_cap: number;
  growth_cap: number;
  age_step: number;
  age_cap_years: number;
  odds_shrink_weight: number;
  odds_age_bonus: number;
  odds_age_years: number;
  odds_floor: number;
  odds_cap: number;
}

export const MODEL: ModelConstants = {
  winsor_low: 0.1,
  winsor_high: 0.9,
  shrink_weight: 5,
  min_comparables: 3,
  multiple_floor: 0.02,
  multiple_cap: 1.0,
  growth_cap: 20,
  age_step: 0.05,
  age_cap_years: 4,
  odds_shrink_weight: 3,
  odds_age_bonus: 0.1,
  odds_age_years: 3,
  odds_floor: 0.05,
  odds_cap: 0.95,
};

/** This entry's model version, shown on the dashboard. */
export const MODEL_VERSION = 'radar-3';

/** One fitted multiple: the value, how many comparables fitted it, and whether the
 *  category had enough comparables to fit its own or fell back to the global one. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  comparables: number;
  fitted: boolean;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  implied_value_usd: number;
  farm_steps: string[];
}

/** One dashboard row: the board row plus the model's terms, the farm plan's
 *  costed steps, and the verdict the dashboard shows. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  implied_value_usd: number;
  multiple: number;
  multiple_comparables: number;
  multiple_fitted: boolean;
  growth: number;
  age_factor: number;
  odds: number;
  odds_base: number;
  watchlist: boolean;
  verdict: string;
  fee_usd: number;
  hours: number;
  capital_usd: number;
  farm_steps: FarmStep[];
}

/** One farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** Why a protocol is set aside instead of ranked. */
export interface SetAside {
  reason: string;
  count: number;
  examples: string[];
}

/** Everything the dashboard needs, written out as data.js beside the page. */
export interface RadarData {
  model_version: string;
  as_of: string;
  floor_usd: number;
  total_protocols: number;
  rows: RadarRow[];
  watchlist_total: number;
  watchlist_covered: number;
  live_count: number;
  set_aside: SetAside[];
  multiples: CategoryMultiple[];
  global_multiple: number;
  validation: { a_to_b: number; b_to_a: number; comparables: number };
  integrity: { ranks_ok: boolean; values_ok: boolean; steps_ok: boolean; coverage_ok: boolean };
}

export class SnapshotError extends Error {}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days between the snapshot's date and a listing date, or null. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

export function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
}

/** Winsorize: pull the tails in to the given percentiles so one outlier
 *  protocol cannot set a whole category's multiple. */
export function winsorize(values: number[], low = MODEL.winsor_low, high = MODEL.winsor_high): number[] {
  const s = [...values].sort((x, y) => x - y);
  const n = s.length;
  if (n < 3) return s;
  const lo = s[Math.max(0, Math.floor(n * low))]!;
  const hi = s[Math.min(n - 1, Math.floor(n * high))]!;
  return s.map((v) => Math.min(Math.max(v, lo), hi));
}

/** The live-token comparables: protocols that record a token with a market cap
 *  and a TVL, so a market-cap / TVL ratio exists for them. */
export function comparables(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) =>
      (p.gecko_id !== null || p.symbol !== null) &&
      p.mcap_usd !== null && p.mcap_usd > 0 &&
      p.tvl_usd > 0,
  );
}

/** Fit one multiple per category from the comparables, with the global median
 *  as the fallback. Returns the fitted table and the global multiple. */
export function fitMultiples(snapshot: Snapshot): { byCategory: Map<string, CategoryMultiple>; overall: number } {
  const comps = comparables(snapshot);
  const all = winsorize(comps.map((p) => p.mcap_usd! / p.tvl_usd));
  const overall = median(all);
  const byCat = new Map<string, number[]>();
  for (const p of comps) {
    const key = p.category ?? '(none)';
    const list = byCat.get(key) ?? [];
    list.push(p.mcap_usd! / p.tvl_usd);
    byCat.set(key, list);
  }
  const byCategory = new Map<string, CategoryMultiple>();
  for (const [cat, values] of byCat) {
    const w = winsorize(values);
    if (w.length >= MODEL.min_comparables) {
      const med = median(w);
      const shrunk = (w.length * med + MODEL.shrink_weight * overall) / (w.length + MODEL.shrink_weight);
      byCategory.set(cat, {
        category: cat,
        multiple: Math.min(Math.max(shrunk, MODEL.multiple_floor), MODEL.multiple_cap),
        comparables: w.length,
        fitted: true,
      });
    }
  }
  return { byCategory, overall };
}

export function multipleFor(
  category: string | null,
  fit: { byCategory: Map<string, CategoryMultiple>; overall: number },
): { multiple: number; comparables: number; fitted: boolean } {
  const entry = category === null ? undefined : fit.byCategory.get(category);
  if (entry !== undefined) return { multiple: entry.multiple, comparables: entry.comparables, fitted: true };
  return { multiple: fit.overall, comparables: 0, fitted: false };
}

/** The share of protocols in a category that already record a token, shrunk
 *  toward 1/2 when the category is small. */
export function tokenRate(category: string | null, snapshot: Snapshot): { base: number; size: number } {
  const peers = snapshot.protocols.filter((p) => (p.category ?? '(none)') === (category ?? '(none)'));
  const size = peers.length;
  if (size === 0) return { base: 0.5, size: 0 };
  const rate = peers.filter((p) => p.gecko_id !== null || p.symbol !== null).length / size;
  const base = (size * rate + MODEL.odds_shrink_weight * 0.5) / (size + MODEL.odds_shrink_weight);
  return { base, size };
}

/** The odds a protocol launches a token, from its peers' record plus a small
 *  bonus for having run longer with no token. */
export function launchOdds(p: SnapshotProtocol, snapshot: Snapshot, ageY: number | null): { odds: number; base: number } {
  const { base } = tokenRate(p.category, snapshot);
  const bonus = ageY === null ? 0 : (MODEL.odds_age_bonus * Math.min(ageY, MODEL.odds_age_years)) / MODEL.odds_age_years;
  const odds = Math.min(Math.max(base + bonus, MODEL.odds_floor), MODEL.odds_cap);
  return { odds, base };
}

export function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  return 1 + Math.max(-MODEL.growth_cap, Math.min(MODEL.growth_cap, change7d)) / 100;
}

export function ageFactor(ageY: number | null): number {
  if (ageY === null) return 1;
  return 1 + MODEL.age_step * Math.min(ageY, MODEL.age_cap_years);
}

/** The implied value of a protocol's launch, with every term exposed. */
export function impliedValue(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  fit: { byCategory: Map<string, CategoryMultiple>; overall: number },
): {
  value: number;
  multiple: number;
  multipleComparables: number;
  multipleFitted: boolean;
  growth: number;
  ageFactor: number;
  odds: number;
  oddsBase: number;
  ageYears: number | null;
} {
  const days = ageDays(snapshot.as_of, p.listed_at);
  const ageY = days === null ? null : days / 365.25;
  const m = multipleFor(p.category, fit);
  const growth = growthFactor(p.change_7d);
  const ageF = ageFactor(ageY);
  const { odds, base } = launchOdds(p, snapshot, ageY);
  const value = Math.max(1, Math.round(p.tvl_usd * m.multiple * growth * ageF * odds));
  return {
    value,
    multiple: m.multiple,
    multipleComparables: m.comparables,
    multipleFitted: m.fitted,
    growth,
    ageFactor: ageF,
    odds,
    oddsBase: base,
    ageYears: ageY,
  };
}

/** A protocol records no token when its record carries neither a CoinGecko id
 *  nor a symbol. That is the record's word, never proof it has none. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Why a protocol is not rankable, or null when it is. The rule is the house
 *  watchlist's own, applied to the whole snapshot: no token recorded, and not
 *  a wrapped, staked or bridged product of a token that already trades. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return 'records a token';
  const cat = p.category ?? '';
  if (EXCLUDED_CATEGORIES.has(cat) || cat.toLowerCase().includes('bridge')) return 'wrapped, staked or bridged product';
  if (VERSION_TAIL.test(p.name)) return 'versioned copy';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped, staked or bridged product';
  if (EXCHANGE_NAMES.some((n) => p.name.startsWith(n))) return 'named after an exchange';
  return null;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return exclusionReason(p) === null;
}

/** Split the comparables in two by a hash of the slug, fit the multiples on
 *  one half, and predict the other half's market caps. The median absolute
 *  log error says how much the fitted multiples can be trusted. */
export function heldOutValidation(snapshot: Snapshot): { aToB: number; bToA: number; comparables: number } {
  const comps = comparables(snapshot);
  const hash = (slug: string): number => {
    let h = 0;
    for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
    return h;
  };
  const halfA = comps.filter((p) => hash(p.slug) % 2 === 0);
  const halfB = comps.filter((p) => hash(p.slug) % 2 === 1);
  const error = (train: SnapshotProtocol[], test: SnapshotProtocol[]): number => {
    const sub: Snapshot = { ...snapshot, protocols: train };
    const fit = fitMultiples(sub);
    const errs: number[] = [];
    for (const p of test) {
      const m = multipleFor(p.category, fit);
      const predicted = p.tvl_usd * m.multiple;
      if (predicted > 0 && p.mcap_usd !== null && p.mcap_usd > 0) {
        errs.push(Math.abs(Math.log(predicted / p.mcap_usd)));
      }
    }
    return errs.length === 0 ? 0 : median(errs);
  };
  return { aToB: error(halfA, halfB), bToA: error(halfB, halfA), comparables: comps.length };
}
