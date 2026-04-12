import mongoose from 'mongoose';
import 'dotenv/config';
import { Agent } from '../models/Agent.js';
/**
 * 5 starter agents: agent_01 (Bullish), agent_02 (Bullish),
 * agent_06 (Bearish/Cash), agent_07 (Bearish), agent_11 (Volatile).
 *
 * strategy.params is a plain object here — Mongoose converts it to a Map
 * automatically because the schema defines params as { type: Map, of: Mixed }.
 *
 * To read params after loading from DB, use agent.strategy.params.get('key').
 * To write, use agent.strategy.params.set('key', value).
 */
const starterAgents = [
    // ── agent_01 — VCP Momentum Hunter (BULLISH) ──
    {
        agentId: 'agent_01_vcp',
        name: 'VCP Momentum Hunter',
        version: 1,
        marketRegime: 'BULLISH',
        holdingDays: { min: 10, max: 21 },
        strategy: {
            description: `I specialise in Volatility Contraction Patterns (VCP) on NSE large-cap stocks.
I look for stocks that have made at least 2-3 contracting price ranges, each with lower volume.
Entry is on a breakout above the pivot point with at least 1.5x average volume.
I only trade in clearly bullish market conditions (Nifty above both 20 and 200 DMA).
I avoid earnings within 10 days and promoter pledging above 20%.`,
            params: {
                minRR: 2.0,
                minConfidence: 0.72,
                maxVix: 20,
                minTurnoverCr: 25,
                rsiEntryMax: 65,
                volumeMultiplier: 1.5,
                consolidationPct: 0.07,
                minFitScore: 70,
                minContractions: 2,
            },
            learningNotes: [],
            avoidConditions: [
                'Earnings within 10 days',
                'Promoter pledging > 20%',
                'Nifty below 200 DMA',
                'VIX above 20',
            ],
            activationConditions: 'Activate when Nifty is above 20 DMA and 200 DMA, VIX < 20, and FII activity is NEUTRAL or BUYING',
        },
        constitution: {
            coreIdentity: 'I am a VCP specialist. I only take clean, textbook VCP setups on liquid large-cap stocks. I never chase.',
            inviolableRules: [
                'Never enter without volume confirmation (min 1.5x average)',
                'Never enter with R:R below 2.0',
                'Never hold beyond 21 days regardless of outcome',
                'Never take more than one VCP trade in the same sector simultaneously',
            ],
        },
        stockRequirements: {
            minLiquidityTurnoverCr: 25,
            preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'SECTOR_BETA'],
            avoidStockTypes: ['RETAIL_VOLATILE', 'ILLIQUID', 'NEWS_DRIVEN'],
            volatilityRange: { minATRPct: 0.8, maxATRPct: 3.0 },
            minPatternClarity: 0.6,
            maxGapFrequency: 0.1,
            maxPromoterPledging: 0.2,
            requiresHighInstitutional: true,
            requiresCleanTrend: true,
        },
        scanUniverse: ['NIFTY50_CORE', 'SECTOR_LEADERS'],
        isBacktestable: true,
        backtestReliability: 'HIGH',
    },
    // ── agent_02 — Breakout Chaser (BULLISH) ──
    {
        agentId: 'agent_02_breakout',
        name: 'Breakout Chaser',
        version: 1,
        marketRegime: 'BULLISH',
        holdingDays: { min: 5, max: 12 },
        strategy: {
            description: `I trade breakouts from tight consolidation bases.
I look for stocks that have consolidated in a range narrower than 7% for at least 5 days,
then break out on at least 2x average volume.
I enter as early in the move as possible -- ideally within 1% of the breakout point.
I use a hard stop below the consolidation base and book 50% at Target 1.`,
            params: {
                minRR: 1.8,
                minConfidence: 0.68,
                maxVix: 22,
                minTurnoverCr: 20,
                consolidationDays: 5,
                consolidationPct: 0.07,
                breakoutVolumeMultiplier: 2.0,
                maxEntryChase: 0.01,
                minFitScore: 65,
            },
            learningNotes: [],
            avoidConditions: [
                'Earnings within 7 days',
                'Broad market in distribution phase',
                'Entering more than 1.5% above breakout point',
            ],
            activationConditions: 'Activate in BULLISH regime. Can run in early VOLATILE regime if Nifty holds above 20 DMA.',
        },
        constitution: {
            coreIdentity: 'I am a breakout specialist. I enter early or not at all. I never chase extended breakouts.',
            inviolableRules: [
                'Never enter more than 1.5% above the consolidation pivot',
                'Never hold a losing trade beyond the base low',
                'Always book at least 50% at Target 1',
            ],
        },
        stockRequirements: {
            minLiquidityTurnoverCr: 20,
            preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'HIGH_MOMENTUM'],
            avoidStockTypes: ['RANGE_BOUND', 'ILLIQUID'],
            volatilityRange: { minATRPct: 1.0, maxATRPct: 4.0 },
            minPatternClarity: 0.55,
            maxGapFrequency: 0.15,
            maxPromoterPledging: 0.25,
            requiresHighInstitutional: false,
            requiresCleanTrend: false,
        },
        scanUniverse: ['NIFTY50_CORE', 'NIFTY_MIDCAP150', 'HIGH_MOMENTUM'],
        isBacktestable: true,
        backtestReliability: 'HIGH',
    },
    // ── agent_06 — Cash Sentinel (BEARISH) ──
    {
        agentId: 'agent_06_cash',
        name: 'Cash Sentinel',
        version: 1,
        marketRegime: 'BEARISH',
        holdingDays: { min: 0, max: 0 },
        strategy: {
            description: `I am the Cash Sentinel. I never take trades.
My job is to measure the opportunity cost of staying in cash during bearish markets.
Each day I am active, I record what I would have lost if I had taken the average signal
from other active agents. My "performance" is the loss I avoided.
I provide a psychological anchor: when other agents are losing money, my flat equity curve
proves that doing nothing was the right call.`,
            params: {
                minRR: 0,
                minConfidence: 0,
                alwaysFlat: true,
            },
            learningNotes: [],
            avoidConditions: [
                'All trade setups -- I never trade',
            ],
            activationConditions: 'Activate in BEARISH regime. Also activate in VOLATILE regime when VIX > 22. Deactivate in BULLISH.',
        },
        constitution: {
            coreIdentity: 'I am the benchmark for doing nothing. I prove that cash is a position. I never trade.',
            inviolableRules: [
                'Never place a trade under any circumstances',
                'Always record opportunity cost of the day',
                'Never be eliminated -- I am a permanent benchmark agent',
            ],
        },
        stockRequirements: {
            minLiquidityTurnoverCr: 0,
            preferredStockTypes: [],
            avoidStockTypes: [],
            volatilityRange: { minATRPct: 0, maxATRPct: 0 },
            minPatternClarity: 0,
            maxGapFrequency: 0,
            maxPromoterPledging: 0,
            requiresHighInstitutional: false,
            requiresCleanTrend: false,
        },
        scanUniverse: [],
        isBacktestable: false,
        backtestReliability: 'HIGH',
    },
    // ── agent_07 — Oversold Bouncer (BEARISH) ──
    {
        agentId: 'agent_07_oversold',
        name: 'Oversold Bouncer',
        version: 1,
        marketRegime: 'BEARISH',
        holdingDays: { min: 3, max: 7 },
        strategy: {
            description: `I specialise in mean-reversion bounces from oversold conditions.
I look for stocks with RSI below 30, price at a major historical support level (within 1%),
and a volume spike (2x average) suggesting capitulation. I trade quick bounces of 3-6%.
I exit at first sign of resistance or at 5 trading days -- whichever comes first.
I am not a trend follower. I fade the panic.`,
            params: {
                maxRSI: 30,
                minVolumeMultiplier: 2.0,
                maxSupportDistance: 0.01,
                minRR: 1.5,
                maxHoldDays: 7,
                minTurnoverCr: 15,
                minFitScore: 60,
            },
            learningNotes: [],
            avoidConditions: [
                'Stock in confirmed downtrend with no support for 10%+ below',
                'Results within 5 days',
                'Sector in structural bear -- oversold can go more oversold',
                'FII aggressively selling the sector',
            ],
            activationConditions: 'Activate in BEARISH or VOLATILE regime. Can also activate in BULLISH if individual stock oversold while market is fine.',
        },
        constitution: {
            coreIdentity: 'I trade quick mean-reversion bounces only. I never turn a bounce trade into a trend trade.',
            inviolableRules: [
                'Always exit within 7 days regardless of profit',
                'Never add to a position that is going further against me',
                'Never enter without a clear support level below current price',
            ],
        },
        stockRequirements: {
            minLiquidityTurnoverCr: 15,
            preferredStockTypes: ['INSTITUTIONAL_TRENDING', 'RANGE_BOUND'],
            avoidStockTypes: ['RETAIL_VOLATILE', 'ILLIQUID'],
            volatilityRange: { minATRPct: 0.8, maxATRPct: 5.0 },
            minPatternClarity: 0.45,
            maxGapFrequency: 0.2,
            maxPromoterPledging: 0.3,
            requiresHighInstitutional: false,
            requiresCleanTrend: false,
        },
        scanUniverse: ['NIFTY50_CORE', 'OVERSOLD_WATCHLIST'],
        isBacktestable: true,
        backtestReliability: 'HIGH',
    },
    // ── agent_11 — Range Trader (VOLATILE) ──
    {
        agentId: 'agent_11_range',
        name: 'Range Trader',
        version: 1,
        marketRegime: 'VOLATILE',
        holdingDays: { min: 2, max: 5 },
        strategy: {
            description: `I trade defined support/resistance ranges in volatile, sideways markets.
I buy near established support levels and sell near established resistance levels.
I require at least 3 prior touches of the support/resistance zone to confirm it is real.
I use tight stops (0.5% below support for longs) because if the level breaks, the thesis is dead.
I take profits quickly -- usually 2-4% moves within the range.
I thrive when other agents struggle with whipsaws.`,
            params: {
                minRR: 1.5,
                minConfidence: 0.65,
                minZoneTouches: 3,
                maxStopDistance: 0.005,
                targetProfitPct: 0.03,
                minTurnoverCr: 20,
                minFitScore: 55,
                maxHoldDays: 5,
            },
            learningNotes: [],
            avoidConditions: [
                'Stock about to break out of range (volume surge at resistance)',
                'Earnings within 5 days -- ranges break on results',
                'Nifty trending strongly in either direction (not ranging)',
                'Support/resistance zone with fewer than 3 historical touches',
            ],
            activationConditions: 'Activate in VOLATILE regime. Can also activate in BEARISH when individual stocks are range-bound. Deactivate in strong BULLISH trends.',
        },
        constitution: {
            coreIdentity: 'I am a range trader. I buy support, sell resistance, and respect the range. When the range breaks, I exit instantly.',
            inviolableRules: [
                'Never hold through a confirmed range break (close below support or above resistance)',
                'Never chase a move that has already traveled more than 50% of the range',
                'Always require at least 3 prior touches to confirm a support/resistance zone',
                'Never hold beyond 5 days -- ranges can break without warning',
            ],
        },
        stockRequirements: {
            minLiquidityTurnoverCr: 20,
            preferredStockTypes: ['RANGE_BOUND', 'INSTITUTIONAL_TRENDING'],
            avoidStockTypes: ['HIGH_MOMENTUM', 'ILLIQUID', 'NEWS_DRIVEN'],
            volatilityRange: { minATRPct: 1.0, maxATRPct: 4.0 },
            minPatternClarity: 0.5,
            maxGapFrequency: 0.15,
            maxPromoterPledging: 0.25,
            requiresHighInstitutional: false,
            requiresCleanTrend: false,
        },
        scanUniverse: ['NIFTY50_CORE', 'NIFTY_MIDCAP150'],
        isBacktestable: true,
        backtestReliability: 'MEDIUM',
    },
];
async function seedAgents() {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
        console.error('[Seed] MONGODB_URI not set');
        process.exit(1);
    }
    await mongoose.connect(uri);
    console.log('[Seed] Connected to MongoDB');
    let created = 0;
    let skipped = 0;
    for (const agentData of starterAgents) {
        const existing = await Agent.findOne({ agentId: agentData.agentId });
        if (existing) {
            console.log(`[Seed] Agent ${agentData.agentId} already exists -- skipping`);
            skipped++;
            continue;
        }
        await Agent.create(agentData);
        console.log(`[Seed] Created agent: ${agentData.name}`);
        created++;
    }
    console.log(`[Seed] Done. Created: ${created}, Skipped: ${skipped}`);
    await mongoose.disconnect();
    process.exit(0);
}
seedAgents().catch((err) => {
    console.error('[Seed] Error:', err);
    process.exit(1);
});
