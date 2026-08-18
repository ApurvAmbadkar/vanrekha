import type {
  CameraStation,
  Observation,
  Tiger,
} from "@/lib/types";
import { EMBEDDING_DIM } from "@/lib/pipeline/config";
import { hashStringToSeed, randomUnitVector } from "@/lib/pipeline/embedding";
import { mulberry32, type Rng } from "./rng";

/**
 * Demo dataset generator (Part 2).
 *
 * Deterministic (seeded RNG): every build produces the same tigers,
 * stations, observations and alerts. Geography is modelled on Pench
 * Tiger Reserve (Maharashtra sector, Nagpur region) — core zone inside,
 * buffer ring around it, villages to the south-west — so movement
 * trails and alert stories are spatially coherent.
 *
 * SIMULATED DEMO DATA — NOT REAL CAMERA LOCATIONS. The coordinates,
 * station ids, observations and alerts below are fictional placements
 * created for the hackathon demo; they do not represent actual
 * camera-trap sites, field data or wildlife records. The individual
 * names reference Pench's famous tigers (Collarwali, Langdi, Patdev,
 * Swastik, L. Mark, Bijamatta) as recognisable catalogue identities;
 * every capture history, home range and alert attached to them is
 * simulated.
 */

export interface SeedDataset {
  stations: CameraStation[];
  tigers: Tiger[];
  observations: Observation[];
}

/* ------------------------------------------------------------------ */
/* Camera stations                                                    */
/* ------------------------------------------------------------------ */

type StationRow = [
  id: string,
  name: string,
  zone: string,
  latitude: number,
  longitude: number,
  status: CameraStation["status"],
  habitat: string,
  nearVillage: boolean,
];

const STATION_ROWS: StationRow[] = [
  // Core zone — inner reserve (Pench Maharashtra sector)
  ["CAM-01", "Sal Ridge Trail", "Core", 21.712, 79.302, "active", "Teak forest", false],
  ["CAM-02", "River Bend North", "Core", 21.72, 79.295, "active", "Riverine", false],
  ["CAM-03", "Bamboo Thicket", "Core", 21.727, 79.308, "active", "Bamboo", false],
  ["CAM-04", "Teak Meadow", "Core", 21.716, 79.316, "active", "Grassland", false],
  ["CAM-05", "Dense Teak Block", "Core", 21.707, 79.31, "active", "Teak forest", false],
  ["CAM-06", "Waterhole Junction", "Core", 21.722, 79.288, "active", "Mixed", false],
  ["CAM-07", "Central Ridge", "Core", 21.732, 79.3, "active", "Rocky", false],
  ["CAM-08", "Southern Gully", "Core", 21.702, 79.293, "active", "Teak forest", false],
  ["CAM-09", "Grassland Trail", "Core", 21.725, 79.313, "active", "Grassland", false],
  ["CAM-10", "Poolside Clearing", "Core", 21.709, 79.298, "active", "Mixed", false],
  ["CAM-11", "Northern Ridge", "Core", 21.735, 79.29, "active", "Rocky", false],
  ["CAM-12", "Deep Forest Track", "Core", 21.699, 79.308, "active", "Teak forest", false],
  ["CAM-13", "East Core Corridor", "Core", 21.717, 79.318, "active", "Teak forest", false],
  ["CAM-14", "Central Junction", "Core", 21.729, 79.306, "active", "Mixed", false],
  ["CAM-15", "Western Teak Edge", "Core", 21.705, 79.283, "active", "Teak forest", false],
  ["CAM-16", "Hillside Trail", "Core", 21.723, 79.323, "active", "Rocky", false],
  // Buffer zone — ring around the core
  ["CAM-17", "Buffer: North Corridor", "Buffer", 21.757, 79.315, "active", "Teak forest", false],
  ["CAM-18", "Buffer: North Gate", "Buffer", 21.767, 79.295, "active", "Grassland", false],
  ["CAM-19", "Buffer: Pench River", "Buffer", 21.752, 79.268, "active", "Riverine", false],
  ["CAM-20", "Buffer: West Boundary", "Buffer", 21.737, 79.248, "active", "Teak forest", false],
  ["CAM-21", "Buffer: Western Corridor", "Buffer", 21.712, 79.238, "active", "Mixed", false],
  ["CAM-22", "Buffer: Village Fringe SW", "Buffer", 21.682, 79.252, "active", "Teak forest", false],
  ["CAM-23", "Buffer: South Ridge", "Buffer", 21.667, 79.278, "active", "Rocky", false],
  ["CAM-24", "Buffer: South-East Gate", "Buffer", 21.677, 79.318, "active", "Grassland", false],
  ["CAM-25", "Buffer: East Watchtower", "Buffer", 21.707, 79.343, "active", "Teak forest", false],
  // Village-adjacent — south-west fringe near human settlements
  ["CAM-26", "Village Fringe: West Settlement", "Village-adjacent", 21.652, 79.262, "active", "Mixed", true],
  ["CAM-27", "Village Fringe: South Road", "Village-adjacent", 21.645, 79.272, "active", "Teak forest", true],
  ["CAM-28", "Village Fringe: River Hamlet", "Village-adjacent", 21.659, 79.242, "active", "Mixed", true],
  ["CAM-29", "Village Fringe: Hill Hamlet", "Village-adjacent", 21.639, 79.282, "maintenance", "Grassland", true],
  ["CAM-30", "Village Fringe: East Settlement", "Village-adjacent", 21.647, 79.252, "offline", "Mixed", true],
];

const STATIONS: CameraStation[] = STATION_ROWS.map(
  ([id, name, zone, latitude, longitude, status, habitat, nearVillage]) => ({
    id,
    name,
    zone,
    latitude,
    longitude,
    status,
    habitat,
    nearVillage,
  }),
);

/* ------------------------------------------------------------------ */
/* Tiger profiles                                                     */
/* ------------------------------------------------------------------ */

interface TigerProfile {
  id: string;
  name: string;
  sex: "male" | "female";
  status: Tiger["status"];
  firstSeen: string;
  notes?: string;
  /** cameraId -> relative weight of routine sightings in the home range. */
  home: Record<string, number>;
  /** Number of routine observations to generate. */
  count: number;
  /** Day-of-year window (inclusive) for routine observations. */
  window: [number, number];
}

const TIGER_PROFILES: TigerProfile[] = [
  {
    id: "T-001",
    name: "Collarwali",
    sex: "female",
    status: "active",
    firstSeen: "2025-03-14T00:00:00Z",
    notes: "Legendary matriarch of Pench — the reserve's most famous tigress; raised 25+ cubs across eight litters.",
    home: {
      "CAM-01": 3, "CAM-02": 3, "CAM-03": 2, "CAM-04": 3, "CAM-05": 2,
      "CAM-06": 2, "CAM-09": 2, "CAM-13": 3, "CAM-25": 1,
    },
    count: 32,
    window: [166, 218],
  },
  {
    id: "T-002",
    name: "Langdi",
    sex: "female",
    status: "active",
    firstSeen: "2025-06-02T00:00:00Z",
    notes: "Resilient tigress — hunted effectively despite a twisted right-front leg; mother of several of Pench's current tigers.",
    home: {
      "CAM-07": 3, "CAM-08": 3, "CAM-10": 3, "CAM-11": 2, "CAM-12": 2,
      "CAM-14": 3, "CAM-15": 2, "CAM-16": 2, "CAM-19": 1, "CAM-20": 1,
    },
    count: 26,
    window: [166, 224],
  },
  {
    id: "T-003",
    name: "Patdev",
    sex: "male",
    status: "active",
    firstSeen: "2025-09-21T00:00:00Z",
    notes: "Dominant male and son of Collarwali — powerful build, loud roar, frequently seen on safari routes.",
    home: {
      "CAM-01": 1, "CAM-02": 1, "CAM-03": 2, "CAM-04": 1, "CAM-05": 1,
      "CAM-06": 1, "CAM-09": 1, "CAM-10": 1, "CAM-11": 1, "CAM-12": 1,
      "CAM-13": 2, "CAM-14": 1, "CAM-16": 1, "CAM-17": 2, "CAM-18": 2,
      "CAM-19": 2, "CAM-20": 2, "CAM-21": 1, "CAM-22": 1, "CAM-24": 1,
      "CAM-25": 2,
    },
    count: 30,
    window: [166, 224],
  },
  {
    id: "T-004",
    name: "Swastik",
    sex: "male",
    status: "active",
    firstSeen: "2026-01-11T00:00:00Z",
    notes: "Recognisable by the swastik-shaped mark on his right cheek — calm, but fiercely territorial.",
    home: {
      "CAM-05": 3, "CAM-06": 3, "CAM-09": 3, "CAM-10": 3, "CAM-13": 2,
      "CAM-16": 2, "CAM-23": 2, "CAM-24": 2,
    },
    count: 22,
    window: [168, 224],
  },
  {
    id: "T-005",
    name: "L. Mark",
    sex: "male",
    status: "active",
    firstSeen: "2026-02-19T00:00:00Z",
    notes: "Distinctive L-shaped mark on his left cheek — controls the main tourist zones; rival of Swastik.",
    home: {
      "CAM-11": 3, "CAM-12": 3, "CAM-14": 2, "CAM-15": 3, "CAM-16": 3,
      "CAM-24": 2, "CAM-25": 2,
    },
    count: 20,
    window: [170, 224],
  },
  {
    id: "T-006",
    name: "Bijamatta",
    sex: "female",
    status: "inactive",
    firstSeen: "2025-11-08T00:00:00Z",
    notes: "Daughter of Langdi — skilled hunter carrying on her mother's lineage; not detected since 20 Jul 2026 — absence under verification.",
    home: {
      "CAM-03": 3, "CAM-04": 3, "CAM-07": 3, "CAM-08": 3, "CAM-02": 2,
    },
    count: 18,
    window: [166, 199],
  },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Day-of-year (Jan 1 = 1) → 2026 ISO date. */
function dateFromDay(day: number): { month: number; date: number } {
  const d = new Date(Date.UTC(2026, 0, day));
  return { month: d.getUTCMonth() + 1, date: d.getUTCDate() };
}

function iso(day: number, hour: number, minute: number): string {
  const { month, date } = dateFromDay(day);
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  return `2026-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}T${hh}:${mm}:00Z`;
}

function pickStation(weights: Record<string, number>, rng: Rng): string {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, w]) => sum + w, 0);
  let roll = rng() * total;
  for (const [id, w] of entries) {
    roll -= w;
    if (roll <= 0) return id;
  }
  return entries[entries.length - 1][0];
}

interface ObsSpec {
  id?: string;
  tigerId: string | null;
  cameraId: string;
  timestamp: string;
  confidence: number;
  visualSimilarity?: number;
  species: Observation["species"];
  reviewed: boolean;
  reviewRequired: boolean;
}

/* ------------------------------------------------------------------ */
/* Dataset builder                                                    */
/* ------------------------------------------------------------------ */

export function buildDataset(): SeedDataset {
  const rng = mulberry32(20260816);
  const stationById = new Map(STATIONS.map((s) => [s.id, s]));

  const specs: ObsSpec[] = [];

  // 1) Routine observations: each tiger's movement history inside its home range
  for (const profile of TIGER_PROFILES) {
    for (let i = 0; i < profile.count; i++) {
      const cameraId = pickStation(profile.home, rng);
      const day = profile.window[0] + Math.floor(rng() * (profile.window[1] - profile.window[0] + 1));
      const hour = (17 + Math.floor(rng() * 13)) % 24; // camera traps fire mostly at night
      const minute = Math.floor(rng() * 60);
      specs.push({
        tigerId: profile.id,
        cameraId,
        timestamp: iso(day, hour, minute),
        confidence: round2(0.86 + rng() * 0.13),
        visualSimilarity: round2(0.72 + rng() * 0.27),
        species: "tiger",
        reviewed: true,
        reviewRequired: false,
      });
    }
  }

  // 2) Non-tiger animals so the "animals detected" side of the pipeline is visible
  const OTHER_SPECIES: Array<[Observation["species"], number]> = [
    ["deer", 0.72],
    ["leopard", 0.16],
    ["other", 0.12],
  ];
  for (let i = 0; i < 22; i++) {
    const cameraId = STATIONS[Math.floor(rng() * STATIONS.length)].id;
    const day = 166 + Math.floor(rng() * (224 - 166 + 1));
    const hour = (17 + Math.floor(rng() * 13)) % 24;
    const minute = Math.floor(rng() * 60);
    let species: Observation["species"] = "other";
    let acc = 0;
    const roll = rng();
    for (const [sp, w] of OTHER_SPECIES) {
      acc += w;
      if (roll <= acc) {
        species = sp;
        break;
      }
    }
    specs.push({
      tigerId: null,
      cameraId,
      timestamp: iso(day, hour, minute),
      confidence: round2(0.8 + rng() * 0.18),
      species,
      reviewed: true,
      reviewRequired: false,
    });
  }

  // 3) Story observations — pinned events that the alerts reference
  interface StorySpec {
    id: string;
    tigerId: string | null;
    cameraId: string;
    day: number;
    hour: number;
    minute: number;
    confidence: number;
    visualSimilarity?: number;
    species: Observation["species"];
    reviewed: boolean;
    reviewRequired: boolean;
  }

  const STORY: StorySpec[] = [
    // T-001's range shift toward the south-west (Aug 2026)
    { id: "OBS-S01", tigerId: "T-001", cameraId: "CAM-21", day: 222, hour: 3, minute: 12, confidence: 0.97, visualSimilarity: 0.94, species: "tiger", reviewed: true, reviewRequired: false },
    { id: "OBS-S02", tigerId: "T-001", cameraId: "CAM-22", day: 224, hour: 22, minute: 40, confidence: 0.95, visualSimilarity: 0.91, species: "tiger", reviewed: true, reviewRequired: false },
    { id: "OBS-S03", tigerId: "T-001", cameraId: "CAM-22", day: 226, hour: 5, minute: 15, confidence: 0.96, visualSimilarity: 0.93, species: "tiger", reviewed: true, reviewRequired: false },
    // T-001 reaches a village-adjacent station
    { id: "OBS-S04", tigerId: "T-001", cameraId: "CAM-26", day: 227, hour: 1, minute: 58, confidence: 0.94, visualSimilarity: 0.88, species: "tiger", reviewed: true, reviewRequired: false },
    // T-003 first visit to a new station
    { id: "OBS-S05", tigerId: "T-003", cameraId: "CAM-23", day: 214, hour: 2, minute: 20, confidence: 0.93, visualSimilarity: 0.87, species: "tiger", reviewed: true, reviewRequired: false },
    // T-006 at a village-fringe station, then its last known sighting
    { id: "OBS-S06", tigerId: "T-006", cameraId: "CAM-27", day: 195, hour: 23, minute: 5, confidence: 0.9, visualSimilarity: 0.84, species: "tiger", reviewed: true, reviewRequired: false },
    { id: "OBS-S07", tigerId: "T-006", cameraId: "CAM-07", day: 201, hour: 3, minute: 44, confidence: 0.95, visualSimilarity: 0.9, species: "tiger", reviewed: true, reviewRequired: false },
    // Low-similarity match needing human review
    { id: "OBS-S08", tigerId: "T-002", cameraId: "CAM-14", day: 224, hour: 4, minute: 33, confidence: 0.92, visualSimilarity: 0.54, species: "tiger", reviewed: false, reviewRequired: true },
    // Review queue (Aug 2026) — one item per decision band:
    // ambiguous possible-match (0.6–0.8), tentative match below the
    // bands (new individual), and an identification that never produced
    // a similarity (unidentified).
    { id: "OBS-S09", tigerId: "T-004", cameraId: "CAM-12", day: 225, hour: 19, minute: 42, confidence: 0.9, visualSimilarity: 0.71, species: "tiger", reviewed: false, reviewRequired: true },
    { id: "OBS-S10", tigerId: null, cameraId: "CAM-17", day: 225, hour: 11, minute: 8, confidence: 0.88, visualSimilarity: 0.42, species: "tiger", reviewed: false, reviewRequired: true },
    { id: "OBS-S11", tigerId: null, cameraId: "CAM-15", day: 224, hour: 21, minute: 17, confidence: 0.85, species: "tiger", reviewed: false, reviewRequired: true },
  ];
  for (const story of STORY) {
    specs.push({ ...story, timestamp: iso(story.day, story.hour, story.minute) });
  }

  // 4) Sort chronologically and assign stable IDs
  specs.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const observations: Observation[] = specs.map((spec, i) => {
    const station = stationById.get(spec.cameraId)!;
    return {
      id: spec.id ?? `OBS-${String(i + 1).padStart(4, "0")}`,
      tigerId: spec.tigerId,
      cameraId: spec.cameraId,
      timestamp: spec.timestamp,
      latitude: station.latitude,
      longitude: station.longitude,
      confidence: spec.confidence,
      ...(spec.visualSimilarity !== undefined
        ? { visualSimilarity: spec.visualSimilarity }
        : {}),
      ...(spec.tigerId !== null ? { aiBestMatch: spec.tigerId } : {}),
      // Mirror the pipeline's identification status from the similarity so
      // the review audit trail can show what the AI originally concluded.
      ...(spec.visualSimilarity !== undefined
        ? {
            aiStatus:
              spec.visualSimilarity >= 0.8
                ? ("confident" as const)
                : spec.visualSimilarity >= 0.6
                  ? ("possible" as const)
                  : ("unknown" as const),
          }
        : {}),
      species: spec.species,
      reviewed: spec.reviewed,
      reviewRequired: spec.reviewRequired,
    };
  });

  // 5) Tigers: lastSeen + confidence derived from their observations
  const tigers: Tiger[] = TIGER_PROFILES.map((profile) => {
    const mine = observations.filter((o) => o.tigerId === profile.id);
    const confs = mine
      .map((o) => o.visualSimilarity)
      .filter((c): c is number => c !== undefined);
    const confidence =
      confs.length > 0
        ? round2(confs.reduce((a, b) => a + b, 0) / confs.length)
        : 0;
    const lastSeen = mine.reduce(
      (max, o) => (o.timestamp > max ? o.timestamp : max),
      profile.firstSeen,
    );
    return {
      id: profile.id,
      name: profile.name,
      sex: profile.sex,
      status: profile.status,
      firstSeen: profile.firstSeen,
      lastSeen,
      confidence,
      // Deterministic stripe-pattern embedding (simulated) so the
      // identification pipeline can run real similarity matching.
      stripeEmbedding: randomUnitVector(
        mulberry32(hashStringToSeed(profile.id)),
        EMBEDDING_DIM,
      ),
      ...(profile.notes ? { notes: profile.notes } : {}),
    };
  });

  // Alerts are NOT seeded directly — the anomaly engine derives them from
  // the observation history in src/lib/data/mock/seed/index.ts. The story
  // events above (T-001's range shift toward the village, T-006's absence)
  // are what the engine detects.

  return { stations: STATIONS, tigers, observations };
}
