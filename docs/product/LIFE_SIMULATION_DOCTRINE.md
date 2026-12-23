# VAS Life Simulation Doctrine

## Mission

Virtual Agency Studio preserves identity while accumulating lived experience. Images, captions, audience response, and memories are evidence of a continuous fictional life rather than disconnected content outputs.

## Product hierarchy

```text
Talent
→ Life Arc
→ Experience
→ Scene
→ Documentary Asset
→ Memory
→ Changed Emotional State
→ Next Experience
```

An Experience is decided before an image prompt is compiled. Generation providers document approved scenes; they do not decide what is true about a character's life.

## Identity and continuity

- The Constitution and active Identity Pack define stable identity.
- Emotional state, needs, goals, and unresolved threads describe the character now.
- Memories accumulate automatically with explicit Run, event, and Experience lineage.
- Memory is fallible and may be corrected or retracted.
- Canon is curated truth and always requires director approval.
- Constitution changes remain versioned and human-approved.
- Appearance identity is enforced through the existing Identity Pack and generation gates, never prompt text alone.

## Emotion

Emotions must have causes and momentum. VAS records valence, arousal, intensity, visible expression, expected duration, and before/after calculations. Experiences may create happy, sad, frustrating, fearful, loving, dull, creative, or ordinary days, but the planner must ground each transition in identity, recent experience, relationships, and needs.

## Time

Character life uses an explicit narrative calendar with IANA time zones. Narrative time, record creation time, publishing time, and real wall-clock time are separate.

## Automation boundary

The initial Life Engine is assisted:

- Hermes or the deterministic mock planner proposes arcs, experiences, scenes, emotional outcomes, and memory callbacks.
- The director approves arcs, experiences, and scenes before production.
- Completing an Experience updates emotion and memory automatically and visibly.
- Canon and Constitution never change automatically.
- Autonomous mode remains unavailable until assisted planning has measured acceptance, continuity-error, correction, identity-pass, and provider-failure rates.

## Observability

Every automated mutation flows through `RunService` and emits readable events, artifacts, provider jobs, and decisions. Invalid structured output, invented record IDs, impossible chronology, provider failure, or failed identity enforcement stops visibly and does not silently mutate character state.
