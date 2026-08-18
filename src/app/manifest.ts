import type { MetadataRoute } from "next";

/** Web app manifest — installable PWA; icons carry the VANREKHA mark. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Vanrekha — Pench Tiger Intelligence",
    short_name: "Vanrekha",
    description:
      "AI-powered wildlife monitoring & movement intelligence for Pench Tiger Reserve: camera-trap image analysis, individual tiger identification, movement tracking, and anomaly alerts.",
    start_url: "/",
    display: "standalone",
    background_color: "#f7f5ef",
    theme_color: "#f7f5ef",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-192-maskable.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon-512-maskable.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
