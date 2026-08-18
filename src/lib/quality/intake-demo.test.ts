import { describe, expect, it } from "vitest";
import { scanIntake } from "@/lib/pipeline/real/intake-hygiene";
import {
  buildDemoIntakeFiles,
  DEMO_INTAKE_EXPECTED,
  SURVEY_START_MS,
} from "./intake-demo";

describe("demo intake fixture — real scanIntake catches every category", () => {
  const files = buildDemoIntakeFiles();
  const report = scanIntake(files, { minTimestampMs: SURVEY_START_MS });

  it("scans the expected number of files", () => {
    expect(report.filesScanned).toBe(DEMO_INTAKE_EXPECTED.filesScanned);
  });

  it("flags exactly the expected per-category counts", () => {
    expect(report.counts.naming).toBe(DEMO_INTAKE_EXPECTED.naming);
    expect(report.counts.clock_reset).toBe(DEMO_INTAKE_EXPECTED.clockReset);
    expect(report.counts.clock_drift).toBe(DEMO_INTAKE_EXPECTED.clockDrift);
    expect(report.counts.sd_mixup).toBe(DEMO_INTAKE_EXPECTED.sdMixup);
    expect(report.flags.length).toBe(
      DEMO_INTAKE_EXPECTED.naming +
        DEMO_INTAKE_EXPECTED.clockReset +
        DEMO_INTAKE_EXPECTED.clockDrift +
        DEMO_INTAKE_EXPECTED.sdMixup,
    );
  });

  it("naming flags point at the convention-breaking files", () => {
    const naming = report.flags.filter((f) => f.category === "naming");
    expect(naming.map((f) => f.subject)).toContain("SD-CARD-01/IMG_1234.JPG");
    expect(naming.map((f) => f.subject)).toContain("SD-CARD-01/DSC_0241.JPG");
  });

  it("clock-reset flags cover epoch resets, backwards and duplicate timestamps", () => {
    const resets = report.flags.filter((f) => f.category === "clock_reset");
    const messages = resets.map((f) => f.message).join(" ");
    expect(messages).toMatch(/predates the survey window/); // epoch
    expect(messages).toMatch(/goes BACKWARDS/); // sequence reversal
    expect(messages).toMatch(/IDENTICAL/); // duplicate pair
  });

  it("clock-drift flags cover the 9-day gap and the epoch jump", () => {
    const drift = report.flags.filter((f) => f.category === "clock_drift");
    expect(drift).toHaveLength(DEMO_INTAKE_EXPECTED.clockDrift);
    const pch004 = drift.find((f) => f.subject.endsWith(".JPG") && f.files.join(" ").includes("PCH-004"));
    expect(pch004?.message).toMatch(/Gap of 8d 18h/);
    // The epoch reset also surfaces as a drift signal — the 56-year jump.
    const epochJump = drift.find((f) => f.files.join(" ").includes("1970"));
    expect(epochJump?.message).toMatch(/Gap of \d+d/);
  });

  it("sd-mixup flag names both cameras in the mixed card", () => {
    const mixup = report.flags.filter((f) => f.category === "sd_mixup");
    expect(mixup).toHaveLength(1);
    expect(mixup[0].subject).toBe("MIXED-CARD-04");
    expect(mixup[0].message).toMatch(/PCH-003, PCH-005/);
  });

  it("parsed/unparsed reconcile with the file count", () => {
    expect(report.unparsed).toBe(2);
    expect(report.parsed + report.unparsed).toBe(report.filesScanned);
  });
});
