import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * The real pipeline stages (src/lib/pipeline/real) load DINOv2 and the
   * tiger classifier through transformers.js. Keep those packages as
   * external server modules so Next doesn't try to bundle onnxruntime's
   * native bindings.
   */
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  experimental: {
    serverActions: {
      /** Camera-trap photos are commonly 1–8 MB. */
      bodySizeLimit: "10mb",
    },
  },
};

export default nextConfig;
