# Inflow forecasts — the plants whose level is not the question

Generated 2026-12-30T19:58:08Z by `npm run forecast` from the committed tables; no network. For the run-of-river and daily-storage plants the level is an operating decision taken within the day, so the target is the water arriving: the mean inflow over the next 7 and 14 days, in m³/s. Origins every 7 days from 2018-01-01, once a plant has 730 days of inflow; each rung sees only data up to its origin.

- **persistence** holds the origin day's inflow.
- **climatology** is the median of the same calendar window's mean over every earlier year.
- **analogue** takes each earlier year's window mean scaled by today's 7-day flow over that year's (clamped to 0.33–3), and, where the plant's catchment centroid has adequate ERA5, first keeps the 50% of years whose 16 days of rain before the origin were nearest today's.
- **ensemble**, the published rung since 2026-09-25, is the mean of four guesses that remember today's river for different lengths of time: persistence, the analogue rung, the trailing 30-day mean, and climatology pooled over starts -14, -7, 0, 7, 14 days from the calendar day — and of a short-range river forecast's anomaly where one is supplied. Until 2026-12-22 it was the analogue and climatology rungs alone. The other members were chosen on origins before 2023 and then scored on the origins since, where they cut the error by about 12% at 7 days and 10% at 14, at every plant. A river forecast was a member in amaluza 0%, coca_codo_sinclair 0%, agoyan 18%, manduriacu 24%, minas_san_francisco 24%, delsitanisagua 0% of the scored cases.

A plant's forecast is published at a horizon only where the ensemble's MAE beats *both* persistence and climatology over the same origins. Its band is the ensemble median widened by its own out-of-sample residual quantiles, as every forecast here is.

## Verdict

| plant | origins | horizon | ensemble MAE | analogue | persistence | climatology | ensemble coverage p10–p90 | published |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Amaluza | 469 | 7 d | 34.2 | 43.1 | 51.1 | 47.0 | 83% | **yes** |
| Amaluza | 469 | 14 d | 33.3 | 43.5 | 52.5 | 41.6 | 84% | **yes** |
| Coca Codo Sinclair | 355 | 7 d | 78.1 | 101.7 | 117.5 | 93.8 | 80% | **yes** |
| Coca Codo Sinclair | 355 | 14 d | 72.2 | 100.1 | 119.1 | 80.3 | 78% | **yes** |
| Agoyán | 370 | 7 d | 30.2 | 39.8 | 41.0 | 39.9 | 81% | **yes** |
| Agoyán | 370 | 14 d | 29.1 | 40.6 | 42.4 | 36.8 | 80% | **yes** |
| Manduriacu | 274 | 7 d | 36.6 | 50.8 | 45.0 | 59.7 | 83% | **yes** |
| Manduriacu | 274 | 14 d | 39.5 | 49.1 | 50.0 | 55.9 | 77% | **yes** |
| Minas San Francisco | 270 | 7 d | 20.1 | 27.1 | 28.4 | 29.9 | 80% | **yes** |
| Minas San Francisco | 270 | 14 d | 20.9 | 26.6 | 31.1 | 28.0 | 81% | **yes** |
| Delsitanisagua | 276 | 7 d | 11.9 | 14.9 | 16.5 | 15.7 | 77% | **yes** |
| Delsitanisagua | 276 | 14 d | 10.7 | 13.9 | 15.9 | 14.0 | 77% | **yes** |

Published: amaluza 7 d, amaluza 14 d, coca_codo_sinclair 7 d, coca_codo_sinclair 14 d, agoyan 7 d, agoyan 14 d, manduriacu 7 d, manduriacu 14 d, minas_san_francisco 7 d, minas_san_francisco 14 d, delsitanisagua 7 d, delsitanisagua 14 d. Recorded negatives: none. Where climatology wins at 14 days the rivers are forgetting today's flow within a fortnight, and the honest forecast is the calendar; where persistence wins the flow is regulated upstream enough that today's number is the best guess for next week. Neither is published as an inflow forecast, because neither is a forecast this repository made.

## GEOGLOWS' forecast as a member

At the plants where GEOGLOWS' forecast earned a place (Agoyán, Manduriacu, Minas San Francisco; `src/lib/features/geoglows.ts`), it is the ensemble's fifth member on every origin whose next day's issue is stored (from 2024-07-01) and whose horizon it reaches (ten days). On those cases the ensemble with and without it:

| plant | horizon | cases | MAE with | MAE without |
|---|---:|---:|---:|---:|
| agoyan | 7 d | 130 | 27.6 | 29.0 |
| manduriacu | 7 d | 124 | 32.6 | 37.8 |
| minas_san_francisco | 7 d | 129 | 21.3 | 22.4 |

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
| amaluza | 7 d | persistence | 469 | 51.1 | -4.1 | 80% (457) | 18.0 |
| amaluza | 7 d | climatology | 469 | 47.0 | -7.6 | 84% (457) | 15.6 |
| amaluza | 7 d | analogue | 469 | 43.1 | -3.1 | 84% (457) | 15.2 |
| amaluza | 7 d | ensemble | 469 | 34.2 | -2.8 | 83% (457) | 11.9 |
| amaluza | 14 d | persistence | 468 | 52.5 | -4.0 | 82% (456) | 18.4 |
| amaluza | 14 d | climatology | 468 | 41.6 | -9.1 | 84% (456) | 13.5 |
| amaluza | 14 d | analogue | 468 | 43.5 | -5.1 | 82% (456) | 15.5 |
| amaluza | 14 d | ensemble | 468 | 33.3 | -3.9 | 84% (456) | 11.7 |
| coca_codo_sinclair | 7 d | persistence | 355 | 117.5 | -8.2 | 82% (343) | 43.7 |
| coca_codo_sinclair | 7 d | climatology | 355 | 93.8 | 30.6 | 78% (343) | 30.0 |
| coca_codo_sinclair | 7 d | analogue | 355 | 101.7 | 0.2 | 83% (343) | 34.2 |
| coca_codo_sinclair | 7 d | ensemble | 355 | 78.1 | 6.7 | 80% (343) | 25.6 |
| coca_codo_sinclair | 14 d | persistence | 340 | 119.1 | -7.1 | 79% (328) | 43.7 |
| coca_codo_sinclair | 14 d | climatology | 340 | 80.3 | 22.4 | 77% (328) | 25.1 |
| coca_codo_sinclair | 14 d | analogue | 340 | 100.1 | -5.6 | 79% (328) | 34.2 |
| coca_codo_sinclair | 14 d | ensemble | 340 | 72.2 | 2.7 | 78% (328) | 23.8 |
| agoyan | 7 d | persistence | 370 | 41.0 | -1.4 | 83% (358) | 15.6 |
| agoyan | 7 d | climatology | 370 | 39.9 | 4.1 | 76% (358) | 13.6 |
| agoyan | 7 d | analogue | 370 | 39.8 | 0.5 | 83% (358) | 13.9 |
| agoyan | 7 d | ensemble | 370 | 30.2 | 2.2 | 81% (358) | 10.4 |
| agoyan | 14 d | persistence | 360 | 42.4 | -1.9 | 80% (348) | 16.2 |
| agoyan | 14 d | climatology | 360 | 36.8 | 0.9 | 75% (348) | 12.1 |
| agoyan | 14 d | analogue | 360 | 40.6 | -3.7 | 81% (348) | 14.6 |
| agoyan | 14 d | ensemble | 360 | 29.1 | -1.3 | 80% (348) | 10.4 |
| manduriacu | 7 d | persistence | 274 | 45.0 | -3.7 | 77% (262) | 16.6 |
| manduriacu | 7 d | climatology | 274 | 59.7 | 28.7 | 76% (262) | 20.2 |
| manduriacu | 7 d | analogue | 274 | 50.8 | 0.6 | 83% (262) | 17.4 |
| manduriacu | 7 d | ensemble | 274 | 36.6 | 11.1 | 83% (262) | 12.7 |
| manduriacu | 14 d | persistence | 253 | 50.0 | -3.4 | 76% (241) | 18.7 |
| manduriacu | 14 d | climatology | 253 | 55.9 | 25.4 | 76% (241) | 19.2 |
| manduriacu | 14 d | analogue | 253 | 49.1 | -1.8 | 85% (241) | 17.2 |
| manduriacu | 14 d | ensemble | 253 | 39.5 | 6.7 | 77% (241) | 13.5 |
| minas_san_francisco | 7 d | persistence | 270 | 28.4 | -3.8 | 79% (258) | 12.0 |
| minas_san_francisco | 7 d | climatology | 270 | 29.9 | 9.3 | 76% (258) | 11.3 |
| minas_san_francisco | 7 d | analogue | 270 | 27.1 | 0.6 | 81% (258) | 10.4 |
| minas_san_francisco | 7 d | ensemble | 270 | 20.1 | 4.0 | 80% (258) | 7.8 |
| minas_san_francisco | 14 d | persistence | 269 | 31.1 | -3.9 | 81% (257) | 12.9 |
| minas_san_francisco | 14 d | climatology | 269 | 28.0 | 7.4 | 75% (257) | 10.3 |
| minas_san_francisco | 14 d | analogue | 269 | 26.6 | -3.5 | 80% (257) | 10.4 |
| minas_san_francisco | 14 d | ensemble | 269 | 20.9 | 0.5 | 81% (257) | 7.9 |
| delsitanisagua | 7 d | persistence | 276 | 16.5 | 0.4 | 75% (264) | 6.4 |
| delsitanisagua | 7 d | climatology | 276 | 15.7 | -2.2 | 78% (264) | 5.3 |
| delsitanisagua | 7 d | analogue | 276 | 14.9 | 0.2 | 76% (264) | 5.6 |
| delsitanisagua | 7 d | ensemble | 276 | 11.9 | -0.1 | 77% (264) | 4.4 |
| delsitanisagua | 14 d | persistence | 275 | 15.9 | 0.4 | 75% (263) | 5.9 |
| delsitanisagua | 14 d | climatology | 275 | 14.0 | -2.8 | 78% (263) | 4.6 |
| delsitanisagua | 14 d | analogue | 275 | 13.9 | -0.2 | 78% (263) | 5.2 |
| delsitanisagua | 14 d | ensemble | 275 | 10.7 | -0.6 | 77% (263) | 3.9 |

## Amaluza's level: not forecast, and why

Amaluza is the one other reservoir where a level forecast could mean something, as the cascade below Mazar. The shipped water balance was run on it once (2026-09-23, 105 monthly origins, Amaluza's level and inflow with Molino's production as the release): it lost to persistence by 220% at 7 days (MAE 5.55 m against 1.73 m) and by 119% at 90 days (8.56 m against 3.90 m). Amaluza holds a few hours of Molino's turbine flow and is silted; its level moves with the day's dispatch, not with the season, and a rule curve fitted over years has nothing to hold on to. A real cascade model would route Mazar's simulated release and the inter-dam inflow through a daily dispatch rule for Molino, which this data does not constrain. What is published for Amaluza is its inflow, above, where the ensemble earns it.
