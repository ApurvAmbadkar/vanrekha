import { describe, expect, it } from "vitest";
import {
  discoverIntake,
  parentDir,
  stationIdForFile,
  type IntakeSourceFile,
} from "./intake";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);

const STATIONS = [
  { id: "CAM-01", name: "Sal Ridge Trail" },
  { id: "CAM-02", name: "River Bend North" },
];

function file(partial: Partial<IntakeSourceFile> & Pick<IntakeSourceFile, "path" | "name">): IntakeSourceFile {
  return {
    size: 1024,
    type: "image/jpeg",
    head: JPEG,
    hash: null,
    ...partial,
  };
}

describe("discoverIntake", () => {
  it("counts images and sizes, resolving stations from capture names", () => {
    const d = discoverIntake(
      [
        file({ path: "SD-1/CAM-01_2026-08-10T06-00-00_01.jpg", name: "CAM-01_2026-08-10T06-00-00_01.jpg", size: 2000 }),
        file({ path: "SD-1/CAM-02_2026-08-10T06-05-00_01.jpg", name: "CAM-02_2026-08-10T06-05-00_01.jpg", size: 3000 }),
        file({ path: "SD-2/CAM-99_2026-08-10T06-10-00_01.jpg", name: "CAM-99_2026-08-10T06-10-00_01.jpg", size: 4000 }),
      ],
      STATIONS,
    );
    expect(d.images).toBe(3);
    expect(d.totalBytes).toBe(9000);
    expect(d.stationsFound).toEqual(["CAM-01", "CAM-02"]);
    expect(d.unknownCameras).toEqual(["CAM-99"]);
    expect(d.malformed).toHaveLength(0);
    expect(d.missingMetadata).toHaveLength(0);
    expect(d.files[0].stationId).toBe("CAM-01");
    expect(d.files[0].timestamp).toBe("2026-08-10T06:00:00");
    expect(d.files[2].stationId).toBeNull(); // unknown camera → fallback decides
  });

  it("flags malformed files by extension and by magic bytes", () => {
    const d = discoverIntake(
      [
        file({ path: "SD-1/notes.txt", name: "notes.txt", type: "text/plain" }),
        file({ path: "SD-1/CAM-01_2026-08-10T06-00-00_01.jpg", name: "CAM-01_2026-08-10T06-00-00_01.jpg", head: new Uint8Array([0x00, 0x01, 0x02, 0x03]) }),
        file({ path: "SD-1/CAM-01_2026-08-10T06-01-00_01.png", name: "CAM-01_2026-08-10T06-01-00_01.png", head: PNG, type: "image/png" }),
      ],
      STATIONS,
    );
    expect(d.images).toBe(1); // only the PNG is runnable
    expect(d.malformed.map((m) => m.path)).toEqual([
      "SD-1/notes.txt",
      "SD-1/CAM-01_2026-08-10T06-00-00_01.jpg",
    ]);
    expect(d.malformed[0].malformed).toMatch(/Unsupported file type/);
    expect(d.malformed[1].malformed).toMatch(/Corrupted or unsupported/);
  });

  it("flags files with no capture-name metadata", () => {
    const d = discoverIntake(
      [file({ path: "SD-1/DSC_001.jpg", name: "DSC_001.jpg" })],
      STATIONS,
    );
    expect(d.missingMetadata.map((m) => m.path)).toEqual(["SD-1/DSC_001.jpg"]);
    expect(d.files[0].cameraId).toBeNull();
  });

  it("groups identical bytes as duplicates", () => {
    const d = discoverIntake(
      [
        file({ path: "SD-1/CAM-01_2026-08-10T06-00-00_01.jpg", name: "CAM-01_2026-08-10T06-00-00_01.jpg", hash: "aa" }),
        file({ path: "SD-1/CAM-01_2026-08-10T06-00-00_01-copy.jpg", name: "CAM-01_2026-08-10T06-00-00_01-copy.jpg", hash: "aa" }),
        file({ path: "SD-2/CAM-02_2026-08-10T06-00-00_01.jpg", name: "CAM-02_2026-08-10T06-00-00_01.jpg", hash: "bb" }),
      ],
      STATIONS,
    );
    expect(d.duplicates).toHaveLength(1);
    expect(d.duplicates[0].paths).toHaveLength(2);
  });

  it("flags SD-card mixups when one folder holds several cameras", () => {
    const d = discoverIntake(
      [
        file({ path: "MIXED/CAM-01_2026-08-10T06-00-00_01.jpg", name: "CAM-01_2026-08-10T06-00-00_01.jpg" }),
        file({ path: "MIXED/CAM-02_2026-08-10T06-00-00_01.jpg", name: "CAM-02_2026-08-10T06-00-00_01.jpg" }),
        file({ path: "CLEAN/CAM-01_2026-08-10T06-00-00_02.jpg", name: "CAM-01_2026-08-10T06-00-00_02.jpg" }),
      ],
      STATIONS,
    );
    expect(d.sdMixups).toHaveLength(1);
    expect(d.sdMixups[0].dir).toBe("MIXED");
    expect(d.sdMixups[0].cameras).toEqual(["CAM-01", "CAM-02"]);
  });
});

describe("stationIdForFile", () => {
  it("uses the parsed camera station when known, else the card fallback", () => {
    expect(stationIdForFile({ cameraId: "CAM-01", stationId: "CAM-01" }, "CAM-05")).toBe("CAM-01");
    expect(stationIdForFile({ cameraId: "CAM-99", stationId: null }, "CAM-05")).toBe("CAM-05");
    expect(stationIdForFile({ cameraId: null, stationId: null }, null)).toBeNull();
  });
});

describe("parentDir", () => {
  it("handles posix and windows separators", () => {
    expect(parentDir("SD-1/CAM-01_2026-08-10T06-00-00_01.jpg")).toBe("SD-1");
    expect(parentDir("SD-1\\CAM-01_2026-08-10T06-00-00_01.jpg")).toBe("SD-1");
    expect(parentDir("IMG.jpg")).toBe("(root)");
  });
});
