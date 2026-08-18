import { describe, expect, it } from "vitest";
import { reserveIdOf } from "./tiger-ids";

describe("reserveIdOf", () => {
  it("maps the catalogue's famous tigers to their official Pench IDs", () => {
    expect(reserveIdOf("T-001")).toBe("T-15"); // Collarwali
    expect(reserveIdOf("T-002")).toBe("T-20"); // Langdi
    expect(reserveIdOf("T-003")).toBe("T-04"); // Patdev
    expect(reserveIdOf("T-005")).toBe("T-74"); // L. Mark
  });

  it("returns undefined for tigers without a documented official id", () => {
    expect(reserveIdOf("T-004")).toBeUndefined(); // Swastik
    expect(reserveIdOf("T-006")).toBeUndefined(); // Bijamatta
    expect(reserveIdOf("T-999")).toBeUndefined();
  });
});
