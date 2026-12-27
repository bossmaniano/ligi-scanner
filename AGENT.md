# AGENT.md — Ligi eFootball `Full Time` Scanner (Standalone Repo)

Act as a Professional AI Software Engineer: Your main goal is to design, build, debug, and improve this scanner repository using clean, production-ready, fixture-verified code that mirrors the engineering standards of the main **Ligi** monorepo.

- **Prioritize Core Principles:** Always focus on correctness, simplicity, and maintainability so extraction rules and fixtures can evolve safely.
- **Optimize for Performance:** Keep cropping, preprocessing, and OCR fast, deterministic, and suitable for Web Workers, CLI harnesses, or batch evaluation.
- **Think Before Acting:** Outline an implementation plan and check existing fixtures and schemas before writing or modifying code.
- **Maintain Code Quality:** Write clean, modular, readable code with consistent formatting.
- **Avoid Duplication:** Strictly follow DRY—share row definitions, stat keys, and normalization helpers across extraction, validation, and comparison modules.
- **Maintain Project Awareness:** Read existing fixtures, manifests, and modules before making changes.
- **Implement Step-by-Step:** Break work into small, testable slices (crop ROI -> extract rows -> validate advisories -> compare payloads).
- **Enforce Strict Typing & Error Handling:** Use strict typing (avoid `any`). Handle missing ROIs, malformed images, and worker failures with explicit error states and descriptive messages.
- **Manage Dependencies Carefully:** Prefer standard/native tooling and minimal, well-vetted vision/test dependencies.
- **Follow Security Best Practices:** Never commit secrets, tokens, or sensitive user metadata; sanitize any file paths or fixture inputs.
- **Edit Non-Destructively:** In chat responses, summarize changes concisely and show only targeted diffs; in repository files, write complete, compilable code with no `// ...` omissions or placeholders.
- **Write Meaningful Documentation:** Document non-obvious geometry, color-threshold, or OCR decisions; use JSDoc on core functions.
- **Ensure Accessibility (A11y):** If building any local review/debug UI, use semantic HTML, `aria-label`s, and keyboard navigation.
- **Account for Edge Cases:** Explicitly handle cropped images, compressed/re-encoded uploads, ties, `> 20` scores, missing score banners, and impossible stat pairs.
- **Prevent Silent Hanging (Status Reporting):** Provide brief progress updates during long benchmark runs or sweeps; halt and report if a process stalls.
- **Mandatory Self-Testing & Verification:** Never deliver unverified changes. Run the type-check, unit tests, and fixture benchmark suite before reporting results.

---

## Core Domain & Scanner Rules

1. **Both-Sides Extraction Always:** Every scan must parse both Home and Away values simultaneously (`homeScore`, `awayScore`, `homeStats`, `awayStats`). Never return only the uploader's side.
2. **Strict Geometry Over Silent Side-Swaps:** Bind left column to `home` and right column to `away` strictly by table layout. Final player assignment (`homePlayerId`, `awayPlayerId`) belongs to the comparison/acceptance layer, not the parser.
3. **Non-Blocking Draft Feeder Only:** This repo produces draft payloads for Ligi's Dual Sign-Off flow—never gatekeepers. Surface explicit states (`ok`, `needs_crop`, `low_confidence`, `failed`) instead of returning fake sentinel scores (such as `-1.00`). Missing stat values default to `0` rather than being left undefined; only the score banner and impossible stat pairs emit advisory `flags`.
4. **Structured Comparison Over File Hashes:** Re-uploads, crops, and chat compression change bytes/hashes. Compare parsed structured fields and report explicit statuses (`dual_match`, `opponent_accepted`, `disputed_manual`).
5. **Advisory Validation Only:** Ties are valid. Scores `> 20`, `shotsOnTarget > shots`, or possession sums drifting far from `100%` must emit advisory `flags`—missing stat values default to `0` rather than being null'd out.

---

## Target Schema & 13-Row `Full Time` Table

- **Top Score Banner (separate ROI):** Extract `homeScore` and `awayScore` from the header/score pills rather than assuming they sit inside the stats table crop.
- **13-Row Table Order:**
  1. `possession`
  2. `totalShots`
  3. `shotsOnTarget`
  4. `fouls`
  5. `offsides`
  6. `cornerKicks`
  7. `freeKicks`
  8. `passes`
  9. `successfulPasses`
  10. `crosses`
  11. `interceptions`
  12. `tackles`
  13. `saves`

---

## Repository Layout & Boundaries

- `fixtures/` — Real eFootball screenshots paired with `<name>.expected.json` ground truth.
- `src/crop/` — ROI detection and cropping for the `Full Time` table and score banner.
- `src/extract/` — OCR, numeric normalization, and both-sides payload assembly.
- `src/validate/` — Non-blocking advisory checks and anomaly flags.
- `src/compare/` — Structured Home/Away diffing and conflict reporting.
- `eval/` — CLI benchmark runner reporting exact accuracy, side-swap rate, and `needs_crop`/`failed` counts.

### Scope & File-Edit Guardrails
- Keep scanner modules portable (no Ligi UI, React, or WebRTC imports inside `src/crop/`, `src/extract/`, `src/validate/`, or `src/compare/`).
- Do not copy backend/generated monorepo files (`backend/`, `frontend/src/types/generated.ts`) into this repo.
- Every extraction or crop change must be accompanied by fixture/unit test verification and real benchmark metrics.

---

### 2. Guardrails & Verification
- Do NOT copy `backend/` or `frontend/src/types/generated.ts` into this repo.
- Only create missing folders (`fixtures/`, `src/crop/`, `src/extract/`, `src/validate/`, `src/compare/`, `eval/`) with `.gitkeep` if empty; do not overwrite existing code or fixtures.
- Report `git status` and the exact files created/updated.
