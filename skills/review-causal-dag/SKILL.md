---
name: review-causal-dag
description: Audit an existing causal DAG or proposed adjustment set for a specified effect with DAG Studio, including missing common causes, temporal ambiguity, collider bias and overadjustment. Use construct-causal-dag for a new diagram.
---

# Review a causal DAG

Preserve the original graph. Read the live graph with get_current_dag or parse supplied dagitty syntax with parse_dagitty. Check for dropped variables, cycles, reversed arrows, exposure and outcome roles, latent nodes, and measurement times. Report discrepancies before interpreting results.

State the intended intervention, comparator, time zero, follow-up and effect. Review biological or substantive assumptions separately from graphical implications. Identify unsupported arrows and missing causes as questions for the researcher. Do not infer a modifier or an interaction scale from arrow patterns.

For total effects, use analyze_dag and check_overadjustment on the same graph. On WebMCP use analyze_current_dag and check_adjustment_set. Use exact node IDs. Distinguish three findings.

- Does any measured set meet the backdoor criterion? An empty set can be valid. Failure of this criterion leaves other identification methods open.
- Does the proposed set block open backdoor paths without opening others? Report a concrete path if available.
- Does the proposed set include descendants, mediators or unavailable measurements? Report these even if all backdoor paths are blocked.

For X → M → Y with X → Y, conditioning on M can remove part of the total effect even when no confounding exists. Check a proposed alternative separately. Flag truncated searches, uncertain temporal order and unmeasured variables. Avoid claiming a unique or exhaustive solution when enumeration was limited.

Use simulation only when requested. Record graph, coefficients, model, seed, sample size, engine and generator. Single-run differences from truth are errors. For bias, average errors across independent runs and report Monte Carlo uncertainty. Keep synthetic results distinct from observed evidence.

Summarize the decision, supporting paths, minimal changes and unresolved assumptions. Disclose unavailable checks and retain the original graph. Obtain approval before applying any edits.
