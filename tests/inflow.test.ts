/**
 * §5.3's inflow rungs and §5.4's rain conditioner, on series whose answer is known.
 */

import { describe, expect, it } from "vitest";
import {
  backtestInflow,
  DEFAULT_INFLOW,
  inflowEntry,
  inflowOrigins,
  pooledClimatology,
  predictInflow,
  trailingMean,
  PUBLISHED_INFLOW_MODEL,
  windowMean,
} from "../src/lib/models/inflow.ts";
import { nearestByRain, perfectForesightRain, rainAfter } from "../src/lib/models/rain.ts";
import type { AnalogPath } from "../src/lib/models/water-balance.ts";
import type { DailySeries } from "../src/lib/features/series.ts";
import { addDays } from "../src/lib/util/dates.ts";

/** A seasonal river with a year-specific wetness, so an analogue started from today's flow can win. */
function river(years: number, from = "2012-01-01"): DailySeries {
  const out: DailySeries = new Map();
  for (let i = 0; i < years * 365; i++) {
    const date = addDays(from, i);
    const year = Math.floor(i / 365);
    const wetness = 1 + 0.4 * Math.sin(year * 1.7);
    out.set(date, wetness * (100 + 60 * Math.sin((i / 365) * 2 * Math.PI)));
  }
  return out;
}

describe("predictInflow", () => {
  const inflow = river(8);
  const cut = new Map([...inflow].filter(([date]) => date <= "2018-06-01"));

  it("holds the origin's flow for persistence", () => {
    expect(predictInflow("persistence", cut, "2018-06-01", 7)!.p50).toBe(inflow.get("2018-06-01"));
  });

  it("takes the median of earlier years' window means for climatology", () => {
    const expected = [2012, 2013, 2014, 2015, 2016, 2017].map((y) => windowMean(inflow, `${y}-06-01`, 7)!).sort((a, b) => a - b);
    const p = predictInflow("climatology", cut, "2018-06-01", 7)!;
    expect(p.years).toBe(6);
    expect(p.p50).toBeCloseTo((expected[2]! + expected[3]!) / 2, 9);
  });

  it("scales each year to today's flow, so a wet year is forecast wet", () => {
    const p = predictInflow("analogue", cut, "2018-06-01", 7)!;
    // Every year has the same shape, so every scaled member is today's river a week on.
    expect(p.p50 / windowMean(inflow, "2018-06-01", 7)!).toBeCloseTo(1, 1);
    expect(p.rainConditioned).toBe(false);
  });

  it("never reads past the origin", () => {
    // `cut` stops at the origin; asking for a window that needs the future still works because
    // only earlier years' windows are read.
    expect(predictInflow("analogue", cut, "2018-06-01", 14)).not.toBeNull();
    expect(windowMean(cut, "2018-06-01", 7)).toBeNull();
  });

  it("conditions on antecedent rain when the plant's centroid has it", () => {
    const precip: DailySeries = new Map();
    for (let i = 0; i < 8 * 365; i++) precip.set(addDays("2012-01-01", i), i % 365 < 200 ? 5 : 1);
    const p = predictInflow("analogue", cut, "2018-06-01", 7, DEFAULT_INFLOW, precip)!;
    expect(p.rainConditioned).toBe(true);
    expect(p.years).toBe(3);
  });
});

describe("the ensemble rung", () => {
  const inflow = river(8);
  const cut = new Map([...inflow].filter(([date]) => date <= "2018-06-01"));
  const analogue = predictInflow("analogue", cut, "2018-06-01", 7)!.p50;
  const pooled = pooledClimatology(cut, "2018-06-01", 7, DEFAULT_INFLOW)!;
  const today = cut.get("2018-06-01")!;
  const month = trailingMean(cut, "2018-06-01", 30)!;

  it("is the mean of the analogue rung, pooled climatology, today's flow and the last month's", () => {
    const p = predictInflow("ensemble", cut, "2018-06-01", 7)!;
    expect(p.p50).toBeCloseTo((analogue + pooled + today + month) / 4, 9);
    expect(p.withForecast).toBe(false);
  });

  it("pools each earlier year over the neighbouring weeks, and needs enough years to do it", () => {
    const windows = [2012, 2013, 2014, 2015, 2016, 2017].flatMap((y) =>
      [-14, -7, 0, 7, 14].map((offset) => windowMean(inflow, addDays(`${y}-06-01`, offset), 7)!),
    );
    windows.sort((a, b) => a - b);
    expect(pooled).toBeCloseTo((windows[14]! + windows[15]!) / 2, 9);
    expect(pooledClimatology(cut, "2018-06-01", 7, { ...DEFAULT_INFLOW, minYears: 7 })).toBeNull();
  });

  it("leaves out a member whose window has a gap instead of refusing to forecast", () => {
    const holed = new Map(cut);
    holed.delete("2018-05-10");
    expect(predictInflow("ensemble", holed, "2018-06-01", 7)!.p50).toBeCloseTo((analogue + pooled + today) / 3, 9);
  });

  it("takes a river forecast as one more member where one is issued, and only for its own origin", () => {
    const forecast = (origin: string, h: number) => (origin === "2018-06-01" && h === 7 ? 999 : null);
    const p = predictInflow("ensemble", cut, "2018-06-01", 7, DEFAULT_INFLOW, null, forecast)!;
    expect(p.p50).toBeCloseTo((analogue + pooled + today + month + 999) / 5, 9);
    expect(p.withForecast).toBe(true);
    expect(predictInflow("ensemble", cut, "2018-06-01", 14, DEFAULT_INFLOW, null, forecast)!.withForecast).toBe(false);
  });

  it("is what the backtest publishes, and says how often a forecast was in it", () => {
    const result = backtestInflow("test", river(9), DEFAULT_INFLOW, null, () => null);
    expect(PUBLISHED_INFLOW_MODEL).toBe("ensemble");
    expect(result.forecastShare).toBe(0);
  });
});

describe("backtestInflow", () => {
  const inflow = river(9);
  const result = backtestInflow("test", inflow);

  it("scores the three rungs on the same origins", () => {
    const ns = new Set(result.scores.filter((s) => s.horizonDays === 7).map((s) => s.n));
    expect(ns.size).toBe(1);
    // The last origin or two have no complete window after them yet, and are not scored.
    expect(result.origins).toBeGreaterThanOrEqual(inflowOrigins(inflow).length - 2);
  });

  it("ships the published rung exactly where it beats both baselines", () => {
    for (const d of result.decisions) {
      const mae = (m: string) => result.scores.find((s) => s.model === m && s.horizonDays === d.horizonDays)!.maeM3s;
      expect(d.ships).toBe(mae(PUBLISHED_INFLOW_MODEL) < mae("persistence") && mae(PUBLISHED_INFLOW_MODEL) < mae("climatology"));
    }
  });

  it("refuses a rung that does not beat persistence, and says so", () => {
    const flat: DailySeries = new Map([...inflow].map(([date], i) => [date, 100 + (i % 2)]));
    const decisions = backtestInflow("flat", flat).decisions;
    expect(decisions.some((d) => !d.ships)).toBe(true);
    expect(decisions.find((d) => !d.ships)!.reason).toMatch(/does not beat/);
  });

  it("publishes a live band around the median only where it ships", () => {
    const shipping = { ...result, decisions: result.decisions.map((d) => ({ ...d, ships: true })) };
    const entry = inflowEntry(shipping, inflow, null, null) as {
      horizons: { published: boolean; p10?: number; p50?: number; p90?: number }[];
    };
    for (const h of entry.horizons) {
      expect(h.published).toBe(true);
      expect(h.p10!).toBeLessThanOrEqual(h.p50!);
      expect(h.p50!).toBeLessThanOrEqual(h.p90!);
    }
    const refused = inflowEntry({ ...result, decisions: result.decisions.map((d) => ({ ...d, ships: false })) }, inflow, null, null) as {
      horizons: { published: boolean; p50?: number }[];
    };
    expect(refused.horizons.every((h) => !h.published && h.p50 === undefined)).toBe(true);
  });
});

describe("the rain conditioner (§5.4)", () => {
  const precip: DailySeries = new Map();
  for (let i = 0; i < 20 * 365; i++) precip.set(addDays("2005-01-01", i), (i % 17) / 3);

  it("sums the sixteen days after a start, and refuses a window with a gap", () => {
    expect(rainAfter(precip, "2010-01-01", 2)).toBeCloseTo(precip.get("2010-01-02")! + precip.get("2010-01-03")!, 12);
    expect(rainAfter(new Map([["2010-01-02", 1]]), "2010-01-01", 2)).toBeNull();
  });

  it("keeps the nearest half by rain total, never fewer than the minimum, in year order", () => {
    const paths: AnalogPath[] = [2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019].map((year) => ({
      year,
      startDate: `${year}-06-01`,
      inflowM3s: [1],
      totalHm3: 0,
    }));
    const totals = new Map(paths.map((p, i) => [p.startDate, i * 10]));
    const kept = nearestByRain(paths, 42, (start) => totals.get(start) ?? null);
    expect(kept.map((p) => p.year)).toEqual([2012, 2013, 2014, 2015, 2016]);
    expect(nearestByRain(paths.slice(0, 5), 0, (start) => totals.get(start) ?? null)).toHaveLength(4);
  });

  it("leaves an origin with no rain total unconditioned", () => {
    const variant = perfectForesightRain(new Map(), "paute");
    const paths: AnalogPath[] = [{ year: 2010, startDate: "2010-06-01", inflowM3s: [1], totalHm3: 0 }];
    expect(variant.select!(paths, "2020-06-01")).toBe(paths);
  });
});
