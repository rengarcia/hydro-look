#!/usr/bin/env node
/**
 * Phase 5's command.
 *
 *   npm run forecast                     backtest, forecast, write everything
 *   npm run forecast -- --dry-run        compute and print; touch no file
 *   npm run forecast -- --site <id>      the reservoir whose level is forecast (default mazar)
 *   npm run forecast -- --api <path>     where forecast.json goes
 *   npm run forecast -- --report <path>  where the backtest report goes
 *   npm run forecast -- --no-variant     skip the ENSO comparison and the experiments below
 *
 * M4, the boosted-tree rung, is not backtested here: that takes minutes, so `npm run backtest:m4`
 * runs it and commits `data/reports/m4-backtest.json`, which this command renders into the
 * report. What this command does run is the one M4 design the backtest earned, at the live
 * origin and for seven days only: its median is published at that horizon, banded by the
 * residuals the snapshot recorded, and every other horizon stays M3. If the snapshot no longer
 * covers the ladder's origins, seven days falls back to M3 and `forecast.json` says why
 * (`src/lib/models/m4-live.ts`). M4 was backtested on Mazar only, so no other site uses it.
 *
 * The backtest always runs, because the published band *is* the backtest: the p10 and p90 are
 * the model's own out-of-sample residual quantiles at that horizon. There is no mode that
 * forecasts without measuring, which is deliberate — a band with nothing behind it would be
 * indistinguishable in the JSON from one that had been earned.
 *
 * Besides the level, the Mazar run publishes two blocks from the same tables: `inflow_forecasts`
 * for the six plants whose level is not worth forecasting (§5.3, `data/reports/inflow.md`), and
 * `scorecard`, how every earlier published run did once its horizon passed (§5.1). The
 * experiments the report records (§5.4's rain upper bound, §5.7's shared ensemble members) are
 * rerun each time on the ladder's own origins, so a negative that turns positive once the data
 * changes — the verified catchment centroids' ERA5, above all — is seen the day it does.
 *
 * Exit code is 1 if the forecast could not be produced, so the daily workflow can gate on it
 * without parsing the output.
 */

import { geoglowsMember, readGeoglowsForecasts, readSimulatedClimatology } from "../src/lib/features/geoglows.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { loadSeries } from "../src/lib/features/series.ts";
import { readOni, phaseAt } from "../src/lib/features/enso.ts";
import {
  MAZAR_PRECIP_BASIN,
  PLANT_PRECIP_BASIN,
  PROVISIONAL_PRECIP_BASIN,
  readEra5ByBasin,
  selectPrecipBasin,
} from "../src/lib/features/weather.ts";
import { climatologicalDrift, persistence, seasonalAnomalyDecay } from "../src/lib/models/baselines.ts";
import { createFitCache, DEFAULT_WATER_BALANCE, waterBalanceModel, type WaterBalanceOptions } from "../src/lib/models/water-balance.ts";
import {
  bootstrapBlockOrigins,
  crisisEpisodes,
  crisisLeadTime,
  DEFAULT_BACKTEST,
  MONTHLY_BACKTEST,
  monthlyOrigins,
  runBacktest,
  type ModelScore,
} from "../src/lib/models/backtest.ts";
import { buildForecast, crossingCallsByOrigin, falseAlarms } from "../src/lib/models/forecast.ts";
import {
  renderBacktestReport,
  scoreTable,
  type CrisisReport,
  type ExperimentSection,
  type PublishedSwitch,
} from "../src/lib/models/report.ts";
import { pairedAgainst, readM4Snapshot } from "../src/lib/models/m4-scoring.ts";
import {
  fitM4Live,
  m4HorizonSwitch,
  m4SwitchCheck,
  PUBLISHED_M4_HORIZONS,
  PUBLISHED_M4_ID,
  PUBLISHED_M4_SITE,
  snapshotCoverage,
  type M4Candidate,
  type M4LiveForecast,
} from "../src/lib/models/m4-live.ts";
import { DEFAULT_M4 } from "../src/lib/models/boosted.ts";
import { perfectForesightRain, RAIN_WINDOW_DAYS } from "../src/lib/models/rain.ts";
import { backtestInflow, inflowEntry, INFLOW_PLANTS } from "../src/lib/models/inflow.ts";
import { renderInflowReport } from "../src/lib/models/inflow-report.ts";
import { criticalMarker, thresholdsFor } from "../src/lib/models/thresholds.ts";
import { readCuratedTable, scorecardBlock, scoreLevelForecasts } from "../src/lib/models/scorecard.ts";
import { CuratedStore } from "../src/lib/store/curated.ts";
import { FORECAST_RUNS, FORECAST_VALUES } from "../src/lib/contracts/tables.ts";
import { isSiteId } from "../src/lib/registry.ts";
import { repoPath } from "../src/lib/util/paths.ts";
import { nowUtc } from "../src/lib/util/dates.ts";
import { publicJson } from "../src/lib/publish/contract.ts";

const DEFAULT_SITE = "mazar";
const VARIABLE = "cota_masl";

/**
 * A candidate against the shipped model on one backtest: better only if its MAE is lower at
 * every horizon and its band no further from the nominal 80% anywhere — the ladder's rule.
 */
function comparison(scores: readonly ModelScore[], shippedId: string, candidateId: string): { better: boolean; worseAt: number[] } {
  const shipped = scores.find((s) => s.modelId === shippedId);
  const candidate = scores.find((s) => s.modelId === candidateId);
  if (!shipped || !candidate) return { better: false, worseAt: [] };
  const worseAt: number[] = [];
  for (const h of candidate.horizons) {
    const ref = shipped.horizons.find((r) => r.horizonDays === h.horizonDays);
    if (!ref) continue;
    const bandWorse =
      h.coverageP10P90 !== null &&
      ref.coverageP10P90 !== null &&
      Math.abs(h.coverageP10P90 - 0.8) > Math.abs(ref.coverageP10P90 - 0.8) + 1e-9;
    if (!(h.maeM < ref.maeM) || bandWorse) worseAt.push(h.horizonDays);
  }
  return { better: worseAt.length === 0, worseAt };
}

function main(): void {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      "dry-run": { type: "boolean", default: false },
      "no-variant": { type: "boolean", default: false },
      site: { type: "string" },
      api: { type: "string" },
      report: { type: "string" },
    },
  });

  const site = values.site?.trim() || DEFAULT_SITE;
  if (!isSiteId(site)) {
    console.error(`unknown site "${site}"`);
    process.exitCode = 1;
    return;
  }
  // Mazar's documents keep the names every consumer already reads; another site gets its own.
  const primary = site === DEFAULT_SITE;
  const apiPath = values.api?.trim() || repoPath("public", "api", primary ? "forecast.json" : `forecast-${site}.json`);
  const reportPath = values.report?.trim() || repoPath("data", "reports", primary ? "backtest.md" : `backtest-${site}.md`);
  const inflowReportPath = repoPath("data", "reports", "inflow.md");
  const dryRun = values["dry-run"] ?? false;
  const generatedAt = nowUtc();

  const series = loadSeries();
  const levels = series.get(site, VARIABLE);
  const inflow = series.get(site, "caudal_m3s");
  const production = series.get(site, "produccion_mwh");
  if (levels.size === 0 || inflow.size === 0 || production.size === 0) {
    console.error(
      `${site} needs ${VARIABLE}, caudal_m3s and produccion_mwh under its own id to be forecast; it has ${levels.size}, ${inflow.size} and ${production.size} days`,
    );
    process.exitCode = 1;
    return;
  }

  const dates = [...levels.keys()];
  const crestM = Math.max(...levels.values());
  const cache = createFitCache();
  const shipped = waterBalanceModel(DEFAULT_WATER_BALANCE, undefined, cache);
  const options = { ...DEFAULT_BACKTEST, crestM };
  const inputs = { levels, inflow, production };

  // §1.1: rain at the verified catchment centroid once its ERA5 climatology is adequate, at the
  // provisional point until then. Decided from the table on every run.
  const era5 = readEra5ByBasin();
  const precip = selectPrecipBasin(era5, PLANT_PRECIP_BASIN[site] ?? MAZAR_PRECIP_BASIN, PROVISIONAL_PRECIP_BASIN);

  console.log(`${site}: ${levels.size} level days ${dates[0]} → ${dates.at(-1)}, crest ${crestM.toFixed(2)} m`);
  console.log(
    `precipitation: ${precip.basin}, ${precip.series.size} ERA5 days` +
      (precip.fallbackReason ? ` (not the verified centroid — ${precip.fallbackReason})` : " (verified catchment centroid)"),
  );

  // The ladder, on its own shared origin set. The ENSO variant is scored separately below
  // because it declines about half the origins, and folding it in here would shrink the set
  // every other rung is judged on.
  const rungs = [persistence, climatologicalDrift, seasonalAnomalyDecay, shipped];
  const ladder = runBacktest(inputs, rungs, options);
  console.log(`ladder: ${ladder.origins.length} ${options.cadence} origins`);
  for (const score of ladder.scores) {
    console.log(`  ${score.modelId.padEnd(26)}` + score.horizons.map((h) => `${h.horizonDays}d ${h.maeM.toFixed(2)}m`).join("  "));
  }

  let variant: { scores: ReturnType<typeof runBacktest>["scores"]; sharedOrigins: number } | null = null;
  const experiments: ExperimentSection[] = [];
  if (!values["no-variant"]) {
    const oni = readOni();
    const matched = waterBalanceModel(
      DEFAULT_WATER_BALANCE,
      {
        idSuffix: "-enso",
        labelSuffix: ", analogue years matched on ENSO phase",
        accept: (startDate, origin) => {
          const analogue = phaseAt(oni, startDate);
          const here = phaseAt(oni, origin);
          return analogue !== null && here !== null && analogue === here;
        },
      },
      cache,
    );
    const run = runBacktest(inputs, [shipped, matched], options);
    variant = { scores: run.scores, sharedOrigins: run.scores[0]?.horizons[0]?.n ?? 0 };
    console.log(`enso variant: scored on ${variant.sharedOrigins} shared origins`);

    if (options.cadence !== MONTHLY_BACKTEST.cadence) experiments.push(monthlyOriginsSection(inputs, options, rungs, ladder, shipped.id));
    experiments.push(rainExperiment(inputs, options, shipped, cache, precip));
    experiments.push(sharedMembersExperiment(inputs, options, shipped, cache));
    experiments.push(
      inflowStateExperiment(inputs, options, shipped, cache, criticalMarker(site)?.levelMasl ?? thresholdsFor(site)[0]?.levelMasl ?? null),
    );
  }

  // Seven days: the M4 design the backtest earned, if its committed snapshot still covers the
  // ladder, was scored with the settings this code fits and read rain where the forecast now
  // reads it; otherwise M3, and the reason. Only for the site M4 was backtested on.
  const m4 = site === PUBLISHED_M4_SITE ? readM4Snapshot() : null;
  if (m4) {
    const coverage = snapshotCoverage(m4.origins, ladder.origins);
    console.log(
      `M4 snapshot ${m4.generatedAt}: ${m4.origins.length} origins, ` +
        (coverage.covers ? `covers the ladder (${coverage.missing} origins, ${coverage.lagDays} days behind)` : "stale against the ladder"),
    );
  }
  const covariates = { oni: readOni(), precip: precip.series, precipBasin: precip.basin };
  const candidates: M4Candidate[] = PUBLISHED_M4_HORIZONS.map((horizonDays) => {
    const check =
      site === PUBLISHED_M4_SITE
        ? m4SwitchCheck(m4, ladder.origins, DEFAULT_M4, PUBLISHED_M4_ID, horizonDays, precip.basin)
        : ({ ok: false, reason: `M4 was backtested on ${PUBLISHED_M4_SITE} only` } as const);
    if (!check.ok) return { horizonDays, evidence: null, live: null, fallback: check.reason };
    const started = performance.now();
    const live: M4LiveForecast | null = fitM4Live(
      { origin: dates.at(-1)!, levels, inflow, production, covariates, crestM, fits: cache },
      horizonDays,
    );
    console.log(`${PUBLISHED_M4_ID} at ${horizonDays} d made at the live origin in ${((performance.now() - started) / 1000).toFixed(1)} s`);
    return {
      horizonDays,
      evidence: check.evidence,
      live,
      fallback: live ? null : `${PUBLISHED_M4_ID} could not be fitted at the origin ${dates.at(-1)} (too few training rows)`,
    };
  });
  for (const c of candidates) if (c.fallback) console.log(`${c.horizonDays} d falls back to ${shipped.id}: ${c.fallback}`);
  const horizonSwitch = m4HorizonSwitch(candidates, shipped.id, { basin: precip.basin, fallbackReason: precip.fallbackReason });
  const published: PublishedSwitch = {
    modelId: PUBLISHED_M4_ID,
    horizons: candidates.map((c) => ({ horizonDays: c.horizonDays, published: c.fallback === null, reason: c.fallback })),
  };

  const thresholds = thresholdsFor(site);
  const forecast = buildForecast({
    series,
    site,
    variable: VARIABLE,
    horizonDays: DEFAULT_BACKTEST.horizonDays,
    thresholds,
    calibration: ladder.calibration,
    scores: ladder.scores,
    modelId: shipped.id,
    modelLabel: shipped.label,
    backtestOrigins: ladder.origins.length,
    backtestCadence: options.cadence,
    horizonSwitch,
    cache,
  });
  if (!forecast) {
    console.error("the model could not be fitted on the committed data; nothing written");
    process.exitCode = 1;
    return;
  }

  // Section 7's crisis check, run against the critical level in `thresholds.csv` — a project
  // marker or the operational minimum (Mazar's 2115) — or, for a site with neither, its highest
  // declared floor.
  const critical = criticalMarker(site) ?? thresholds[0] ?? null;
  if (critical === null) {
    console.error(`${site} has no row in thresholds.csv to run the crisis check against; nothing written`);
    process.exitCode = 1;
    return;
  }
  // Asked a month at a time, whatever the ladder's spacing: a sustained call is "this origin and
  // every later one", and the run-up tables are read as the months before a crossing.
  const origins = monthlyOrigins(levels, MONTHLY_BACKTEST.firstOrigin, MONTHLY_BACKTEST.lastOrigin);
  const calls = crossingCallsByOrigin(levels, inflow, production, origins, critical.levelMasl, crestM, DEFAULT_WATER_BALANCE, cache);
  const crisis: CrisisReport = {
    thresholdM: critical.levelMasl,
    thresholdSource: critical.status === "unverified" ? `${critical.source}; no upstream source publishes it` : critical.source,
    episodes: crisisEpisodes(levels, critical.levelMasl).map((episode) => ({
      crossedOn: episode.crossedOn,
      p50: crisisLeadTime(
        episode,
        calls.map((c) => ({ origin: c.origin, predictedCrossing: c.p50 })),
      ),
      p10: crisisLeadTime(
        episode,
        calls.map((c) => ({ origin: c.origin, predictedCrossing: c.p10 })),
      ),
      // Six months of run-up is enough to show the model turning, without burying the table.
      runUp: calls.filter((c) => c.origin < episode.crossedOn).slice(-6),
    })),
    falseAlarms: falseAlarms(calls, levels, critical.levelMasl).length,
    originsConsidered: calls.length,
  };
  for (const episode of crisis.episodes) {
    console.log(
      `crisis ${episode.crossedOn}: P50 ${episode.p50.calledFrom ? `${episode.p50.leadTimeDays}d lead` : "never called"}, ` +
        `P10 ${episode.p10.calledFrom ? `${episode.p10.leadTimeDays}d lead` : "never called"}`,
    );
  }
  console.log(`false alarms at P50: ${crisis.falseAlarms} of ${crisis.originsConsidered} origins`);

  const report = renderBacktestReport({
    generatedAt,
    site,
    horizonDays: DEFAULT_BACKTEST.horizonDays,
    cadence: options.cadence,
    ladder: ladder.scores,
    shippedModelId: shipped.id,
    variant,
    crisis,
    fit: forecast.fit,
    crestM,
    levelRange: { first: dates[0]!, last: dates.at(-1)!, days: levels.size },
    m4: m4 ? { snapshot: m4, ladderOrigins: ladder.origins } : null,
    published,
    experiments,
  });

  // §5.3, from the Mazar run only: one document, one report, whichever site's level is asked for.
  let inflowBlock: Record<string, unknown> | null = null;
  let inflowReport: string | null = null;
  if (primary) {
    const backtests = [];
    const entries = [];
    const precipUsed = [];
    // GEOGLOWS' forecast is a third ensemble member at the plants where it earned it (features/geoglows.ts).
    const geoglowsForecasts = readGeoglowsForecasts();
    const simulatedClimatology = readSimulatedClimatology();
    for (const plant of INFLOW_PLANTS) {
      const plantInflow = series.get(plant, "caudal_m3s");
      if (plantInflow.size === 0) continue;
      const choice = selectPrecipBasin(era5, PLANT_PRECIP_BASIN[plant] ?? "", "");
      const plantPrecip = choice.preferred ? choice.series : null;
      const member = geoglowsMember(plant, geoglowsForecasts, simulatedClimatology);
      const backtest = backtestInflow(plant, plantInflow, undefined, plantPrecip, member);
      backtests.push(backtest);
      entries.push(inflowEntry(backtest, plantInflow, choice.preferred ? choice.basin : null, plantPrecip, undefined, member));
      precipUsed.push({ site: plant, basin: PLANT_PRECIP_BASIN[plant] ?? "—", used: choice.preferred, reason: choice.fallbackReason });
      console.log(
        `inflow ${plant}: ${backtest.origins} origins${member ? `, GEOGLOWS a member in ${(backtest.forecastShare * 100).toFixed(0)}% of cases` : ""}; ` +
          backtest.decisions.map((d) => `${d.horizonDays}d ${d.ships ? "ships" : "no"}`).join(", "),
      );
    }
    inflowBlock = {
      report: "data/reports/inflow.md",
      note:
        "Caudal medio de entrada en los próximos días, por central, donde el pronóstico (promedio de años análogos, lo " +
        "normal para la época y el caudal de hoy y del último mes) supera a la " +
        "persistencia y a la climatología en el backtest; en las demás se indica por qué no se publica.",
      plants: entries,
    };
    inflowReport = renderInflowReport({ generatedAt, backtests, precip: precipUsed });
  }

  const document: Record<string, unknown> = {
    ...forecast.document,
    crisis_check: {
      threshold_masl: crisis.thresholdM,
      threshold_source: crisis.thresholdSource,
      origins_considered: crisis.originsConsidered,
      false_alarms_p50: crisis.falseAlarms,
      episodes: crisis.episodes.map((episode) => ({
        crossed_on: episode.crossedOn,
        p50_called_from: episode.p50.calledFrom,
        p50_lead_time_days: episode.p50.leadTimeDays,
        p10_called_from: episode.p10.calledFrom,
        p10_lead_time_days: episode.p10.leadTimeDays,
      })),
    },
    precipitation_basin: {
      basin: precip.basin,
      verified_centroid: precip.preferred,
      era5_days: precip.series.size,
      share_since_1990: Number(precip.coverage.share.toFixed(4)),
      fallback_reason: precip.fallbackReason,
    },
    ...(inflowBlock ? { inflow_forecasts: inflowBlock } : {}),
  };

  for (const horizon of [...forecast.valueRows].sort((a, b) => a.horizon_days - b.horizon_days)) {
    console.log(
      `  +${String(horizon.horizon_days).padStart(2)}d ${horizon.target_date}  ` +
        `p10 ${horizon.p10.toFixed(2)}  p50 ${horizon.p50.toFixed(2)}  p90 ${horizon.p90.toFixed(2)}  ${horizon.model_id ?? ""}`,
    );
  }
  for (const switched of (forecast.document["forecast"] as Record<string, unknown>[]).filter((h) => h["would_have_published"])) {
    const m3 = switched["would_have_published"] as { p10: number; p50: number; p90: number };
    console.log(
      `  (${shipped.id} would have published +${String(switched["horizon_days"])}d p10 ${m3.p10.toFixed(2)}  p50 ${m3.p50.toFixed(2)}  p90 ${m3.p90.toFixed(2)})`,
    );
  }

  if (dryRun) {
    console.log(
      `dry run: would write ${apiPath} and ${reportPath}${inflowReport ? ` and ${inflowReportPath}` : ""}, ` +
        `and ${forecast.valueRows.length + 1} curated rows`,
    );
    return;
  }

  const store = new CuratedStore();
  store.upsert(FORECAST_RUNS, [forecast.runRow]);
  store.upsert(FORECAST_VALUES, forecast.valueRows);

  // §5.1, read back from the tables this run has just written to, so today's rows count as pending.
  const scorecard = scoreLevelForecasts(
    readCuratedTable(FORECAST_RUNS.name).filter((r) => r["site"] === site),
    readCuratedTable(FORECAST_VALUES.name),
    (s) => series.get(s, VARIABLE),
  );
  document["scorecard"] = scorecardBlock(scorecard, generatedAt);

  const outputs: [string, string][] = [
    [apiPath, publicJson("forecast", document)],
    [reportPath, report],
  ];
  if (inflowReport) outputs.push([inflowReportPath, inflowReport]);
  for (const [path, body] of outputs) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
    console.log(`wrote ${path}`);
  }
}

type Inputs = Parameters<typeof runBacktest>[0];
type Options = Parameters<typeof runBacktest>[2];

/**
 * The ladder as it was scored until 2026-11-17, beside the weekly one that replaced it, with the
 * shipped model paired against persistence on both. Rerun daily so the old numbers stay
 * readable next to the new ones, and so the reason for the move is a table and not a memory.
 */
function monthlyOriginsSection(
  inputs: Inputs,
  options: Options,
  rungs: Parameters<typeof runBacktest>[1],
  ladder: ReturnType<typeof runBacktest>,
  shippedId: string,
): ExperimentSection {
  const monthly = runBacktest(inputs, rungs, { ...MONTHLY_BACKTEST, crestM: options.crestM });
  const H = options.horizonDays;
  const signed = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2)}`;
  const pairedRow = (label: string, run: ReturnType<typeof runBacktest>, block: number) =>
    `| ${label} | ${pairedAgainst(run.predictions, shippedId, persistence.id, H, block)
      .map((p) => `${signed(p.maeDifferenceM)} [${signed(p.low90)}, ${signed(p.high90)}], ${(p.winShare * 100).toFixed(1)}%`)
      .join(" | ")} |`;
  const nWeekly = ladder.scores[0]?.horizons[0]?.n ?? 0;
  const nMonthly = monthly.scores[0]?.horizons[0]?.n ?? 0;
  const at = (run: ReturnType<typeof runBacktest>, h: number) =>
    run.scores.find((sc) => sc.modelId === shippedId)?.horizons.find((x) => x.horizonDays === h)?.skillVsPersistence ?? null;
  const shortest = Math.min(...H);
  const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)}%`);
  console.log(
    `monthly origins (${nMonthly}): ${shippedId} ${shortest} d skill ${pct(at(monthly, shortest))} against ${pct(at(ladder, shortest))} weekly`,
  );
  return {
    heading: "The same ladder on first-of-month origins (how it was scored until 2026-11-17)",
    body: [
      `Every table above is scored on ${nWeekly} weekly origins. Until 2026-11-17 the ladder was scored on the first of ` +
        `each month — ${nMonthly} origins today — and every number published before that date came from that set. Mean ` +
        "absolute error on it, metres:",
      scoreTable(monthly.scores, H, (h) => h.maeM.toFixed(3)),
      "Skill against persistence on it:",
      scoreTable(monthly.scores, H, (h) => (h.skillVsPersistence === null ? "—" : `${(h.skillVsPersistence * 100).toFixed(1)}%`)),
      `${shippedId} paired against persistence on each set: mean of |error| − |error of persistence|, metres (negative means ` +
        "the model was closer), with a 90% block-bootstrap interval over about half a year of origins a block, and the share " +
        "of origins where the model was the closer of the two:",
      [
        `| origins | ${H.map((h) => `h=${h}`).join(" | ")} |`,
        `|---|${H.map(() => "---").join("|")}|`,
        pairedRow(`weekly (${nWeekly})`, ladder, bootstrapBlockOrigins("weekly")),
        pairedRow(`first of the month (${nMonthly})`, monthly, bootstrapBlockOrigins("monthly")),
      ].join("\n"),
      `**Why the ladder moved.** At ${shortest} days ${shippedId} scores ${pct(at(monthly, shortest))} against persistence on the ` +
        `first-of-month origins and ${pct(at(ladder, shortest))} on the weekly ones. The first of the month is one day in thirty, ` +
        "and a hundred of them is too few to tell two rungs apart under a month — which is where every close call on this ladder " +
        "has been. The weekly set is about four times the origins, though not four times the information, since neighbouring " +
        "weeks share most of a sixty- or ninety-day outcome; the block bootstrap is what keeps the intervals honest about that. " +
        "The paired rows are the comparison to read: where both intervals lie below zero, the model's skill does not depend on " +
        "which days it is tested on; where only the first-of-month one does, it did. The published band is cut from the weekly " +
        "set's residuals from model version 5 on, and the crisis check below is still asked a month at a time.",
    ],
  };
}

/**
 * §5.4's upper bound: the analogue years nearest the rain that actually fell over the next
 * sixteen days. If perfect knowledge of the rain does not improve the level forecast, a forecast
 * of the rain will not, and nothing is wired.
 */
function rainExperiment(
  inputs: Inputs,
  options: Options,
  shipped: ReturnType<typeof waterBalanceModel>,
  cache: ReturnType<typeof createFitCache>,
  precip: ReturnType<typeof selectPrecipBasin>,
): ExperimentSection {
  const candidate = waterBalanceModel(DEFAULT_WATER_BALANCE, perfectForesightRain(precip.series, precip.basin), cache);
  const run = runBacktest(inputs, [persistence, shipped, candidate], options);
  const verdict = comparison(run.scores, shipped.id, candidate.id);
  const at = (id: string, h: number) => run.scores.find((s) => s.modelId === id)?.horizons.find((x) => x.horizonDays === h);
  const shipped14 = at(shipped.id, 14);
  const candidate14 = at(candidate.id, 14);
  console.log(
    `rain experiment (${precip.basin}, perfect foresight): 14 d MAE ${candidate14?.maeM.toFixed(3)} vs ${shipped14?.maeM.toFixed(3)} — ` +
      (verdict.better ? "better at every horizon" : `not better at ${verdict.worseAt.join(", ")} d`),
  );
  const helps14 = candidate14 !== undefined && shipped14 !== undefined && candidate14.maeM < shipped14.maeM;
  return {
    heading: `Does knowing the next ${RAIN_WINDOW_DAYS} days of rain help? (§5.4, perfect foresight)`,
    body: [
      `The upper bound first. At each origin the analogue pool is narrowed to the half of the years whose ERA5 rain over ` +
        `the ${RAIN_WINDOW_DAYS} days after the same calendar day was nearest the rain that *actually fell* after the origin, at ` +
        `\`${precip.basin}\` (${precip.preferred ? "the verified catchment centroid" : `the provisional point; ${precip.fallbackReason}`}). ` +
        "No forecaster has that; it is the most a rain forecast could ever be worth to this model. Same origins as the ladder:",
      scoreTable(run.scores, options.horizonDays, (h) => `${h.maeM.toFixed(3)} (${((h.skillVsPersistence ?? 0) * 100).toFixed(1)}%)`),
      "MAE in metres, skill against persistence in brackets. Coverage of the calibrated p10–p90 band:",
      scoreTable(run.scores.slice(1), options.horizonDays, (h) =>
        h.coverageP10P90 === null ? "—" : `${(h.coverageP10P90 * 100).toFixed(1)}%`,
      ),
      helps14
        ? `**Perfect foresight helps at 14 days** (${candidate14.maeM.toFixed(3)} m against ${shipped14.maeM.toFixed(3)} m). The next step is ` +
          "to replay Open-Meteo's previous-runs archive for the real forecast's skill before anything is published; nothing is wired until then."
        : `**Negative: even perfect foresight of the rain does not improve the 14-day level** (${candidate14?.maeM.toFixed(3) ?? "—"} m against ` +
          `${shipped14?.maeM.toFixed(3) ?? "—"} m${verdict.worseAt.length > 0 ? `; worse at ${verdict.worseAt.join(", ")} d` : ""}). Narrowing a pool of ` +
          "about fifteen years to the half with the nearest rain costs more in ensemble size than one point's rain buys in " +
          "information, so the experiment stops here and the 16-day forecast stays unwired. It reruns every day, so the answer " +
          "on the verified centroid will appear here the first run after its ERA5 backfill.",
      "Scheduling note for when it does help: `covariates.yml` collects the forecast at 17:00 UTC, after both daily runs, so a " +
        "model would read yesterday's vintage. The forecast fetch would have to move ahead of the 12:15 run, or into it.",
    ],
  };
}

/**
 * §5.7's other half. The ensemble is now simulated once per analogue year and read at every
 * horizon, which changed no number; reading every horizon off only the years that reach ninety
 * days would also make the horizons share members. Whether that is better is a measurement.
 */
function sharedMembersExperiment(
  inputs: Inputs,
  options: Options,
  shipped: ReturnType<typeof waterBalanceModel>,
  cache: ReturnType<typeof createFitCache>,
): ExperimentSection {
  const candidate = waterBalanceModel(
    DEFAULT_WATER_BALANCE,
    { idSuffix: "-shared-members", labelSuffix: ", every horizon read off the years that reach 90 days", sharedMembers: true },
    cache,
  );
  const run = runBacktest(inputs, [shipped, candidate], options);
  const verdict = comparison(run.scores, shipped.id, candidate.id);
  console.log(`shared-members experiment: ${verdict.better ? "better at every horizon" : `not better at ${verdict.worseAt.join(", ")} d`}`);
  return {
    heading: "Should every horizon share one ensemble? (§5.7)",
    body: [
      "Each analogue year is simulated once and read at every horizon it reaches, which is what the shipped model does and " +
        "changed no published number. Sharing members outright means reading every horizon off only the years whose inflow " +
        "record reaches ninety days, so a 7-day fan and a 90-day fan are the same years. Same origins:",
      scoreTable(run.scores, options.horizonDays, (h) => h.maeM.toFixed(3)),
      "MAE in metres. Coverage of the calibrated band:",
      scoreTable(run.scores, options.horizonDays, (h) => (h.coverageP10P90 === null ? "—" : `${(h.coverageP10P90 * 100).toFixed(1)}%`)),
      verdict.better
        ? "**Shared members are better at every horizon** and should replace the per-horizon pool, with the M4 backtest rerun (its M3 anchor changes)."
        : `**Negative: not better at ${verdict.worseAt.join(", ")} d**, and the ladder's rule asks for every horizon. The shipped ` +
          "model keeps every year a horizon can use; dropping the years whose record stops short of ninety days takes members " +
          "from the short horizons, and whatever it gains elsewhere is not enough to pay for that everywhere.",
    ],
  };
}

/**
 * Adopted 2026-10-13: each analogue year starts from today's river (`scaleToState`). The
 * comparison reruns daily against the same model with the years replayed as they were, with the
 * half-lives either side of the shipped one, so the choice is seen to rest on a plateau and not
 * on a peak, and a reversal is seen the day it happens.
 */
function inflowStateExperiment(
  inputs: Inputs,
  options: Options,
  shipped: ReturnType<typeof waterBalanceModel>,
  cache: ReturnType<typeof createFitCache>,
  criticalM: number | null,
): ExperimentSection {
  const state = DEFAULT_WATER_BALANCE.inflowState;
  const replayedId = `${shipped.id}-replayed`;
  const variant = (id: string, label: string, o: WaterBalanceOptions) => ({ ...waterBalanceModel(o, undefined, cache), id, label });
  const replayedOptions = { ...DEFAULT_WATER_BALANCE, inflowState: null };
  const replayed = variant(replayedId, `${shipped.label}, each year replayed as it was`, replayedOptions);
  const sensitivity = state
    ? [10, 20, 30]
        .filter((h) => h !== state.halfLifeDays)
        .map((h) =>
          variant(`${shipped.id}-half-life-${h}`, `${shipped.label}, half-life ${h} d`, {
            ...DEFAULT_WATER_BALANCE,
            inflowState: { ...state, halfLifeDays: h },
          }),
        )
    : [];
  const run = runBacktest(inputs, [replayed, shipped, ...sensitivity], options);
  const verdict = comparison(run.scores, replayedId, shipped.id);
  const paired = pairedAgainst(run.predictions, shipped.id, replayedId, options.horizonDays, bootstrapBlockOrigins(options.cadence));
  const signed = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2)}`;
  // Why each horizon in `worseAt` fails the rule: its MAE, its band, or both.
  const shortfalls = () =>
    verdict.worseAt.map((h) => {
      const at = (id: string) => run.scores.find((sc) => sc.modelId === id)?.horizons.find((x) => x.horizonDays === h);
      const [mine, ref] = [at(shipped.id), at(replayedId)];
      const pair = paired.find((p) => p.horizonDays === h);
      const reasons: string[] = [];
      if (mine && ref && !(mine.maeM < ref.maeM)) {
        reasons.push(
          `higher MAE${pair ? ` (paired ${signed(pair.maeDifferenceM)} m, [${signed(pair.low90)}, ${signed(pair.high90)}])` : ""}`,
        );
      }
      if (
        mine?.coverageP10P90 != null &&
        ref?.coverageP10P90 != null &&
        Math.abs(mine.coverageP10P90 - 0.8) > Math.abs(ref.coverageP10P90 - 0.8)
      ) {
        reasons.push(
          `band further from 80% (${(mine.coverageP10P90 * 100).toFixed(1)}% against ${(ref.coverageP10P90 * 100).toFixed(1)}%)`,
        );
      }
      return `${reasons.join(" and ")} at ${h} d`;
    });

  const crisis =
    criticalM === null
      ? []
      : [replayed.id, shipped.id].map((id, i) => {
          const calls = crossingCallsByOrigin(
            inputs.levels,
            inputs.inflow,
            inputs.production,
            monthlyOrigins(inputs.levels, MONTHLY_BACKTEST.firstOrigin, MONTHLY_BACKTEST.lastOrigin),
            criticalM,
            options.crestM,
            i === 0 ? replayedOptions : DEFAULT_WATER_BALANCE,
            cache,
          );
          const lead = (episode: ReturnType<typeof crisisEpisodes>[number], q: "p50" | "p10") =>
            crisisLeadTime(
              episode,
              calls.map((c) => ({ origin: c.origin, predictedCrossing: c[q] })),
            ).leadTimeDays;
          const episodes = crisisEpisodes(inputs.levels, criticalM).map(
            (e) =>
              `${e.crossedOn}: P50 ${lead(e, "p50") === null ? "never" : `${lead(e, "p50")} d`}, P10 ${lead(e, "p10") === null ? "never" : `${lead(e, "p10")} d`}`,
          );
          return `| ${id} | ${episodes.join("; ")} | ${falseAlarms(calls, inputs.levels, criticalM).length} of ${calls.length} |`;
        });

  console.log(
    `inflow-state experiment: ${verdict.better ? "better than replayed years at every horizon" : `not better than replayed years at ${verdict.worseAt.join(", ")} d`}`,
  );
  return {
    heading: "Does starting each analogue year from today's river help? (adopted 2026-10-13)",
    body: [
      "Replayed as it was, an analogue year brings its own starting flow as well as its weather. On 2026-10-11, with the Paute " +
        "at about 25 m³/s for a week and Mazar falling more than a metre a day, the median member brought 70–80 m³/s over the " +
        "next fortnight, because most Octobers began wetter, and M3 forecast a refill in the middle of a drawdown. The years that " +
        "began as dry — 2010, 2018, 2023, 2024 — brought 23–26. The shipped model multiplies each member by today's trailing " +
        `${state?.days ?? "—"}-day inflow over that year's, clamped to ${state ? `${state.ratioBounds[0]}–${state.ratioBounds[1]}` : "—"} ` +
        `(the inflow forecast's window and clamp), and lets the multiplier fade with a ${state?.halfLifeDays ?? "—"}-day half-life. ` +
        "Same origins:",
      scoreTable(run.scores, options.horizonDays, (h) => h.maeM.toFixed(3)),
      "MAE in metres. Bias (actual − forecast; negative means the forecast was too high):",
      scoreTable(run.scores, options.horizonDays, (h) => h.biasM.toFixed(2)),
      "Coverage of the calibrated band:",
      scoreTable(run.scores, options.horizonDays, (h) => (h.coverageP10P90 === null ? "—" : `${(h.coverageP10P90 * 100).toFixed(1)}%`)),
      `Paired, ${shipped.id} against ${replayedId}: mean of |error| − |error of the replayed years|, metres, with a 90% ` +
        "block-bootstrap interval and the share of origins where the shipped model was closer:",
      [
        `| | ${options.horizonDays.map((h) => `h=${h}`).join(" | ")} |`,
        `|---|${options.horizonDays.map(() => "---").join("|")}|`,
        `| ${shipped.id} | ${paired
          .map((p) => `${signed(p.maeDifferenceM)} [${signed(p.low90)}, ${signed(p.high90)}], ${(p.winShare * 100).toFixed(1)}%`)
          .join(" | ")} |`,
      ].join("\n"),
      ...(criticalM === null
        ? []
        : [
            `The crisis check against ${criticalM} m, on the daily 365-day simulation, for both:`,
            ["| model | lead time to each crossing | false alarms at P50 |", "|---|---|---|", ...crisis].join("\n"),
          ]),
      verdict.better
        ? "**Better than replaying the years at every horizon**, with no band further from 80%: the ladder's rule is met outright."
        : `**Adopted, and it does not meet the ladder's rule outright: ${shortfalls().join("; ")}.** ` +
          "Read the paired row before the MAE row: the adoption (2026-10-13) rested on a thirty-day gain whose interval lay " +
          "below zero against a ninety-day loss whose interval straddled it, a band a few origins in about ninety short of the " +
          "replayed years' at thirty days, the fourteen- and thirty-day optimism halved, and a P50 that called the October 2024 " +
          "crossing where the replayed years' never did. Setting `DEFAULT_WATER_BALANCE.inflowState` to null restores the " +
          "replayed years everywhere, M4's M3 features included.",
      "Also tried on 2026-10-13, and recorded as a negative rather than kept: a release rule that adds each season's median " +
        "departure from the level-only rule (±30, ±45 or ±60 days of the calendar). Mazar's operation is seasonal, but the level " +
        "already says most of it: the seasonal rule tied at every horizon to thirty days and made the long-horizon bias worse " +
        "(−4.4 m at ninety days against −3.6).",
    ],
  };
}

main();
