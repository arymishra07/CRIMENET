# Identity Resolution Model

CrimeNet's identity-resolution logic (both text-based person matching in `entity-resolution.service.ts` and face matching in `face-match.service.ts` / `face-identity-resolution.service.ts`) follows a confidence-tiered review model. This approach is adapted from Stage 3 ("Resolution Reasoner") of this project's SIH research notes on epistemic rigor in investigative AI systems.

## Core Rule: "Never upgrade an inference into an observation."

In this codebase, an automated match—no matter how confident the similarity score—only ever creates a `PENDING` candidate for an investigator to review. It never silently writes a `CONFIRMED` status. The absolute enforcement point for this boundary is `IdentitySource.CONFIRMED` (defined in `schema.prisma`): this value means an "investigator-confirmed identity", and no automated service is permitted to write it. 

## Confidence Tiers

We use a three-tier model (HIGH / MEDIUM / LOW) defined in `resolution-confidence.ts` to surface candidates for review. The numeric thresholds differ between the text and face pipelines because their underlying mathematical distributions differ, even though they share the same conceptual vocabulary:

*   **Face Matching:** Uses cosine similarity. Thresholds are 0.65 (MEDIUM) and 0.85 (HIGH). Due to environmental factors (lighting, angles) degrading cosine similarity continuously, lower absolute numbers represent strong matches.
*   **Text Matching:** Uses Levenshtein-derived fuzzy ratios. Thresholds are 0.80 (MEDIUM) and 0.90 (HIGH). Text matches rarely differ by more than a few typos, so a higher absolute ratio is required for the same level of confidence.

## Out of Scope

The full research framework (comprising 5 analytical models, a 10-stage pipeline, a GNN/Bayesian-network ML layer, and Contradiction/Gap-Detection/Critic engines) was reviewed but is explicitly **NOT implemented**. It is a multi-month conceptual framework, not a realistic target for this codebase's current architecture. 

The Stage 3 confidence-tier model was the single piece adopted because it directly fixed a real, self-documented bug in the existing face-identity-resolution code. The rest of the framework has no corresponding gap in the current implementation and is safely deferred.
