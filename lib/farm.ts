// Token Radar, farm plans (radar-3): every ranked protocol gets a concrete plan
// to farm it, with what each step costs and how long it takes.
//
// A plan is derived from the protocol's own record, never from a hand-kept
// list of names: the category picks the action, the chains pick the gas costs,
// the TVL picks the position size, the age picks the hold. The same function
// writes every plan, and the same function runs again on a future snapshot.
//
// Money: `capital` is the position size, not a fee — it stays the farmer's and
// comes back when the position closes. `fee` is gas and is spent. Gas figures
// are rough per-transaction estimates for each chain, stated as estimates on
// the dashboard. Times are wall-clock minutes for the farmer, not yield.

import type { FarmStep, SnapshotProtocol } from './model.ts';

/** Rough gas per transaction, in USD, by chain. Estimates only. */
const CHAIN_GAS_USD: Record<string, number> = {
  Ethereum: 3.0,
  Arbitrum: 0.15,
  Base: 0.05,
  Optimism: 0.1,
  Solana: 0.01,
  'Binance Smart Chain': 0.2,
  Binance: 0.2,
  Avalanche: 0.3,
  Polygon: 0.05,
  'Hyperliquid L1': 0.05,
  Monad: 0.05,
  Berachain: 0.05,
  Sonic: 0.05,
  Sei: 0.05,
  Sui: 0.05,
  Aptos: 0.05,
  Linea: 0.1,
  Scroll: 0.1,
  zkSync: 0.1,
  Starknet: 0.2,
  Mantle: 0.05,
  Blast: 0.05,
  Mode: 0.05,
  Fraxtal: 0.05,
  Gnosis: 0.1,
  Fantom: 0.1,
  Tron: 0.5,
  'Bitcoin': 1.0,
  'Ethereum Classic': 0.05,
};

export function gasFor(chain: string): number {
  return CHAIN_GAS_USD[chain] ?? 0.5;
}

/** The position size, from the protocol's own TVL: big enough to matter to
 *  the protocol, small enough that one farmer can afford it. */
export function capitalFor(tvlUsd: number): number {
  return Math.min(2000, Math.max(50, Math.round(tvlUsd / 50_000)));
}

/** How long to hold: a season, longer for a protocol that has already run
 *  a long time with no token. */
export function holdDaysFor(ageYears: number | null): number {
  if (ageYears === null) return 90;
  if (ageYears >= 3) return 180;
  if (ageYears >= 1.5) return 120;
  return 90;
}

function money(n: number): string {
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

/** The category's one core action, in words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const name = p.name;
  const cat = (p.category ?? '').toLowerCase();
  if (cat.includes('dex') || cat.includes('leveraged farm')) {
    return `Provide ${money(capital)} of liquidity to ${name}'s main pool on ${chain} and keep the position open, so the protocol records you as a liquidity provider.`;
  }
  if (cat.includes('lend') && !cat.includes('uncollateralized')) {
    return `Deposit ${money(capital)} into ${name}'s lending market on ${chain}, then borrow a small amount against it and repay it, so the protocol records both a supply and a borrow.`;
  }
  if (cat.includes('uncollateralized')) {
    return `Lend ${money(capital)} through ${name} on ${chain} to a borrower the protocol underwrites, and leave the loan open for the full term.`;
  }
  if (cat.includes('yield aggregator')) {
    return `Deposit ${money(capital)} into ${name}'s top-yield vault on ${chain} and leave it compounding, so the protocol records a long vault position.`;
  }
  if (cat.includes('yield')) {
    return `Deposit ${money(capital)} into ${name}'s highest-yield strategy on ${chain} and keep it staked for the season.`;
  }
  if (cat.includes('rwa')) {
    return `Buy ${money(capital)} of ${name}'s tokenized real-world asset on ${chain} and hold it in your own wallet, so the protocol records a real holder.`;
  }
  if (cat.includes('risk curator')) {
    return `Allocate ${money(capital)} to a ${name} curator vault on ${chain} and leave it allocated, so the protocol records you as a curator depositor.`;
  }
  if (cat.includes('capital allocator')) {
    return `Deposit ${money(capital)} into ${name}'s allocator vault on ${chain} and let it route the capital, so the protocol records a depositor.`;
  }
  if (cat.includes('basis')) {
    return `Open a ${money(capital)} delta-neutral basis position through ${name} on ${chain} and hold it, so the protocol records an active basis trader.`;
  }
  if (cat.includes('derivative')) {
    return `Open a ${money(capital)} position on ${name}'s derivatives market on ${chain}, set a stop, and keep it open for the season.`;
  }
  if (cat.includes('cdp')) {
    return `Lock ${money(capital)} of collateral in ${name} on ${chain} and mint its stablecoin against it, then hold the minted coins for the season.`;
  }
  if (cat.includes('prediction')) {
    return `Place ${money(capital)} across several live markets on ${name} on ${chain}, spread over different outcomes, and hold the positions to resolution.`;
  }
  if (cat.includes('chain')) {
    return `Bridge ${money(capital)} to ${name} on ${chain} and use its native apps for a real swap and a real transfer, so the chain records an active user.`;
  }
  if (cat.includes('restak')) {
    return `Restake ${money(capital)} through ${name} on ${chain} and keep the restaked position open for the season.`;
  }
  if (cat.includes('staking pool')) {
    return `Stake ${money(capital)} in ${name}'s pool on ${chain} and keep it staked for the season.`;
  }
  if (cat.includes('liquid')) {
    return `Deposit ${money(capital)} into ${name} on ${chain}, take the liquid receipt token, and use it once in another protocol.`;
  }
  if (cat.includes('payment')) {
    return `Send ${money(capital)} of real payments through ${name} on ${chain}, split over several weeks, so the protocol records a repeat payer.`;
  }
  if (cat.includes('insurance')) {
    return `Buy ${money(capital)} of cover from ${name} on ${chain} for a position you already hold, and keep the cover active for the season.`;
  }
  if (cat.includes('governance')) {
    return `Lock ${money(capital)} of voting power in ${name} on ${chain} and vote in its next two proposals.`;
  }
  if (cat.includes('farm')) {
    return `Deposit ${money(capital)} into ${name}'s farm on ${chain} and keep it staked for the season.`;
  }
  return `Use ${name} on ${chain} with ${money(capital)}: run its core action once end to end, then repeat it weekly.`;
}

/** The verdict: what the numbers say about farming this protocol. */
export function verdictFor(impliedUsd: number, odds: number): string {
  if (impliedUsd >= 25_000_000 && odds >= 0.5) return 'Strong farm';
  if (impliedUsd >= 5_000_000 && odds >= 0.3) return 'Worth farming';
  if (impliedUsd >= 1_000_000) return 'Farm if you use it';
  return 'Low conviction';
}

/** A protocol's farm plan: six steps, each an action with a cost and a time.
 *  The plan is derived from the protocol's category, chains, TVL and age. */
export function farmSteps(p: SnapshotProtocol, ageYears: number | null): FarmStep[] {
  const chains = p.chains.length > 0 ? p.chains : ['Ethereum'];
  const chain = chains[0]!;
  const second = chains.length > 1 ? chains[1]! : null;
  const capital = capitalFor(p.tvl_usd);
  const gas = gasFor(chain);
  const hold = holdDaysFor(ageYears);
  const steps: FarmStep[] = [
    {
      text: `Open ${p.name} on ${chain} and connect a wallet holding ${money(capital)} plus gas. Check the app loads, the pool or vault you will use shows a live TVL, and the protocol's docs name no token sale.`,
      cost: `about ${money(gas)} of gas`,
      time: '10 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `${money(capital)} of capital and about ${money(gas)} of gas`,
      time: '15 minutes',
    },
  ];
  if (second !== null) {
    steps.push({
      text: `Repeat the same position on ${second} with half the capital, ${money(Math.round(capital / 2))}, so the farm spans two chains the protocol runs on and a second chain's snapshot catches you.`,
      cost: `${money(Math.round(capital / 2))} of capital and about ${money(gasFor(second))} of gas`,
      time: '10 minutes',
    });
  } else {
    steps.push({
      text: `Open a second, smaller position of ${money(Math.round(capital / 2))} in the protocol's other main pool or vault on ${chain}, so the farm is not a single position a snapshot can miss.`,
      cost: `${money(Math.round(capital / 2))} of capital and about ${money(gas)} of gas`,
      time: '10 minutes',
    });
  }
  steps.push(
    {
      text: `Use the protocol again every week: repeat its core action once, even a small one, so the record shows a repeat user rather than a single visit.`,
      cost: `about ${money(gas)} of gas a week`,
      time: '10 minutes a week',
    },
    {
      text: `Keep every position open for at least ${hold} days. Do not close early: points and airdrop snapshots usually reward time-weighted balances, and an early exit can zero a season of farming.`,
      cost: 'no extra cost',
      time: `${hold} days of holding`,
    },
    {
      text: `Write down the entry date, the amounts and the transaction hashes, set a calendar reminder for 30 days out, and check then for an announced token, points program or snapshot. Exit only after the season ends or a token is announced.`,
      cost: 'no extra cost',
      time: '15 minutes',
    },
  );
  return steps;
}

/** The plan as the board.json row carries it: each step as one string. */
export function stepText(step: FarmStep): string {
  return `${step.text} (Cost: ${step.cost}; time: ${step.time}.)`;
}
