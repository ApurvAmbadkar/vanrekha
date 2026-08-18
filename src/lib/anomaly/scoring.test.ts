import { describe, expect, it } from "vitest";
import type { DetectorFinding } from "./detectors";
import {
  combinedSeverity,
  hasMultipleSignals,
  scoreFor,
  severityBand,
} from "./scoring";

function finding(
  type: DetectorFinding["type"],
  weight: number,
  baseSeverity: DetectorFinding["baseSeverity"],
  detected = true,
): DetectorFinding {
  return {
    detected,
    type,
    baseSeverity,
    weight,
    explanation: "",
    evidence: [],
    payload: detected
      ? {
          tigerId: "T-001",
          type,
          description: "",
          timestamp: "2026-08-15T00:00:00Z",
          confidence: 0.9,
        }
      : null,
  };
}

describe("scoreFor", () => {
  it("sums the weights of fired detectors", () => {
    const findings = [
      finding("new_station", 30, "low"),
      finding("unusual_movement", 40, "low"),
    ];
    expect(scoreFor(findings)).toBe(70);
  });

  it("caps the combined score at 100", () => {
    const findings = [
      finding("range_shift", 60, "medium"),
      finding("village_proximity", 85, "critical"),
      finding("new_station", 30, "low"),
    ];
    expect(scoreFor(findings)).toBe(100);
  });

  it("ignores detectors that did not fire", () => {
    const findings = [
      finding("range_shift", 60, "medium", false),
      finding("new_station", 30, "low"),
    ];
    expect(scoreFor(findings)).toBe(30);
  });
});

describe("severityBand", () => {
  it("maps scores to the documented bands", () => {
    expect(severityBand(0)).toBe("normal");
    expect(severityBand(29)).toBe("normal");
    expect(severityBand(30)).toBe("low");
    expect(severityBand(49)).toBe("low");
    expect(severityBand(50)).toBe("medium");
    expect(severityBand(69)).toBe("medium");
    expect(severityBand(70)).toBe("high");
    expect(severityBand(84)).toBe("high");
    expect(severityBand(85)).toBe("critical");
    expect(severityBand(100)).toBe("critical");
  });
});

describe("combinedSeverity", () => {
  it("uses the strongest fired signal", () => {
    expect(combinedSeverity([finding("new_station", 30, "low")])).toBe("low");
    expect(
      combinedSeverity([finding("village_proximity", 85, "critical")]),
    ).toBe("critical");
    expect(
      combinedSeverity([
        finding("new_station", 30, "low"),
        finding("village_proximity", 85, "critical"),
      ]),
    ).toBe("critical");
  });

  it("escalates one step when three or more signals fire", () => {
    const threeLow = [
      finding("new_station", 30, "low"),
      finding("unusual_movement", 40, "low"),
      finding("range_shift", 60, "medium"),
    ];
    // strongest = medium, 3 signals → escalate → high
    expect(combinedSeverity(threeLow)).toBe("high");
  });

  it("does not escalate for a single signal", () => {
    expect(combinedSeverity([finding("range_shift", 60, "medium")])).toBe(
      "medium",
    );
  });
});

describe("hasMultipleSignals", () => {
  it("is true when two or more detectors fire", () => {
    expect(
      hasMultipleSignals([
        finding("new_station", 30, "low"),
        finding("range_shift", 60, "medium"),
      ]),
    ).toBe(true);
  });

  it("is false for a single signal", () => {
    expect(hasMultipleSignals([finding("new_station", 30, "low")])).toBe(false);
  });

  it("is false when nothing fires", () => {
    expect(
      hasMultipleSignals([
        finding("new_station", 30, "low", false),
        finding("range_shift", 60, "medium", false),
      ]),
    ).toBe(false);
  });
});
