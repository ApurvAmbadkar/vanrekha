// Shared RNG lives in src/lib/utils/rng.ts; re-exported here so existing
// seed imports keep working.
export { mulberry32, type Rng } from "@/lib/utils/rng";
