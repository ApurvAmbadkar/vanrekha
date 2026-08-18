# 🐅 Vanrekha — Pench Tiger Intelligence

AI-powered wildlife monitoring & movement intelligence for Pench Tiger
Reserve — camera-trap image analysis, individual tiger identification,
movement tracking, and anomaly alerts. A premium dark-forest dashboard
(Next.js + TypeScript + Tailwind):

Hackathon project: an AI-powered intelligence dashboard for forest officials.
Raw camera-trap photos are turned into **individual tiger intelligence** —
automatic filtering, individual identification, movement/home-range tracking,
and anomaly alerts.

> **Pipeline:** Camera images → Blank filtering → Tiger detection → Stripe
> identification → Individual tiger → Movement history → Anomaly detection → Alert

## Tech stack

- **Next.js 16 (App Router) + TypeScript**
- **Tailwind CSS v4**
- **Leaflet / react-leaflet** — interactive forest map
- **Supabase** — Postgres storage behind the same repository interfaces
  (`DATA_STORE=supabase`; default is the in-memory mock, so no setup needed
  for the demo)
- **Mock AI layer** (default) — simulates filtering/detection/identification
  deterministically behind real interfaces. It is explicitly labeled as
  simulated; real models (YOLO detection, embedding-based identification) can
  be swapped in without touching the rest of the app.

## Architecture

```
src/
  app/                  # Next.js App Router pages
  components/           # UI components (map, dashboard, alerts)
  lib/
    types/              # Domain types: tiger, station, observation, alert, pipeline
    data/               # Data access layer
      types.ts          #   Repository interfaces (single source of truth)
      mock/             #   In-memory implementation (hackathon demo)
      supabase/         #   Supabase implementation (mappers + store)
      index.ts          #   Composition root: DATA_STORE=mock|supabase
    anomaly/            # Anomaly engine (trend/movement detection)
      engine.ts         #   Pure detectAnomalies + store-backed engine
      config.ts         #   Thresholds (absence days, range buffer km, …)
    pipeline/           # AI pipeline
      types.ts          #   Stage contracts: ImageFilter → AnimalDetector →
                        #   TigerIdentifier → ProcessingEngine (production contracts)
      similarity.ts     #   Real cosine-similarity math for embedding matching
      embedding.ts      #   Deterministic stripe embeddings (demo data)
      real/             #   Real models: DINOv2 embedder, gallery, matching,
                        #   animal classifier, YOLO detector
      index.ts          #   Shared pipeline utilities/exports
```

The **data layer** (`src/lib/data`) is the only place that touches storage.
The **pipeline** (`src/lib/pipeline`) is the only place that touches AI.
Everything else consumes their interfaces.

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). No env vars needed — the
app defaults to the seeded in-memory demo store.

## Data backends (one env var)

The data layer is a single seam: every part of the app talks to the same
repository interfaces, and three implementations exist behind them:

| `DATA_STORE` | Backend | When to use |
| --- | --- | --- |
| `mock` (default) | Seeded in-memory demo | Instant demo, no setup |
| `file` | JSON-file persistence (`DATA_FILE`, default `data/store.json`) | **Offline field use** — a rest-house laptop with no internet; survives restarts |
| `supabase` | Postgres tables | Centralized multi-user deployment |

`file` is the offline answer: the full dataset (observations, alerts,
review audit trail, processed-image cache) lives in one JSON file, seeded
from the same deterministic demo dataset on first run, written atomically
(temp file + rename) so a crash can never corrupt it. A corrupt file
throws an operator-facing error — it is never silently wiped. Switch
backends with one env var; UI and pipeline code never change.

### Supabase (optional backend)

To run on Supabase:

1. Apply the schema: `supabase/migrations/0001_init.sql` (tables, indexes,
   RLS — read-only for anonymous clients, full CRUD for authenticated).
2. Copy `.env.example` → `.env.local` and fill in `SUPABASE_URL` +
   `SUPABASE_ANON_KEY` (or `SUPABASE_SERVICE_ROLE_KEY` to bypass RLS from
   server code).
3. Set `DATA_STORE=supabase` and run the app as usual.

`src/lib/data/supabase/` holds the implementation: pure row↔domain mappers
(snake_case columns ↔ camelCase domain objects, unit-tested) and
`createSupabaseDataStore(client)` implementing the same `DataStore`
interface as the mock. Observations, tigers, stations, and alerts all
round-trip through it; partial observation updates only touch the fields
provided (no accidental column nulling). Switching back is one env var.

### P1: processed-image dedup + persistent observations

- Every analyzed image is hashed (sha-256) and recorded in the
  `processed_images` table (`image_hash` is the PRIMARY KEY — unique).
  Re-uploading identical bytes returns the cached pipeline result
  **before** YOLO/ViT/DINOv2 run again; the /analyze page shows a
  "returned from the processed-image cache" note.
- Observations carry `image_hash` + `detection_id` + `bbox`, so each
  detection traces back to its source image and box, and duplicate
  prevention is content-based (same bytes at the same station + box =
  one observation even under a different file name).
- The original AI prediction is never overwritten: `ai_best_match` is
  preserved alongside the human-confirmed identity (`human_reviewed`).
- If the database is unreachable the save actions fail honestly with
  "Database unavailable — results cannot currently be persisted." — the
  app never claims data was saved when the store did not acknowledge it.
  Demo/mock mode is unaffected (the in-memory store never throws).

## Real identifier (real AI, honest limits)

The identification stage runs a **real vision model** today — not simulated
inference. `RealTigerEmbeddingModel` (in `src/lib/pipeline/real/`) implements
the same `TigerIdentifier` contract as the mock and does genuine work on
genuine pixels:

1. **Enrollment** — drop confirmed photos of each known tiger into
   `data/gallery/<TIGER_ID>/`, then `npm run seed:gallery`. Each photo is
   embedded with **DINOv2** (ViT-B/14, self-supervised — strong
   fine-grained features for stripe patterns) running locally via
   transformers.js/ONNX; several photos per tiger are mean-pooled into one
   unit-norm reference embedding and written to `data/gallery.json`.
2. **Query** — `npm run identify:image -- <photo>` embeds the photo and
   scores it against every gallery entry with real cosine similarity, then
   applies the same decision bands as the whole app: confident match →
   assign; ambiguous → human review; far from everyone → new individual.

Verified end-to-end with real tiger photos (see `data/gallery/README.md`
for sources/attribution):

| Query | Best score | Decision |
|---|---|---|
| exact copy of T-001's gallery photo | 1.000 (T-001) | confident match |
| different tiger, similar framing | 0.600 (T-001) | human review |
| different tiger, different pose | 0.460 (T-003) | new individual |

**Honest caveats:** DINOv2 is not trained on labeled stripe patterns, so
off-the-shelf it *approximates* individual identity — accuracy depends on
how similar gallery and query photos are. Thresholds are **prototype
values, not scientifically validated re-identification cutoffs**
(`MATCH 0.80` / `REVIEW 0.60` — confident match / possible match +
human review / unknown, configurable via `TIGER_MATCH_THRESHOLD` /
`TIGER_REVIEW_THRESHOLD`); the CLI prints full score tables to calibrate
them on your data. A real deployment fine-tunes a stripe-pattern model on
labeled camera-trap photos and enrolls multiple confirmed views per
tiger.

`RealTigerEmbeddingModel` implements the same `TigerIdentifier` contract
as any other engine stage, so it drops in wherever the interface is
accepted — `createRealIdentifier()` builds one from `data/gallery.json`
and throws a helpful error if the gallery is unseeded. Model weights
download from the Hugging Face Hub on first use (~350 MB, cached);
`next.config.ts` externalizes the runtime packages so the app build stays
clean.

### The growing catalogue: stripe extraction, auto-enrollment, persistence

Identification is not one-shot: every retained tiger capture feeds back
into a **growing, persistent catalogue** of known individuals.

- **Stripe-pattern extraction** (`src/lib/pipeline/real/stripe-signature.ts`)
  — real pixel processing, no model: the flank region is isolated and
  scored for stripe density (vertical dark-band edge energy), dark-band
  coverage, and layout periodicity (spectral concentration). It gates
  enrollment — a crop with no detectable stripe pattern is never
  enrolled as a new identity — and produces a fixed-length, queryable
  per-column signature of where the stripes sit in the frame. Honest
  scope: the signature is a coarse layout descriptor, not identity;
  identity matching remains the DINOv2 embedding.
- **Enrollment rules** (`src/lib/pipeline/real/enrollment.ts`) — precise:
  a **confident match is applied automatically** and the tiger's
  reference embedding is mean-pooled with this new view (the catalogue
  grows with every reliable sighting); a confident **new individual is
  auto-enrolled with the next free ID** (T-00N, allocated monotonically
  so an ID is never reissued); an **ambiguous match is surfaced to a
  human reviewer, never silently guessed** (`/review` queue,
  `apply-review.ts`).
- **Persistence** (`src/lib/pipeline/real/gallery-store.ts`) — the
  gallery is no longer only a JSON file: `SupabaseGalleryStore` stores
  each individual's reference embedding in the existing `tigers`
  `stripe_embedding` column, queryable via PostgREST and joinable to
  `observations` so every image, station, timestamp and GPS fix is
  linked to its individual. `FileGalleryStore` keeps the offline JSON
  path; the CLI accepts either.

Batch-identify a directory of tiger images and grow the catalogue:

```
npm run identify:catalogue -- data/captures                # grow + persist (JSON)
npm run identify:catalogue -- data/captures --dry-run      # preview only
npm run identify:catalogue -- data/captures --supabase     # persist to Supabase
```

Each capture is embedded (DINOv2), matched against the gallery, checked
for a stripe pattern, and either strengthens a known tiger, is enrolled
as a new individual, or lands in the printed review list. The run ends
with a **linkage report**: every individual → the images, stations,
timestamps and GPS fixes where it was captured (camera/timestamp parsed
from `<CAMERA>_<ISO-TIMESTAMP>_….jpg` file names; GPS from a
`--stations` JSON map).

## Real tiger-presence detection (the /analyze page)

Your own photos, real model, no mock data: the **/analyze** page (and
`npm run check:tiger -- <photo>`) answers *"is a tiger in this image?"*
with `RealAnimalDetector` — a ViT-B/16 fine-tuned on 151 animal species
(`onnx-community/animal_151_types_image_detection-ONNX`, tiger =
`panthera-tigris`), running locally via transformers.js/ONNX.

Verdicts are rank-based, tuned on real photos: tigers come out top-1 with
a clear margin (observed 0.08–0.20 raw score, 5–15× over the runner-up),
while deer/leopard/forest photos score the tiger class at exactly 0.000.
So the rule is **tiger is top-1 above a 3% floor → tiger; top-3 above 2% →
possible (inspect manually); otherwise → none** — ambiguity is reported,
never guessed. Verified live on the page's sample photos (tiger /
swimming tiger / deer / leopard).

Upload works through a server action (drag & drop or file picker, up to
10 MB); first run downloads the model (~170 MB, cached). Honest limits:
it's a *classifier*, not a box detector — no bounding box, and distant or
heavily occluded tigers can be missed, so "no tiger" means "no tiger
found".

### YOLO + ViT ensemble sidecar (boxes in the browser)

The /analyze page runs the **YOLO-World + ViT ensemble** when the Python
sidecar is up, and draws the bounding boxes on the uploaded photo:

```bash
.venv/bin/python scripts/tiger_detect_server.py   # serves 127.0.0.1:8791
```

Start it once (models load lazily on the first /analyze call, ~330 MB
YOLO + ~170 MB ViT, then stay warm). Browser uploads POST the image to
the sidecar, which returns verdict + boxes + an annotated data-URL; the
page renders the boxed image and labels the engine. If the sidecar is
unreachable, the page transparently falls back to the ViT-classifier path
(no boxes) and shows a note — nothing breaks either way. See
`scripts/tiger_detect_server.py` for endpoints. The same ensemble is
available as a CLI: `tiger_detector.py <image>`.

Confirmed detections can be **saved to the observation store**: staff pick
the camera station the photo came from (required, for coordinates + camera
id) and optionally identify the individual. Identified detections extend
the tiger's trail on the dashboard map, update its `lastSeen`, and feed the
anomaly engine immediately (new-station / village-proximity / range-shift
alerts fire from real detections). Unidentified detections are stored with
`reviewRequired` and land in the /review queue for a human to assign.

### The complete pipeline (Module 2): quality → detection → crop → DINOv2 identification

The /analyze page now runs the full real pipeline end-to-end, and the UI
shows every stage:

```
CAMERA IMAGE → IMAGE QUALITY → YOLO-WORLD (conf=0.15, per-box)
→ BOUNDING BOX → ViT VERIFICATION → TIGER CROP → DINOv2 EMBEDDING
→ GALLERY MATCH (cosine similarity) → KNOWN / POSSIBLE / UNKNOWN
→ CREATE OBSERVATION → MOVEMENT → ANOMALY ENGINE → ALERT → HUMAN REVIEW
```

- **Image quality stage** (Python, before any expensive inference):
  rejects corrupted/invalid files, tiny images and almost-black /
  almost-white / flat frames — but deliberately accepts dark night-time
  camera-trap images that still carry structure. Returns
  `{usable, qualityScore, reason}`.
- **YOLO-World detection** keeps its low `conf=0.15` for hidden /
  camouflaged tigers, and every box keeps its **own** confidence (two
  tigers at 0.87 and 0.51 stay 0.87 and 0.51 — never a global max).
- **ViT verification** runs per box on the padded crop; rejected boxes
  (deer, leopard) are reported and skipped.
- **Tiger crop** — the padded crop of each verified box is what gets fed
  to DINOv2 (never the whole frame), and is shown in the UI.
- **DINOv2 individual identification** (transformers.js/ONNX, in the
  server action) embeds the crop and matches against `data/gallery.json`
  with real cosine similarity → `CONFIDENT MATCH` (≥ 0.80) /
  `POSSIBLE MATCH` (0.60–0.79, human review) / `UNKNOWN INDIVIDUAL`
  (< 0.60) / `UNAVAILABLE` (embedder or gallery failure — analysis still
  succeeds, with an honest note). Thresholds are prototype values, not
  scientifically validated re-identification cutoffs, and are tunable via
  `TIGER_MATCH_THRESHOLD` / `TIGER_REVIEW_THRESHOLD`.
- **Save** persists the observation (with detection + identification
  confidences), extends the tiger's trail, and runs the anomaly engine
  (village-proximity / new-station / range-shift alerts). Identity is
  always a human decision: a confident match is pre-filled but can be
  changed; anything below confident goes to `/review` unidentified.
  Reprocessing the same image at the same station with the same
  assignment is **deduplicated** (no double observations).
- The expandable **AI Processing Details** block on /analyze exposes the
  raw evidence (per-box confidences/coords, verification labels, ranked
  gallery candidates) for judges, with honest terminology: *YOLO-World
  detection · ViT-based verification · DINOv2 visual embedding /
  re-identification prototype*.

### Terminology is kept precise (never overclaim)

Four distinct numbers are never conflated:

1. **Detection confidence** — YOLO-World's box score (a tiger-like object
   is present in that box).
2. **Species verification confidence** — ViT classifier score that the
   crop is a tiger.
3. **Visual similarity** — DINOv2 cosine similarity to the best gallery
   match. This is a **prototype matching score, not identification
   accuracy or probability**, and the UI says exactly that. Statuses are
   `CONFIDENT MATCH` / `POSSIBLE MATCH` / `UNKNOWN`.
4. **Monitoring priority score** — the anomaly engine's 0–100
   explainable score; labeled monitoring priority, never a probability of
   harm.

Human-confirmed records keep the AI's original best match: the review
workflow stores `aiBestMatch` (the model's prediction) alongside the
`Human-confirmed identity` (the staff decision), and the AI result is
never overwritten by the human result.

Python tests live in `test_tiger_detector.py` (run with
`.venv/bin/python -m pytest test_tiger_detector.py`); the TS side has
orchestration/identification/observation tests in
`src/lib/pipeline/real/pipeline.test.ts`.

### Blank-frame filtering at ingestion (safe, reversible removal)

Raw camera-trap deployments generate huge numbers of blank frames
(wind-triggered grass, missed triggers, lens caps, uniform sky) that
carry no data but cost real inference time downstream. `filter:blanks`
classifies every frame in a raw image directory and removes the blanks
from the working dataset — **without ever deleting irreversibly on its
own**:

- **Two tiers.** Tier 1 (always, zero model cost) computes pixel
  statistics — std dev, entropy, edge density — from the decoded
grayscale. Tier 2 (optional `--classifier`) runs the 151-species ViT
animal classifier on every frame stats cannot decide, so a dark night
tiger with a decisive animal top-1 is rescued rather than moved.
- **Confidence threshold gates the move.** Only frames with
  `blankConfidence >= 0.9` (tunable via `--confidence` or
  `BLANK_QUARANTINE_THRESHOLD`) are moved. Statistically uniform frames
  (black, white, flat, no edges) reach it on stats alone; everything
  ambiguous lands in a **review band** that is reported but never
  auto-moved — a misclassified frame is irreplaceable field data.
- **Quarantine is reversible.** Blank frames are *moved* to
  `<dir>/.quarantine/` and recorded in a manifest (original path +
  sha256 + confidence). `--restore` moves them back, verifying hashes
  first. Permanent deletion is the separate, explicit `--purge` step and
  asks for confirmation.
- **The report says what was removed and what it saved:** frames
  scanned / kept / review / quarantined, bytes removed from the dataset,
  and estimated downstream inference time avoided (YOLO → ViT → DINOv2
  at ~3 s/frame, tunable via `BLANK_FRAME_INFERENCE_MS`).

```
npm run filter:blanks -- data/raw                 # scan + report (dry-run, default)
npm run filter:blanks -- data/raw --apply         # move blanks to quarantine
npm run filter:blanks -- data/raw --restore       # move quarantined frames back
npm run filter:blanks -- data/raw --purge --yes   # permanently delete quarantined frames
```

Implementation: `src/lib/pipeline/real/blank-filter.ts` (pure stats +
classification + the `ImageFilter` implementation), CLI in
`scripts/filter-blanks.ts`, tests in
`src/lib/pipeline/real/blank-filter.test.ts`.

## Batch camera-trap processing (/batch)

The **/batch** page demonstrates large-scale camera-trap processing with
two modes that reuse the exact single-image pipeline:

- **Demo Dataset (Mode A)** — deterministic simulated run over the Pench
demo dataset (3,842 images · 30 stations · simulated 30-day window).
Identical results every run (fixed seed + fixed dates), logically
consistent totals (3,842 = 2,638 accepted + 1,204 filtered;
412 candidates = 367 verified + 45 ViT-rejected;
367 verified = 327 known + 28 possible + 12 unknown). No files, no
services, no store writes — labeled **SIMULATED DEMONSTRATION**.
- **Upload Images (Mode B)** — your own `.jpg/.jpeg/.png` files run
through the same `analyzeImageBuffer` used by /analyze (quality →
YOLO-World → ViT → crop → DINOv2 → gallery match). Confident matches
assign the tiger; possible/unknown/unavailable detections are stored
`reviewRequired` and appear in the existing /review queue. Observations
and anomaly alerts flow into the existing store (dashboard map + /alerts
update). Identity is a human decision — nothing uncertain is
auto-confirmed.

Batch behavior: images are processed one-by-one with real progress (a
failing image never stops the batch), identical bytes are deduplicated by
content hash ("already processed"), the Python service is pre-flight
checked with a clear **AI DETECTION SERVICE OFFLINE** banner + retry when
down (demo mode stays available), and recent runs appear under *Recent
Batch Runs* (earlier entries are simulated records).

Batch logic lives in `src/lib/batch/` (types, deterministic demo
simulator, content-hash dedup, run history, real-mode outcome mapper) and
is covered by `demo.test.ts`, `dedup.test.ts` and `processor.test.ts`.

## Explainable movement anomalies (/alerts, Module 5)

The anomaly engine is modular — one detector per question — and every
alert explains WHY it was generated:

```
anomalyEngine
 ├── rangeShiftDetector      recent sighting outside the historical activity area
 ├── newStationDetector      first-ever capture at a camera
 ├── villageProximityDetector  capture at a settlement-boundary station
 ├── prolongedAbsenceDetector  no capture within the typical observation interval
 └── unusualMovementDetector   a displacement step far above the tiger's typical step
```

Detectors live in `src/lib/anomaly/detectors/`, each returning
`{ detected, type, baseSeverity, weight, explanation, evidence, payload }`.
The engine (`src/lib/anomaly/engine.ts`) combines findings into an
**anomaly score** (0–100, `src/lib/anomaly/scoring.ts`) and a rule-based
**severity**; three or more signals escalate one step. Thresholds are
configurable prototype values (`src/lib/anomaly/config.ts`, env/instance
overrides) and are **not** claimed to be scientifically validated
tiger-territory or risk thresholds. The score is "anomaly / monitoring
priority", never a probability of harm.

Alert workflow: **NEW → ACKNOWLEDGED → UNDER REVIEW → RESOLVED** (or
DISMISSED), with the full status-history trail preserved on the alert
(`updateStatus` appends to `history`). /alerts now has type/severity/
tiger/station/date filters, priority-then-newest sorting, expandable
"Why was this alert generated?" evidence cards, an **Open map** toggle
that shows the alert's tiger trail on the existing Leaflet map, and an
Analytics section (by type / severity / over time — derived from the
live store, no hardcoded numbers).

### Comparing each run against established history

Every detector compares the **recent window** (default 7 days) against the
individual's **established history**, not against the previous run in
isolation, so a tiger's own baseline — not a single stale snapshot — is
what change is measured against:

- **Range-centroid shift, zone-thresholded** — the recent activity
  centroid is compared to the historical centroid, and the alert fires
  only when the displacement exceeds the zone of the tiger's established
  range (core ≈ 2.5 km — the radius of a typical 15–20 km² core range —
  buffer 5 km, where the sparser camera grid makes centroid noise
  larger). A sighting far outside the historical bounding box fires on
  its own. Prototype thresholds, not validated territory boundaries.
- **New station** — first-ever capture at a camera the individual has
  never used (only within the recent window, so early history doesn't
  flood the feed).
- **Buffer / village movement** — repeated captures at buffer- or
  village-adjacent stations (count thresholds) fire `village_proximity`;
  this is a monitoring signal, never a conflict prediction.
- **Prolonged absence, regularity-gated** — only a *previously regular*
  individual (an established history with a typical interval well inside
  the absence threshold) is flagged; a tiger that was never established
  in the survey, or only ever captured at long irregular intervals, is
  not — its absence is the norm, not a deviation.

**Survey-effort discrimination** — the engine separates behavioral change
from artefacts of where the cameras are. A station is dated by its
first-ever observation across ALL tigers (or the camera log); a tiger
appearing at a camera that was **newly installed within 14 days** of the
capture is survey coverage, not movement. New-station alerts are
suppressed outright for such cameras, and a range-shift whose outside
sightings are *all* at new cameras is not reported as movement — the
explanation says so explicitly. Mixed cases are annotated in the
evidence ("likely survey coverage, not tiger movement").

Every alert states **what changed** (trigger: observed value vs
threshold), **the supporting evidence** (station, zone, previous
stations, capture count), and a **confidence level** — and each can be
corrected by a human in the review workflow.

**Demo scenarios** (`src/lib/anomaly/scenarios.ts`): six deterministic
replays of the seeded Pench dataset through the real engine — normal
movement (0 alerts), range shift (score 90 · high), village proximity
(85 · critical), new camera station (30 · low), prolonged absence
(60 · medium), and the combined T-001 story (100 · critical). The demo
also shows honest co-signals (e.g. range shift + new station firing
together) exactly as the engine computes them, and feeds the full survey
log so station freshness is judged against the whole network.

## Forest Intelligence analytics (/analytics, Module 6)

**/analytics** (nav: *Forest Intelligence*) turns the existing store into an
intelligence dashboard — every number is derived from live state, never
hardcoded:

- **KPIs** — active tigers, camera stations, observations, active alerts,
  review required, AI-processed images (deterministic simulated batch
  total, labeled).
- **Rankings** — Tiger Activity (observations / stations / active alerts,
  links to /tigers/[id]) and Camera Station Activity.
- **Time series** — per-day observation chart and alert chart (7D / 30D /
  90D / all / custom) plus observed camera-trap activity by time of day
  (no biological claims).
- **Map-Based Intelligence** — the existing Leaflet map extended with an
  observed tiger-activity **density layer** (LOW/MEDIUM/HIGH legend,
  explicitly NOT population density), station/trail/alert layers, tiger
  filter and alert-type filter. Same tile provider, no second map library.
- **Alert Intelligence** — by type and severity; **Monitoring Priority**
  board (band + score + reasons — a monitoring priority, never a risk
  probability).
- **Zones** (core/buffer/village-adjacent), **camera network coverage**
  (configurable recent interval), **camera performance** (sortable: most
  active / least / most alerts / recently inactive), **Data Quality** +
  **AI Pipeline Statistics** + **Human vs AI outcomes** (labeled as
  processing outcomes, no accuracy claims — no ground truth).
- **Insight cards** generated from actual aggregates, **Export Report**
  (JSON) + **Tiger CSV** (no export dependency).
- A **global date filter + tiger filter** applies consistently to every
  section; empty states are explicit; the SIMULATED disclosure stays
  visible. The main dashboard shows a compact Forest Intelligence summary
  strip + button, and tiger profiles gained a **Movement Summary**
  (avg/largest/recent observed displacement — an activity estimate, not a
  measured territory).

All selectors live in `src/lib/analytics/aggregate.ts` (pure, memoizable,
fully unit-tested) and the client dashboard in
`src/components/analytics/` (charts are lightweight CSS bars — no chart
library added).

### Tiger-wise area occupancy (regenerated on every run)

For every individual, the system maintains an **occupancy record** — the
set of capture locations, a mapped home-range estimate, the centroid of
activity, and the estimated area occupied — recomputed **purely from the
observation log on every load** (the /analytics page is server-rendered
per request, so there is no stale cached occupancy to invalidate; a
/analyze save or /batch run is reflected in the very next load).

- **Method** (`src/lib/occupancy/occupancy.ts`, pure + unit-tested):
  the home range is the **100% Minimum Convex Polygon** of the
  individual's distinct capture locations (Andrew's monotone chain +
  shoelace area in km² — the standard simple home-range estimator; the
  same geometry now backs `estimateHomeRangeKm2` on tiger pages, with a
  bounding-box fallback for 2-point records). Captures are deduplicated,
  centroid = mean capture position, and the first/last seen window is
  reported.
- **Territorial overlap is visible and explicit** — a management signal
  in its own right. Pairwise range intersections are computed exactly
  (Sutherland–Hodgman clipping; both hulls are convex) and shown as
  hatched polygons on the map and in a **Territorial overlaps** panel
  (shared km² + each tiger's fraction of range overlapped).
- **Visualised on the reserve map** — /analytics renders each tiger's
  MCP home range as a translucent polygon (per-tiger color, popup with
  area/centroid/captures) with overlap polygons layered on top, plus a
  home-range legend entry. A tiger filter scopes the computation.
- **Export for forest staff** — `npm run export:occupancy` recomputes
  from the live store (mock or Supabase) and writes
  `data/occupancy/<timestamp>/` with **GeoJSON** (home ranges + overlap
  polygons + capture points, QGIS-ready), a per-tiger **CSV** summary and
  a pairwise **overlaps CSV**. The same CSV is downloadable from
  /analytics (**Occupancy CSV**).

Honest limits: MCP is sensitive to sample size and outliers — it is a
*prototype* home-range estimate (a KDE-based estimator would be a
finer-grained follow-up), and overlap of estimated ranges is not proof of
actual territorial contact; it flags *candidate* overlaps for field
staff.

## Python YOLO detector (tiger_detector.py) — boxes included

A standalone Python detector that adds the bounding boxes the classifier
can't draw, and handles partially hidden/camouflaged tigers:

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-tiger.txt
.venv/bin/python tiger_detector.py <image> [--conf 0.15] [--no-verify]
```

Two real models, one honest answer:

1. **YOLO-World `yolov8l-worldv2.pt`** (a *large* open-vocabulary YOLO)
   prompted with "tiger" at `conf=0.15` — the low threshold catches
   partially visible / occluded tigers. (Stock `yolov8m.pt`/COCO is
   deliberately not used: COCO has no tiger class, so it can never detect
   one.)
2. **ViT 151-species classifier** (`dima806/animal_151_types_image_detection`)
   verifies each candidate box — YOLO-World is open-vocabulary and also
   fires on leopards (and sometimes deer), so a box only counts as a tiger
   when the ViT agrees on the crop (same rank-based rule as the app).

Verified on real photos: tiger **YES** (0.82, box saved), swimming/occluded
tiger **YES** (0.77, box saved), deer **NO**, leopard **NO**. When YES,
it saves `output/<name>_detected.jpg` with the bounding boxes drawn.
`--no-verify` returns the raw YOLO verdict (more false positives).

## Field-hardware constraints (offline, privacy, audit)

This system is designed for **ordinary field hardware** — a standard
laptop, no GPU, no internet — because processing happens at a forest
rest house or range forest office. Each constraint and how the system
meets it:

**CPU-only, offline models.** Every real model runs locally: the ViT
151-species classifier and DINOv2 embedder via transformers.js/ONNX, and
the YOLO-World + ViT ensemble via the Python sidecar (ONNX/PyTorch CPU).
Weights download once (~350 MB) on first use and live in
`~/.cache/huggingface` — afterwards analysis works with the network
unplugged. The Python sidecar binds loopback only; nothing leaves the
laptop.

**Offline data.** `DATA_STORE=file` persists everything to one JSON file
(see "Data backends") — no cloud, survives restarts. `supabase` mode is
an option for centralized deployments, never a requirement.

**Batch of tens of thousands of images.** The pipeline spends nothing on
obviously blank frames: the cheap stats-based blank filter runs before
any model, quarantines blanks (reversibly, with a report of frames,
bytes and time saved — `npm run filter:blanks`) and keeps the expensive
YOLO→ViT→DINOv2 passes for frames that carry a subject. Content-hash
dedup means re-uploaded bytes are never re-analyzed. The real bottleneck
is honest and visible: per-frame model time is dominated by the ViT +
DINOv2 passes, and the /analyze screen shows which stage is running.

**Camera clock drift, reset timestamps, inconsistent naming, mixed-up
SD cards.** Handled by flagging, never by failing or silently trusting:
`npm run intake:check -- <dir>` screens raw media before analysis and
flags backwards/duplicate/pre-survey timestamps (clock resets), gaps far
beyond the expected cadence (drift), names that don't carry
`<CAMERA>_<ISO-TS>` provenance, and folders mixing several cameras' files
(SD cards dumped together). Files with flags are still processed — their
provenance is just reported as untrusted until an operator verifies it.

**Humans in camera traps are not wildlife data.** The Python sidecar
runs a second open-vocabulary pass prompted with "person" alongside its
tiger pass. A frame containing a person is **quarantined**: no
observation is created, no DINOv2 identification or gallery enrollment
runs, and the UI says why. When the sidecar is down (classifier
fallback), frames are honestly labeled *not privacy-screened* rather
than silently assumed clean.

**Usable by forest staff; every decision auditable and correctable.**
Plain-language UI with no data-science jargon, honest "SIMULATED"
labels wherever data is demo, and expandable "why was this alert
generated?" evidence cards. Every automated decision can be corrected:
low-similarity matches land in the human review queue; an alert's full
status history (NEW → ACKNOWLEDGED → UNDER REVIEW → RESOLVED/DISMISSED)
is preserved; and every review action appends to the audit trail — the
AI's original prediction is never overwritten by the human decision.

## Build plan (incremental)

1. ✅ **Scaffold** — Next.js + TS + Tailwind + Leaflet, data model, repository
   interfaces
2. ✅ **Seed data** — deterministic demo dataset: 30 camera stations across
   core/buffer/village zones, 6 tigers, 178 observations, 9 alerts
3. ✅ **Dashboard UI** — KPI stat cards, interactive Leaflet forest map
   (satellite tiles, tiger trails, station/alert markers, visibility toggles),
   recent-alerts feed, app header + nav (with /tigers & /alerts stubs)
4. ✅ **Tiger detail pages** — /tigers roster with portraits & stats; /tigers/[id]
   with illustration portrait, average visual similarity (DINOv2 prototype
   score), stats, home-range estimate, movement map, and alert history
   (SSG, all 6 tigers prerendered)
5. ✅ **Processing pipeline** — ImageFilter / AnimalDetector / TigerIdentifier
   production contracts, later implemented by real models (DINOv2
   identifier, 151-species classifier, YOLO detector). The simulated
   demo-batch engine was removed; real models run directly.
6. ✅ **Anomaly engine** — pure `detectAnomalies` (statistical/geospatial,
   no LLM): new-station, village-proximity, range-shift, prolonged-absence.
   Idempotent dedup (facts once, persistent conditions while open). Seed
   alerts are now derived from the engine, and `/alerts` is a real
   filterable log with acknowledge/resolve/reopen + "Run detection".
7. ✅ **Human review workflow + demo polish** — /review queue for
   `reviewRequired` observations (confirm / reassign / mark not-a-tiger,
   resolving linked alerts), pending-count badge in the nav, UTC-pinned
   date rendering (no hydration mismatch)
8. ✅ **Supabase store** — Postgres implementation behind the same repository
   interfaces (mappers + `createSupabaseDataStore`), env-based selection
   (`DATA_STORE=mock|supabase`) with `.env.example`, and a migration SQL
   (tables, indexes, RLS). Demo keeps running on the mock store by default.
9. ✅ **Real identifier** — `RealTigerEmbeddingModel` behind the `TigerIdentifier`
   contract: DINOv2 (transformers.js/ONNX) embeds real photos, real cosine
   matching against an enrolled gallery (`npm run seed:gallery` →
   `data/gallery.json`), same match/review/new decision bands, CLI proof
   (`npm run identify:image`). Thresholds need calibration on real data
   (honest limits documented above).
10. ✅ **Real tiger-presence detection** — `/analyze` page + `RealAnimalDetector`
    (ViT fine-tuned on 151 species, tiger = `panthera-tigris`): upload your
    own photo, get a real verdict (tiger / possible / none) with ranked
    species scores. Rank-based rule tuned on real photos; verified live on
    tiger + deer + leopard samples. CLI: `npm run check:tiger -- <photo>`.
11. ✅ **Python YOLO detector** — `tiger_detector.py`: YOLO-World large
    (tiger prompt, conf 0.15) finds candidate boxes (occluded/camouflaged
    tigers included) + ViT 151-species verification rejects leopard/deer
    false positives; prints YES/NO, saves `output/<name>_detected.jpg`
    with boxes. Verified: tiger YES, occluded tiger YES, deer NO, leopard NO.
12. ✅ **Pench Tiger Intelligence UI** — full dark-forest redesign of the
    frontend (no backend changes): forest palette (#0B0F0D / #151D18 /
    #6FAF7B / #D9A441), slim sidebar nav with green active state + review
    badge + system-status/demo footer, compact KPI row, map-dominant
    Forest Activity with layered legend, refined camera-trap analysis
    panel, premium tiger profiles, muted alert log, and new Camera
    Stations + System Status pages. All routes verified live; lint,
    tests, and build pass.
13. ✅ **Explainable movement anomalies (Module 5)** — modular detectors
    (range shift / new station / village proximity / prolonged absence /
    unusual movement), anomaly score 0–100 + combined severity with
    escalation, explanation + evidence on every alert, status-history
    trail (NEW → ACKNOWLEDGED → UNDER REVIEW → RESOLVED / DISMISSED),
    /alerts filters + priority sorting + alert map toggle + analytics,
    tiger-profile Movement Anomalies section, dashboard Review Required
    KPI, and 6 deterministic demo scenarios. Lint, tests, build pass.
14. ✅ **Forest Intelligence analytics (Module 6)** — /analytics with a
    consistent global date + tiger filter: 6 KPIs from live state, tiger &
    station activity rankings, observation + alert time series, time-of-day
    analysis, zone analytics, camera-network coverage, monitoring-priority
    board, camera performance table, data quality + AI pipeline +
    human-vs-AI outcome stats (no accuracy claims), data-driven insight
    cards, density-layer intelligence map, JSON/CSV export, dashboard
    intelligence strip + button, and tiger-profile Movement Summary.
    Pure selectors in src/lib/analytics (25 tests). Lint, tests, build pass.
