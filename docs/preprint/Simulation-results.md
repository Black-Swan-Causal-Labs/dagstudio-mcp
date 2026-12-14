# DAG Studio | Simulation study

Proposed replacement for the numerical example in Section 3.3 of the July 6 manuscript. The study used engine 0.4.0+b5b3f61.

## Methods

We used a six-node linear Gaussian structural equation model to illustrate how adjustment for a post-treatment mediator can change the estimand. The node labels describe a hypothetical study of SGLT2 inhibitor initiation and cardiovascular outcomes. We represented treatment and outcome as continuous variables to isolate the effect of adjustment. All coefficients were chosen for illustration. The direction and magnitude of the simulated effects have no clinical interpretation.

Age, baseline eGFR and prior heart failure were independent standard normal variables. Each was a common cause of treatment and outcome. Treatment affected the outcome directly and through post-treatment A1c. Every edge coefficient was 0.5. Each non-root variable had an independent, normally distributed residual with mean zero and variance 0.25. Under this model the total effect of a one-unit exposure increase is 0.5 + 0.5 × 0.5 = 0.75.

We generated 100 datasets of 10,000 observations with seeds 1 through 100 using the xoshiro128ss-fmix32-v1 generator. We compared three ordinary least squares regressions within each dataset. The first included only treatment, the second added all three baseline common causes, and the third also included post-treatment A1c. For each model, we estimated bias as the mean treatment coefficient minus the known total effect. We calculated the Monte Carlo standard error of each mean as the sample standard deviation of the 100 coefficients divided by 10.

## Results

| Adjustment | Mean coefficient | Estimated bias for the total effect | Monte Carlo SE |
|---|---:|---:|---:|
| None | 1.49915 | +0.74915 | 0.00064 |
| Age, eGFR and prior heart failure | 0.75038 | +0.00038 | 0.00096 |
| Baseline variables and post-treatment A1c | 0.50068 | −0.24932 | 0.00098 |

Adjustment for baseline common causes recovered the specified total effect within Monte Carlo uncertainty. Including post-treatment A1c yielded a mean coefficient close to the model’s direct effect of 0.50. Under these assumptions, blocking the mediated pathway removes one-third of the total effect. A valid adjustment set for the total effect remained available even when the proposed analysis included the mediator.

This example assumes no unmeasured mediator–outcome confounding and no exposure–mediator interaction. The direct-effect interpretation depends on these assumptions. A baseline A1c measurement would require a separate node and a new assessment of the causal structure.

## Reproduction notes

Use the analytical MCP repository at commit b5b3f61. After installing locked dependencies, run the following commands from the repository root.

```sh
npm run build
node --import tsx scripts/preprint-simulation.mts
```

[Full results and ordered graph](sglt2-results.json) include seed 42 for a single-run cross-check. The script calls the local analytical handler directly. It does not measure how an AI agent selects tools or reasons about an unfamiliar graph. The 10,000 rows at seed 42 were distinct. This regression check addresses the previous repetition failure and does not establish generator quality for every application.
