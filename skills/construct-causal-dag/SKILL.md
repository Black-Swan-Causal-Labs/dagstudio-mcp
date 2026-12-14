---
name: construct-causal-dag
description: Draft a causal DAG from a research question or study design with DAG Studio. Use for new causal hypotheses. For appraisal of a supplied graph, use review-causal-dag.
---

# Construct a causal DAG

Identify the population, treatment contrast, time zero, outcome, follow-up and estimand. Ask only about missing details that would change the graph. If timing is ambiguous, describe alternative graphs rather than silently choosing one.

Separate user-specified relationships from hypotheses. Give a short rationale for each proposed arrow. Distinguish repeated measurements by time and encode unmeasured common causes as latent. Treat a published adjustment list as a proposed analysis. It does not establish a causal role. Leave uncertain variables unresolved and name them explicitly.

Draft acyclic dagitty text with one exposure and outcome. Use stable identifiers and provide a label key. For example, if C causes both treatment X and outcome Y, and X affects Y through M as well as directly, use the following graph.

```text
dag { X [exposure]; Y [outcome]; C -> X; C -> Y; X -> M; M -> Y; X -> Y }
```

If available, use parse_dagitty and compare the parsed nodes, directions and roles to the draft. For a total effect, call analyze_dag and report measured minimal adjustment sets conditional on the proposed arrows. In the example, C alone suffices. Do not adjust for M to estimate the total effect. Distinguish an empty adjustment set from no valid measured set. For a direct effect, time-varying confounding or selection, state what the total-effect analysis cannot establish.

Present the graph, the most consequential uncertain assumptions, and any alternative that changes adjustment. State which checks actually ran. Keep changes in the proposal unless the researcher explicitly approves updating their canvas. If tools are unavailable, label the review manual.
