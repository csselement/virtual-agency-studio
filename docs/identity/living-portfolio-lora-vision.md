# Living Portfolio and LoRA Refinement Vision

Status: future product vision; not current capability

Recorded: 2026-07-11

Source context: the "LoRA Training Consistency" product discussion

## Vision

VAS should treat a character's approved visual portfolio as the durable product asset and each LoRA as a versioned, replaceable derivative of that portfolio. The long-term advantage is not a particular trainer. It is an observable, human-governed loop that creates diverse identity evidence, rejects drift, builds balanced training sets, evaluates checkpoints, detects weak coverage, and proposes the next targeted shoot.

```text
Character Constitution + approved Identity Pack
                    |
                    v
          Coverage plan and assignments
                    |
                    v
       Prompt generation and image production
                    |
                    v
       Automated scoring and deduplication
                    |
                    v
              Human portfolio review
                    |
                    v
       Versioned training-set assembly
                    |
                    v
       External LoRA training and checkpoints
                    |
                    v
        Fixed evaluation and human approval
                    |
                    +------> gap analysis ------+
                    |                            |
                    +<---- targeted new shoot <-+
```

The character's Constitution, Canon, Memory, Voice Guide, Appearance Bible, and approved Identity Pack remain authoritative. A LoRA learns visual identity; it must not become the source of truth for personality, biography, judgment, or authority.

## Intended workflow

### 1. Establish an approved identity

Begin with a small, high-quality casting or seed shoot rather than a mass generation run. Generate roughly 40-80 controlled portraits focused on facial geometry, then have the operator select and approve the canonical identity references. Current VAS Identity Pack rules remain the approval boundary.

Initial generations may use the configured VAS image providers and identity-capable workflows. The exact model or service is replaceable; all provider choices, workflow versions, seeds, prompts, and outputs must remain observable through Runs and RunEvents.

### 2. Plan portfolio coverage

Create a coverage matrix before expanding the dataset. It should deliberately vary transient conditions while preserving identity:

- face views: front, opposing three-quarter views, opposing profiles, and appropriate rear/head-turn evidence;
- framing: close portrait, waist-up, full body, seated, and action;
- expression: neutral plus varied natural emotions;
- camera: high, low, eye-level, and meaningfully different focal-length families;
- lighting: studio, window, overcast, direct daylight, golden hour, and night scenarios;
- wardrobe: multiple silhouettes, colors, and contexts without one signature outfit dominating;
- setting: indoor, outdoor, domestic, workplace, travel, street, and editorial contexts;
- body evidence: proportions and views required by the Identity Pack body canon.

Hermes or another text-planning provider may propose assignments and prompt variants from the approved character records. It must not invent identity from conversational memory. Prompt lineage should point to the exact Constitution, Appearance Bible, Identity Pack, coverage assignment, and workflow version used.

### 3. Generate a broad candidate pool

For a mature identity, a portfolio expansion run may generate hundreds of candidates, potentially 300-1,000, in bounded batches. Batch size, provider cost, retry rules, and maximum spend must be operator-controlled.

Each batch is an observable VAS Run. Candidate generation must stop visibly on missing identity conditioning, provider failure, unsafe configuration, budget limits, or failed workflow preflight. Scale is useful only when the candidate space is intentionally diverse; producing hundreds of near-duplicates is not progress.

### 4. Score and triage candidates

Automated analysis should rank and explain candidates, not silently declare them canonical. Candidate checks may include:

- face detection and similarity against multiple approved references;
- face-count and crop validation;
- blur, compression, eye, hand, limb, and anatomy defect detection;
- requested view, framing, expression, wardrobe, and setting classification;
- perceptual and embedding-based duplicate clustering;
- prompt/assignment compliance and provenance completeness;
- conflict with body canon or other hard negative identity rules.

The current calibrated VAS evaluator can contribute face evidence, but no single embedding score is sufficient for identity approval. Future scoring should preserve raw measurements, model/version information, thresholds, explanations, and uncertainty. Hard identity failures should fail closed; borderline candidates should enter review.

### 5. Curate the living portfolio

The operator reviews the strongest, most diverse survivors rather than every raw output. Review decisions should distinguish at least:

- approved portfolio image;
- approved for training;
- portfolio-only, not training-eligible;
- needs revision or targeted regeneration;
- rejected for identity drift;
- rejected for quality, duplication, or coverage mismatch.

Approval should favor identity truth and useful coverage over beauty alone. A plausible target after filtering may be 100-200 high-value images, but VAS should optimize for balanced evidence rather than a fixed count.

### 6. Build a versioned training set

VAS should assemble a training subset from approved, training-eligible portfolio images. The builder should maximize coverage and minimize redundancy, then freeze the result as an immutable, hashed package tied to the Identity Pack version.

Captions should use the unique activation token for identity and explicitly describe transient attributes such as wardrobe, backdrop, crop, lighting, pose, view, and expression. This helps keep those conditions separable from the identity. Captions, however, are not a substitute for dataset diversity.

The export should include paired images and captions, source hashes, selection rationale, coverage report, training configuration, fixed validation prompts and seeds, trainer revision, trigger token, and package checksums. Training credentials must remain outside VAS.

### 7. Train externally and retain checkpoints

The current approved path is Ostris AI Toolkit with FLUX.2-dev on external NVIDIA compute, following the repo-local `train-vas-lora` operating guide. The architecture should keep the trainer replaceable so later measured evidence can justify a different implementation.

Training is its own observable rollout. VAS should register the external job, costs, configuration, logs, samples, checkpoints, and final hashes without pretending to own cloud credentials or billing controls. Saved checkpoints are candidates; the final checkpoint is not automatically the best.

### 8. Evaluate before registration or activation

Use fixed prompts and seeds to compare checkpoints across:

- front, three-quarter, and profile likeness;
- close portrait and full-body stability;
- expression, lighting, wardrobe, setting, and pose changes;
- hands and body anatomy;
- age, heritage, facial geometry, and proportion drift;
- unwanted reproduction of training backdrops, outfits, crops, or poses;
- LoRA-only versus LoRA plus selected Identity Pack references;
- prompt obedience, output stability, speed, and cost.

Automated metrics should support a human checkpoint decision. Registration requires exact lineage back to the immutable training set and Identity Pack. Activation requires the existing workflow preflight, identity regression, overfit checks, and operator approval. Training success is not activation success.

### 9. Detect gaps and commission targeted shoots

Evaluation failures should become structured coverage gaps rather than a reason to regenerate everything. Examples include weak left profile, unstable full-body proportions, insufficient low-light evidence, or an outfit/background entanglement.

VAS may propose a targeted assignment, such as 30-50 candidates for one missing condition. The operator approves the assignment, reviews survivors, and decides whether they enter a new portfolio/training-set version. The system then retrains or fine-tunes only through a new versioned rollout; it never mutates an approved training package in place.

## Proposed records and lineage

Future implementation should consider first-class records for:

- `PortfolioImage`: asset, character, Identity Pack, approval and training eligibility;
- `CoverageAssignment`: required view/condition, prompt plan, target count, and status;
- `CandidateAssessment`: metric values, evaluator versions, defects, uncertainty, and recommendation;
- `DuplicateCluster`: related candidates and the retained representative;
- `TrainingSetVersion`: immutable image/caption membership, hashes, balance report, and approvals;
- `TrainingRollout`: external trainer/config revision, compute target, cost ceiling, status, and artifacts;
- `CheckpointEvaluation`: fixed prompt/seed results, metrics, overfit findings, and human decision;
- `CoverageGap`: evidence, severity, proposed assignment, and resolution version.

Every automated mutation should flow through `RunService` or `RunQueue`. Expected event families include coverage proposed/approved, candidate generated/scored/clustered, portfolio decision recorded, training set assembled/approved, external training observed, checkpoint evaluated, gap detected, model registered, and activation approved or blocked.

## Metadata to retain per generated image

- character, Identity Pack, and coverage-assignment versions;
- generation provider, base model/checkpoint, workflow and node-map versions;
- LoRAs and reference images used, including weights and roles;
- prompt, negative prompt, seed, sampler, steps, guidance, dimensions, and content tier;
- intended and detected camera view, framing, focal-length family, pose, expression, lighting, outfit, and setting;
- identity and quality measurements with evaluator versions;
- duplicate-cluster membership;
- operator decisions, reasons, and timestamps;
- source asset hash and complete Run/artifact lineage.

## Suggested implementation sequence

1. Add portfolio approval/training-eligibility states and structured generation metadata.
2. Add coverage matrices, assignments, and diversity reporting.
3. Add explainable candidate scoring, defect checks, and duplicate clustering behind human review.
4. Add immutable balanced training-set versions and expanded export manifests.
5. Add external training-rollout and checkpoint-evaluation records without storing provider credentials.
6. Add fixed evaluation matrices, LoRA registration, regression, and activation gates.
7. Add gap detection and operator-approved targeted assignment loops.

Each phase should ship with mock-provider support, readable RunEvents, migration/tests, UI review states, and explicit known gaps before the next phase begins.

## Non-goals and guardrails

- Do not claim that any specific creator uses a particular private trainer without evidence.
- Do not reduce quality to image count, training steps, or a single face-similarity score.
- Do not auto-approve portfolio images, training sets, checkpoints, canon, or Constitution changes.
- Do not allow automatic portfolio growth to redefine an approved identity through feedback loops.
- Do not store cloud credentials in VAS, exported packages, logs, or shell history.
- Do not expose arbitrary filesystem paths through API responses.
- Do not activate an unsupported workflow by renaming or weakening an existing gate.
- Do not treat synthetic dataset generation as proof of consent, rights, provenance, or publishing eligibility; those remain explicit operator responsibilities.
