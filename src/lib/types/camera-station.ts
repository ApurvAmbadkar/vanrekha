/**
 * A fixed camera-trap station with known GPS coordinates.
 * Observations inherit their location from the station.
 */
export interface CameraStation {
  /** Human-readable ID, e.g. "CAM-01". */
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  /** Forest management zone, e.g. "Core", "Buffer", "Village-adjacent". */
  zone: string;
  status: "active" | "maintenance" | "offline";
  /** Habitat descriptor, e.g. "Sal forest", "Riverine". */
  habitat?: string;
  /** Whether the station is near human settlements (used by alert rules). */
  nearVillage?: boolean;
}

export type CameraStationStatus = CameraStation["status"];
