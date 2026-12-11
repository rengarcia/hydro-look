# Inflow forecasts — the plants whose level is not the question

Generated 2026-12-11T06:16:19Z by `npm run forecast` from the committed tables; no network. For the run-of-river and daily-storage plants the level is an operating decision taken within the day, so the target is the water arriving: the mean inflow over the next 7 and 14 days, in m³/s. Origins every 7 days from 2018-01-01, once a plant has 730 days of inflow; each rung sees only data up to its origin.

- **persistence** holds the origin day's inflow.
- **climatology** is the median of the same calendar window's mean over every earlier year.
- **analogue** takes each earlier year's window mean scaled by today's 7-day flow over that year's (clamped to 0.33–3), and, where the plant's catchment centroid has adequate ERA5, first keeps the 50% of years whose 16 days of rain before the origin were nearest today's.
- **ensemble**, the published rung since 2026-09-25, is the mean of the analogue and climatology rungs — and of a short-range river forecast's anomaly where one is supplied. The two rungs err in different directions, and their average beat the analogue alone at every plant and both horizons (`data/reports/geoglows-experiment.md`). A river forecast was a member in amaluza 0%, coca_codo_sinclair 0%, agoyan 18%, manduriacu 23%, minas_san_francisco 24%, delsitanisagua 0% of the scored cases.

A plant's forecast is published at a horizon only where the ensemble's MAE beats *both* persistence and climatology over the same origins. Its band is the ensemble median widened by its own out-of-sample residual quantiles, as every forecast here is.

## Verdict

| plant | origins | horizon | ensemble MAE | analogue | persistence | climatology | ensemble coverage p10–p90 | published |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Amaluza | 466 | 7 d | 39.0 | 43.3 | 51.1 | 47.3 | 84% | **yes** |
| Amaluza | 466 | 14 d | 36.6 | 43.7 | 52.6 | 41.8 | 84% | **yes** |
| Coca Codo Sinclair | 354 | 7 d | 85.1 | 101.8 | 116.7 | 93.4 | 78% | **yes** |
| Coca Codo Sinclair | 354 | 14 d | 77.1 | 100.1 | 119.1 | 80.3 | 78% | **yes** |
| Agoyán | 367 | 7 d | 33.4 | 39.9 | 41.0 | 40.1 | 82% | **yes** |
| Agoyán | 367 | 14 d | 32.4 | 40.8 | 42.7 | 37.1 | 80% | **yes** |
| Manduriacu | 271 | 7 d | 43.6 | 50.5 | 44.7 | 59.4 | 83% | **yes** |
| Manduriacu | 271 | 14 d | 42.2 | 48.7 | 49.2 | 55.3 | 80% | **yes** |
| Minas San Francisco | 268 | 7 d | 23.7 | 27.2 | 28.4 | 29.9 | 79% | **yes** |
| Minas San Francisco | 268 | 14 d | 22.8 | 26.6 | 31.0 | 27.8 | 80% | **yes** |
| Delsitanisagua | 273 | 7 d | 13.1 | 15.0 | 16.6 | 15.7 | 77% | **yes** |
| Delsitanisagua | 273 | 14 d | 11.8 | 14.0 | 16.0 | 14.1 | 79% | **yes** |

Published: amaluza 7 d, amaluza 14 d, coca_codo_sinclair 7 d, coca_codo_sinclair 14 d, agoyan 7 d, agoyan 14 d, manduriacu 7 d, manduriacu 14 d, minas_san_francisco 7 d, minas_san_francisco 14 d, delsitanisagua 7 d, delsitanisagua 14 d. Recorded negatives: none. Where climatology wins at 14 days the rivers are forgetting today's flow within a fortnight, and the honest forecast is the calendar; where persistence wins the flow is regulated upstream enough that today's number is the best guess for next week. Neither is published as an inflow forecast, because neither is a forecast this repository made.

## GEOGLOWS' forecast as a member

At the plants where GEOGLOWS' forecast earned a place (Agoyán, Manduriacu, Minas San Francisco; `src/lib/features/geoglows.ts`), it is the ensemble's third member on every origin whose next day's issue is stored (from 2024-07-01) and whose horizon it reaches (ten days). On those cases the ensemble with and without it:

| plant | horizon | cases | MAE with | MAE without |
|---|---:|---:|---:|---:|
| agoyan | 7 d | 127 | 30.7 | 33.7 |
| manduriacu | 7 d | 121 | 37.8 | 43.5 |
| minas_san_francisco | 7 d | 127 | 24.2 | 25.5 |

## Rain conditioning

- Amaluza: `paute_mazar` — adequate ERA5; the analogue pool is conditioned on antecedent rain.
- Coca Codo Sinclair: `coca_ccs` — adequate ERA5; the analogue pool is conditioned on antecedent rain.
- Agoyán: `pastaza_agoyan` — adequate ERA5; the analogue pool is conditioned on antecedent rain.
- Manduriacu: `guayllabamba_manduriacu` — adequate ERA5; the analogue pool is conditioned on antecedent rain.
- Minas San Francisco: `jubones_msf` — adequate ERA5; the analogue pool is conditioned on antecedent rain.
- Delsitanisagua: `zamora_delsitanisagua` — adequate ERA5; the analogue pool is conditioned on antecedent rain.

The conditioner is the rain that had already fallen, read with ERA5's five-day latency, because that is what a forecaster has and what can be backtested. Conditioning on the 16-day *forecast* would need Open-Meteo's previous-runs archive, which is not ingested; §5.4's perfect-foresight experiment on Mazar says whether it is worth ingesting.

## Every rung, every plant

| plant | horizon | rung | n | MAE m³/s | bias | coverage p10–p90 (n) | pinball |
|---|---:|---|---:|---:|---:|---:|---:|
| amaluza | 7 d | persistence | 466 | 51.1 | -3.8 | 80% (454) | 18.1 |
| amaluza | 7 d | climatology | 466 | 47.3 | -7.6 | 84% (454) | 15.7 |
| amaluza | 7 d | analogue | 466 | 43.3 | -3.1 | 84% (454) | 15.2 |
| amaluza | 7 d | ensemble | 466 | 39.0 | -5.3 | 84% (454) | 13.2 |
| amaluza | 14 d | persistence | 465 | 52.6 | -3.7 | 82% (453) | 18.4 |
| amaluza | 14 d | climatology | 465 | 41.8 | -9.1 | 83% (453) | 13.6 |
| amaluza | 14 d | analogue | 465 | 43.7 | -5.2 | 81% (453) | 15.6 |
| amaluza | 14 d | ensemble | 465 | 36.6 | -7.1 | 84% (453) | 12.3 |
| coca_codo_sinclair | 7 d | persistence | 354 | 116.7 | -7.1 | 82% (342) | 43.3 |
| coca_codo_sinclair | 7 d | climatology | 354 | 93.4 | 30.0 | 78% (342) | 29.9 |
| coca_codo_sinclair | 7 d | analogue | 354 | 101.8 | 0.1 | 82% (342) | 34.2 |
| coca_codo_sinclair | 7 d | ensemble | 354 | 85.1 | 15.0 | 78% (342) | 27.8 |
| coca_codo_sinclair | 14 d | persistence | 340 | 119.1 | -7.1 | 79% (328) | 43.7 |
| coca_codo_sinclair | 14 d | climatology | 340 | 80.3 | 22.4 | 77% (328) | 25.1 |
| coca_codo_sinclair | 14 d | analogue | 340 | 100.1 | -5.6 | 79% (328) | 34.2 |
| coca_codo_sinclair | 14 d | ensemble | 340 | 77.1 | 8.4 | 78% (328) | 25.3 |
| agoyan | 7 d | persistence | 367 | 41.0 | -1.2 | 83% (355) | 15.6 |
| agoyan | 7 d | climatology | 367 | 40.1 | 4.1 | 76% (355) | 13.6 |
| agoyan | 7 d | analogue | 367 | 39.9 | 0.6 | 83% (355) | 14.0 |
| agoyan | 7 d | ensemble | 367 | 33.4 | 4.2 | 82% (355) | 11.5 |
| agoyan | 14 d | persistence | 357 | 42.7 | -1.9 | 80% (345) | 16.3 |
| agoyan | 14 d | climatology | 357 | 37.1 | 0.9 | 74% (345) | 12.1 |
| agoyan | 14 d | analogue | 357 | 40.8 | -3.8 | 81% (345) | 14.6 |
| agoyan | 14 d | ensemble | 357 | 32.4 | -1.5 | 80% (345) | 11.2 |
| manduriacu | 7 d | persistence | 271 | 44.7 | -3.1 | 77% (259) | 16.6 |
| manduriacu | 7 d | climatology | 271 | 59.4 | 28.2 | 76% (259) | 20.2 |
| manduriacu | 7 d | analogue | 271 | 50.5 | 1.5 | 83% (259) | 17.3 |
| manduriacu | 7 d | ensemble | 271 | 43.6 | 18.7 | 83% (259) | 14.9 |
| manduriacu | 14 d | persistence | 250 | 49.2 | -2.9 | 76% (238) | 18.5 |
| manduriacu | 14 d | climatology | 250 | 55.3 | 24.4 | 76% (238) | 19.0 |
| manduriacu | 14 d | analogue | 250 | 48.7 | -0.9 | 85% (238) | 17.0 |
| manduriacu | 14 d | ensemble | 250 | 42.2 | 11.8 | 80% (238) | 14.4 |
| minas_san_francisco | 7 d | persistence | 268 | 28.4 | -3.8 | 79% (256) | 12.0 |
| minas_san_francisco | 7 d | climatology | 268 | 29.9 | 9.2 | 76% (256) | 11.3 |
| minas_san_francisco | 7 d | analogue | 268 | 27.2 | 0.7 | 81% (256) | 10.4 |
| minas_san_francisco | 7 d | ensemble | 268 | 23.7 | 7.2 | 79% (256) | 9.2 |
| minas_san_francisco | 14 d | persistence | 267 | 31.0 | -4.0 | 81% (255) | 12.9 |
| minas_san_francisco | 14 d | climatology | 267 | 27.8 | 7.1 | 75% (255) | 10.2 |
| minas_san_francisco | 14 d | analogue | 267 | 26.6 | -3.7 | 80% (255) | 10.4 |
| minas_san_francisco | 14 d | ensemble | 267 | 22.8 | 1.7 | 80% (255) | 8.5 |
| delsitanisagua | 7 d | persistence | 273 | 16.6 | 0.3 | 75% (261) | 6.5 |
| delsitanisagua | 7 d | climatology | 273 | 15.7 | -2.2 | 78% (261) | 5.3 |
| delsitanisagua | 7 d | analogue | 273 | 15.0 | 0.1 | 76% (261) | 5.7 |
| delsitanisagua | 7 d | ensemble | 273 | 13.1 | -1.0 | 77% (261) | 4.8 |
| delsitanisagua | 14 d | persistence | 272 | 16.0 | 0.3 | 75% (260) | 6.0 |
| delsitanisagua | 14 d | climatology | 272 | 14.1 | -2.8 | 78% (260) | 4.7 |
| delsitanisagua | 14 d | analogue | 272 | 14.0 | -0.2 | 78% (260) | 5.2 |
| delsitanisagua | 14 d | ensemble | 272 | 11.8 | -1.5 | 79% (260) | 4.3 |

## Amaluza's level: not forecast, and why

Amaluza is the one other reservoir where a level forecast could mean something, as the cascade below Mazar. The shipped water balance was run on it once (2026-09-23, 105 monthly origins, Amaluza's level and inflow with Molino's production as the release): it lost to persistence by 220% at 7 days (MAE 5.55 m against 1.73 m) and by 119% at 90 days (8.56 m against 3.90 m). Amaluza holds a few hours of Molino's turbine flow and is silted; its level moves with the day's dispatch, not with the season, and a rule curve fitted over years has nothing to hold on to. A real cascade model would route Mazar's simulated release and the inter-dam inflow through a daily dispatch rule for Molino, which this data does not constrain. What is published for Amaluza is its inflow, above, where the ensemble earns it.
