import { describe, expect, it, vi } from "vitest";
import {
  ANALYZE_TIMEOUT_MS,
  checkSidecarHealth,
  DETECT_SERVICE_URL,
  requestAnalyze,
  type SidecarAnalyzeResult,
} from "./sidecar";

type FetchImpl = (input: string, init?: RequestInit) => Promise<Response>;

/** A fetch that resolves to a JSON payload with a given HTTP status. */
function jsonFetch(
  payload: unknown,
  status = 200,
): FetchImpl {
  return async () =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { "Content-Type": "application/json" },
    });
}

/** A fetch that resolves to a non-JSON body (malformed response). */
function textFetch(body: string, status = 200): FetchImpl {
  return async () => new Response(body, { status });
}

const TIGER_OK: SidecarAnalyzeResult = {
  ok: true,
  verdict: "tiger",
  quality: { usable: true, qualityScore: 1, reason: "ok" },
  detections: [
    {
      bbox: { x1: 10, y1: 20, x2: 100, y2: 200 },
      confidence: 0.87,
      verification: { status: "tiger", confidence: 0.94, topLabel: "panthera-tigris", topScore: 0.94 },
      crop: null,
    },
  ],
  count: 1,
  boxes: [{ x1: 10, y1: 20, x2: 100, y2: 200, confidence: 0.87 }],
  model: "yolov8l-worldv2",
};

describe("requestAnalyze — success and legitimate empty results", () => {
  it("returns the payload for a successful tiger detection", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch(TIGER_OK),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.verdict).toBe("tiger");
      expect(res.data.detections?.[0].confidence).toBe(0.87);
    }
  });

  it("treats an EMPTY detection result (no tiger) as a valid response, not an error", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch({
        ok: true,
        verdict: "no_tiger",
        quality: { usable: true, qualityScore: 1, reason: "ok" },
        detections: [],
        count: 0,
        boxes: [],
      }),
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.data.verdict).toBe("no_tiger");
  });

  it("posts raw bytes with a Content-Type header and an abort timeout", async () => {
    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      expect(init?.headers).toEqual({ "Content-Type": "application/octet-stream" });
      expect(init?.body).toBeInstanceOf(Uint8Array);
      expect(init?.signal).toBeDefined();
      return new Response(JSON.stringify(TIGER_OK), { status: 200 });
    });
    const res = await requestAnalyze(Buffer.from("bytes"), { fetchImpl });
    expect(res.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalledWith(
      `${DETECT_SERVICE_URL}/analyze`,
      expect.objectContaining({ signal: expect.anything() }),
    );
  });

  it("uses the generous default analyze timeout", () => {
    // First call loads both models — the timeout must reflect that.
    expect(ANALYZE_TIMEOUT_MS).toBeGreaterThanOrEqual(60_000);
  });
});

describe("requestAnalyze — structured failure modes", () => {
  it("maps a TIMEOUT (AbortError) to a structured timeout error", async () => {
    const fetchImpl = async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    };
    const res = await requestAnalyze(Buffer.from("bytes"), { fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.status).toBe("error");
      expect(res.error.code).toBe("TIMEOUT");
      expect(res.error.stage).toBe("detection");
    }
  });

  it("maps a CONNECTION REFUSED (fetch TypeError) to AI_SERVICE_UNAVAILABLE", async () => {
    const fetchImpl = async () => {
      throw new TypeError("fetch failed");
    };
    const res = await requestAnalyze(Buffer.from("bytes"), { fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("AI_SERVICE_UNAVAILABLE");
      expect(res.error.message).toMatch(/could not be reached/);
    }
  });

  it("maps MALFORMED JSON (non-JSON body) to INVALID_RESPONSE", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: textFetch("<html>gateway error</html>"),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("INVALID_RESPONSE");
      expect(res.error.message).toMatch(/malformed JSON/);
    }
  });

  it("maps an unexpected response shape (missing verdict) to INVALID_RESPONSE", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch({ ok: true }),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("INVALID_RESPONSE");
  });

  it("maps a PYTHON EXCEPTION (sidecar ok:false with code) to a structured error", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch(
        { ok: false, error: "ValueError: invalid tensor", code: "PYTHON_ERROR" },
        500,
      ),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("PYTHON_ERROR");
      expect(res.error.message).toMatch(/invalid tensor/);
    }
  });

  it("maps a MODEL LOAD FAILURE (explicit code) to MODEL_LOAD_FAILED", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch(
        { ok: false, error: "failed to allocate weights", code: "MODEL_LOAD_FAILED" },
        500,
      ),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("MODEL_LOAD_FAILED");
    }
  });

  it("infers MODEL_LOAD_FAILED from a model-ish Python error even without a code", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch(
        { ok: false, error: "RuntimeError: Error(s) in loading state_dict for YOLO model" },
        500,
      ),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("MODEL_LOAD_FAILED");
  });

  it("maps a CORRUPTED IMAGE (sidecar code) to CORRUPTED_IMAGE", async () => {
    const res = await requestAnalyze(Buffer.from("not-an-image"), {
      fetchImpl: jsonFetch(
        { ok: false, error: "cannot identify image file", code: "CORRUPTED_IMAGE" },
        400,
      ),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("CORRUPTED_IMAGE");
  });

  it("maps an HTTP error without a payload to a generic structured error", async () => {
    const res = await requestAnalyze(Buffer.from("bytes"), {
      fetchImpl: jsonFetch({}, 503),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.message).toMatch(/HTTP 503/);
  });
});

describe("checkSidecarHealth", () => {
  it("reports online/ready/model from a healthy payload", async () => {
    const health = await checkSidecarHealth({
      fetchImpl: jsonFetch({ ok: true, ready: true, model: "yolov8l-worldv2" }),
    });
    expect(health.online).toBe(true);
    expect(health.ready).toBe(true);
    expect(health.model).toBe("yolov8l-worldv2");
  });

  it("reports the honest NOT-ready state before the models have loaded", async () => {
    const health = await checkSidecarHealth({
      fetchImpl: jsonFetch({ ok: true, ready: false, model: "yolov8l-worldv2" }),
    });
    expect(health.online).toBe(true);
    expect(health.ready).toBe(false);
  });

  it("never throws on a connection failure", async () => {
    const health = await checkSidecarHealth({
      fetchImpl: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(health.online).toBe(false);
    expect(health.ready).toBe(false);
    expect(health.error?.code).toBe("AI_SERVICE_UNAVAILABLE");
  });

  it("never throws on malformed health JSON", async () => {
    const health = await checkSidecarHealth({ fetchImpl: textFetch("not json") });
    expect(health.online).toBe(false);
    expect(health.error?.code).toBe("INVALID_RESPONSE");
  });

  it("never throws on a non-OK health status", async () => {
    const health = await checkSidecarHealth({ fetchImpl: jsonFetch({}, 500) });
    expect(health.online).toBe(false);
    expect(health.error?.message).toMatch(/HTTP 500/);
  });
});
