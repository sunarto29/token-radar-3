// Token Radar, radar-3 (Node 22, standard library only).
//
// The program reads the sealed snapshot from /input/snapshot.json (or --input
// <file|dir>), fits the category multiples from the snapshot's own live-token
// comparables, scores every rankable pre-token protocol with the model in
// lib/model.ts, writes the ranked board to /output/board.json, writes the
// dashboard's data beside the page as /output/data.js, copies this
// repository's dashboard/ and screenshots/ to /output, and writes
// /output/dossier.json with the vendored make.fun library, exactly as the
// scorer rebuilds it.
//
// The run is deterministic: the same snapshot bytes always write the same
// output bytes. No network, no wall clock, no randomness anywhere in this
// file. The wall clock never enters a value: ages are counted from the
// snapshot's own as_of date.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MODEL_VERSION,
  ageDays,
  comparables,
  exclusionReason,
  fitMultiples,
  heldOutValidation,
  impliedValue,
  isRankable,
  type BoardRow,
  type RadarData,
  type RadarRow,
  type SetAside,
  type Snapshot,
  type SnapshotProtocol,
} from './lib/model.ts';
import { farmSteps, gasFor, capitalFor, stepText, verdictFor } from './lib/farm.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes,
 *  the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('snapshot is not JSON');
  }
  if (typeof raw !== 'object' || raw === null) throw new Error('snapshot is not an object');
  const doc = raw as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || typeof doc.floor_usd !== 'number' || !Array.isArray(doc.protocols) || !Array.isArray(doc.watchlist)) {
    throw new Error('snapshot misses as_of, floor_usd, protocols or watchlist');
  }
  return doc as unknown as Snapshot;
}

/** The board's own gate check, run before anything is written: ranks 1..N
 *  once each, values non-increasing, every watchlist slug covered, every
 *  farm plan 3 to 12 steps of 20 to 600 characters. */
function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, the gate wants 100 to 4000`;
  const seen = new Set<string>();
  let prev = Number.POSITIVE_INFINITY;
  for (const row of board) {
    if (seen.has(row.slug)) return `slug ${row.slug} appears twice`;
    seen.add(row.slug);
    if (row.rank < 1 || !Number.isInteger(row.rank)) return `row ${row.slug} has rank ${row.rank}`;
    if (row.implied_value_usd < 1 || !Number.isInteger(row.implied_value_usd)) return `row ${row.slug} has implied value ${row.implied_value_usd}`;
    if (row.implied_value_usd > prev) return `implied value rises at rank ${row.rank}`;
    prev = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `row ${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      const t = step.trim();
      if (t.length < 20 || t.length > 600) return `row ${row.slug} has a farm step of ${t.length} characters`;
    }
  }
  for (let i = 1; i <= board.length; i++) {
    if (!board.some((r) => r.rank === i)) return `rank ${i} is missing`;
  }
  for (const slug of snapshot.watchlist) {
    if (!seen.has(slug)) return `watchlist slug ${slug} is not on the board`;
  }
  return null;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const fit = fitMultiples(snapshot);
const validation = heldOutValidation(snapshot);

const watchlist = new Set(snapshot.watchlist);
const rankable = snapshot.protocols.filter(isRankable);
const scored = rankable.map((p) => ({ p, v: impliedValue(p, snapshot, fit) }));
scored.sort((a, b) => {
  if (b.v.value !== a.v.value) return b.v.value - a.v.value;
  if (b.p.tvl_usd !== a.p.tvl_usd) return b.p.tvl_usd - a.p.tvl_usd;
  return a.p.slug < b.p.slug ? -1 : 1;
});

const board: BoardRow[] = [];
const rows: RadarRow[] = [];
scored.forEach(({ p, v }, i) => {
  const steps = farmSteps(p, v.ageYears);
  const chains = p.chains.length > 0 ? p.chains : ['Ethereum'];
  const fee = gasFor(chains[0]!) * 15;
  const hours = Math.round(((10 + 15 + 10 + 10 * 12 + 15) / 60) * 10) / 10;
  board.push({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    implied_value_usd: v.value,
    farm_steps: steps.map(stepText),
  });
  rows.push({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_years: v.ageYears === null ? null : Math.round(v.ageYears * 10) / 10,
    implied_value_usd: v.value,
    multiple: v.multiple,
    multiple_comparables: v.multipleComparables,
    multiple_fitted: v.multipleFitted,
    growth: Math.round(v.growth * 1000) / 1000,
    age_factor: Math.round(v.ageFactor * 1000) / 1000,
    odds: Math.round(v.odds * 1000) / 1000,
    odds_base: Math.round(v.oddsBase * 1000) / 1000,
    watchlist: watchlist.has(p.slug),
    verdict: verdictFor(v.value, v.odds),
    fee_usd: Math.round(fee * 100) / 100,
    hours,
    capital_usd: capitalFor(p.tvl_usd),
    farm_steps: steps,
  });
});

const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// Set-aside accounting: every protocol not on the board, grouped by reason.
const asideByReason = new Map<string, SnapshotProtocol[]>();
for (const p of snapshot.protocols) {
  if (isRankable(p)) continue;
  const reason = exclusionReason(p) ?? 'unknown';
  const list = asideByReason.get(reason) ?? [];
  list.push(p);
  asideByReason.set(reason, list);
}
const setAside: SetAside[] = [...asideByReason.entries()]
  .sort((a, b) => b[1].length - a[1].length)
  .map(([reason, list]) => ({
    reason,
    count: list.length,
    examples: [...list].sort((x, y) => y.tvl_usd - x.tvl_usd).slice(0, 5).map((p) => p.slug),
  }));

const multiples = [...fit.byCategory.values()].sort((a, b) => b.comparables - a.comparables);
const liveCount = snapshot.protocols.filter((p: SnapshotProtocol) => p.gecko_id !== null || p.symbol !== null).length;

const radar: RadarData = {
  model_version: MODEL_VERSION,
  as_of: snapshot.as_of,
  floor_usd: snapshot.floor_usd,
  total_protocols: snapshot.protocols.length,
  rows,
  watchlist_total: snapshot.watchlist.length,
  watchlist_covered: snapshot.watchlist.filter((s) => board.some((r) => r.slug === s)).length,
  live_count: liveCount,
  set_aside: setAside,
  multiples,
  global_multiple: Math.round(fit.overall * 1000) / 1000,
  validation,
  integrity: {
    ranks_ok: board.every((r, i) => r.rank === i + 1),
    values_ok: board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1]!.implied_value_usd),
    steps_ok: board.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12),
    coverage_ok: snapshot.watchlist.every((s) => board.some((r) => r.slug === s)),
  },
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), `window.TOKEN_RADAR = ${JSON.stringify(radar)};\n`);

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashboardFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const comparablesCount = comparables(snapshot).length;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${comparablesCount} live comparables)\n` +
    `token radar: held-out median |log error| A->B ${validation.aToB.toFixed(3)}, B->A ${validation.bToA.toFixed(3)}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashboardFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
