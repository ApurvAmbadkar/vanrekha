import { describe, expect, it } from "vitest";
import {
  formatDuration,
  formatIntakeReport,
  parseCaptureName,
  scanIntake,
  type IntakeFile,
} from "./intake-hygiene";

const f = (name: string, dir = "/sd/card1"): IntakeFile => ({
  path: `${dir}/${name}`,
  dir,
  name,
});

const ts = (iso: string): number => new Date(iso).getTime();

describe("parseCaptureName", () => {
  it("parses the pipeline's capture convention (file-safe dash timestamps)", () => {
    expect(parseCaptureName("CAM-03_2026-08-16T10-30-00Z_raj-flank.jpg")).toEqual({
      cameraId: "CAM-03",
      timestamp: "2026-08-16T10:30:00Z",
    });
  });

  it("accepts colon timestamps and timezone suffixes", () => {
    expect(parseCaptureName("CAM-12_2026-08-16T10:30:00+05:30.jpg")?.cameraId).toBe("CAM-12");
    expect(parseCaptureName("CAM-12_2026-08-16T10:30:00+05:30.jpg")?.timestamp).toBe(
      "2026-08-16T10:30:00+05:30",
    );
    // Minutes-only form (no seconds/zone) still parses, dash normalized.
    expect(parseCaptureName("CAM-01_2026-08-16T10-30.jpg")?.timestamp).toBe(
      "2026-08-16T10:30",
    );
  });

  it("returns null for names outside the convention (inconsistent naming)", () => {
    expect(parseCaptureName("IMG_20260816_103000.jpg")).toBeNull();
    expect(parseCaptureName("photo(1).jpeg")).toBeNull();
    expect(parseCaptureName("raj-flank-crop.jpg")).toBeNull();
  });

  it("rejects an impossible date instead of emitting garbage provenance", () => {
    expect(parseCaptureName("CAM-01_2026-13-40T99-99-99Z.jpg")).toBeNull();
  });
});

describe("scanIntake", () => {
  it("reports a clean directory with no flags", () => {
    const report = scanIntake([
      f("CAM-01_2026-08-10T03-00-00Z.jpg"),
      f("CAM-01_2026-08-11T03-00-00Z.jpg"),
      f("CAM-02_2026-08-10T03-00-00Z.jpg", "/sd/card2"),
    ]);
    expect(report.flags).toHaveLength(0);
    expect(report.parsed).toBe(3);
    expect(report.unparsed).toBe(0);
    expect(formatIntakeReport(report)).toMatch(/Clean — no intake flags/);
  });

  it("flags inconsistent file naming without dropping the file", () => {
    const report = scanIntake([
      f("CAM-01_2026-08-10T03-00-00Z.jpg"),
      f("IMG_1234.jpg"),
      f("untitled.png"),
    ]);
    const naming = report.flags.filter((x) => x.category === "naming");
    expect(naming).toHaveLength(2);
    expect(report.counts.naming).toBe(2);
    expect(report.unparsed).toBe(2);
    expect(naming[0].files[0]).toMatch(/IMG_1234\.jpg$/);
  });

  it("flags a camera clock that goes backwards (reset to an earlier time)", () => {
    const report = scanIntake([
      f("CAM-07_2026-08-10T03-00-00Z.jpg"),
      f("CAM-07_2026-08-11T03-00-00Z.jpg"),
      f("CAM-07_2026-08-09T22-00-00Z.jpg"), // backwards — clock reset
    ]);
    const reset = report.flags.filter((x) => x.category === "clock_reset");
    expect(reset).toHaveLength(1);
    expect(reset[0].subject).toMatch(/2026-08-09T22-00-00Z\.jpg$/);
    expect(reset[0].message).toMatch(/BACKWARDS/i);
    expect(reset[0].files).toHaveLength(2);
  });

  it("flags timestamps predating the survey window as an epoch clock reset", () => {
    const report = scanIntake(
      [
        f("CAM-07_2000-01-01T00-00-00Z.jpg"), // clock died → reset to 2000
        f("CAM-07_2026-08-10T03-00-00Z.jpg"),
      ],
      { minTimestampMs: ts("2026-01-01T00:00:00Z") },
    );
    const reset = report.flags.filter((x) => x.category === "clock_reset");
    expect(reset).toHaveLength(1);
    expect(reset[0].message).toMatch(/predates the survey window/i);
    expect(reset[0].message).toMatch(/epoch/i);
  });

  it("flags duplicate identical timestamps from the same camera (stopped clock)", () => {
    const report = scanIntake([
      f("CAM-07_2026-08-10T03-00-00Z.jpg"),
      f("CAM-07_2026-08-10T03-00-00Z_burst2.jpg"),
    ]);
    const reset = report.flags.filter((x) => x.category === "clock_reset");
    expect(reset).toHaveLength(1);
    expect(reset[0].message).toMatch(/IDENTICAL/i);
  });

  it("flags gaps far beyond the expected cadence as possible drift", () => {
    const report = scanIntake([
      f("CAM-09_2026-08-01T03-00-00Z.jpg"),
      f("CAM-09_2026-08-11T03-00-00Z.jpg"), // 10-day gap > 7-day default
    ]);
    const drift = report.flags.filter((x) => x.category === "clock_drift");
    expect(drift).toHaveLength(1);
    expect(drift[0].message).toMatch(/10d/);
  });

  it("respects a custom gap threshold", () => {
    const files = [
      f("CAM-09_2026-08-01T03-00-00Z.jpg"),
      f("CAM-09_2026-08-03T03-00-00Z.jpg"),
    ];
    expect(
      scanIntake(files, { maxGapMs: ts("2026-08-03T03:00:00Z") - ts("2026-08-01T03:00:00Z") + 1 })
        .counts.clock_drift,
    ).toBe(0);
    expect(scanIntake(files).counts.clock_drift).toBe(0); // 2 days < 7-day default
  });

  it("flags a directory mixing cards from several cameras (SD mixup)", () => {
    const report = scanIntake([
      f("CAM-01_2026-08-10T03-00-00Z.jpg", "/sd/card1"),
      f("CAM-02_2026-08-10T03-00-00Z.jpg", "/sd/card1"),
      f("CAM-03_2026-08-10T03-00-00Z.jpg", "/sd/card1"),
      f("CAM-04_2026-08-10T03-00-00Z.jpg", "/sd/card2"),
    ]);
    const mixups = report.flags.filter((x) => x.category === "sd_mixup");
    expect(mixups).toHaveLength(1);
    expect(mixups[0].subject).toBe("/sd/card1");
    expect(mixups[0].message).toMatch(/CAM-01, CAM-02, CAM-03/);
  });

  it("does not flag a directory with a single camera (rotated cards)", () => {
    const report = scanIntake([
      f("CAM-01_2026-08-10T03-00-00Z.jpg", "/sd/card1"),
      f("CAM-01_2026-08-11T03-00-00Z.jpg", "/sd/card2"),
    ]);
    expect(report.counts.sd_mixup).toBe(0);
  });

  it("is deterministic: the same card order produces the same report", () => {
    const files = [
      f("CAM-05_2026-08-09T03-00-00Z.jpg"),
      f("IMG_1234.jpg"),
      f("CAM-05_2026-08-08T03-00-00Z.jpg"), // backwards
      f("CAM-02_2026-08-09T03-00-00Z.jpg", "/sd/card1"), // mixup with CAM-05's dir
    ];
    const a = scanIntake(files);
    const b = scanIntake([...files]);
    expect(a.flags).toEqual(b.flags);
    expect(a.counts).toEqual(b.counts);
  });

  it("keeps order-independent flags stable when the listing order changes", () => {
    const files = [
      f("CAM-05_2026-08-09T03-00-00Z.jpg"),
      f("IMG_1234.jpg"),
      f("CAM-05_2026-08-08T03-00-00Z.jpg"),
      f("CAM-02_2026-08-09T03-00-00Z.jpg", "/sd/card1"),
    ];
    // Naming + SD-mixup flags hold under any order (only the backward
    // clock signal is card-sequence-sensitive, by design).
    const a = scanIntake(files);
    const b = scanIntake([...files].reverse());
    const stable = (r: typeof a) =>
      r.flags.filter((x) => x.category !== "clock_reset").map((x) => x.subject);
    expect(stable(a)).toEqual(stable(b));
  });

  it("reports the summary counts accurately", () => {
    const report = scanIntake([
      f("CAM-01_2026-08-10T03-00-00Z.jpg"),
      f("IMG_x.jpg"),
    ]);
    expect(report.filesScanned).toBe(2);
    expect(report.parsed).toBe(1);
    expect(report.unparsed).toBe(1);
  });
});

describe("formatDuration", () => {
  it("formats compound durations", () => {
    expect(formatDuration(10 * 24 * 3600 * 1000 + 4 * 3600 * 1000 + 12 * 60 * 1000)).toBe("10d 4h 12m");
    expect(formatDuration(30 * 60 * 1000)).toBe("30m");
  });
});
