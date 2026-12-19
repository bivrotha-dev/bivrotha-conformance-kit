import { describe, expect, it } from "vitest";
import {
  checkServerCase,
  checkStepCase,
  envelopeProblems,
  eventsOf,
  provenanceProblems,
  type Recorded,
  type ServerCase,
  type StepCase,
  same,
  sends,
  subset,
} from "../src/compare";

const V7 = "01939c2e-7b1a-7c3e-9f00-1a2b3c4d5e6f";
const rec = (o: Partial<Recorded> & { body?: unknown }): Recorded => ({
  method: "POST",
  path: "/v1/events",
  search: "",
  headers: {},
  body: null,
  status: 202,
  ...o,
});

describe("subset and same", () => {
  it("subset follows toMatchObject", () => {
    expect(subset({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 2 } })).toBe(true);
    expect(subset({ a: [1, 2] }, { a: [1] })).toBe(false);
    expect(subset({ a: [{ x: 1, y: 2 }] }, { a: [{ x: 1 }] })).toBe(true);
    expect(subset(null, { a: 1 })).toBe(false);
    expect(subset({ a: 1 }, { a: undefined })).toBe(false);
  });
  it("same is deep equality", () => {
    expect(same({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(same({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(same([1], [1, 2])).toBe(false);
  });
});

describe("checkServerCase", () => {
  const base: ServerCase = {
    name: "x",
    consent: ["analytics"],
    responses: [200],
    calls: [],
    requests: 1,
    path: "/v1/events",
    uuidv7: true,
    body: { eventName: "purchase", purposes: ["PURPOSE_ANALYTICS"] },
  };
  const good = rec({
    body: { eventId: V7, eventName: "purchase", purposes: ["PURPOSE_ANALYTICS"] },
  });
  it("passes a matching outcome", () => {
    expect(checkServerCase(base, { requests: [good], errors: [] })).toEqual([]);
  });
  it("names each difference and shows the recorded requests", () => {
    const bad = rec({ path: "/v1/other", body: { eventId: "nope", eventName: "x" } });
    const out = checkServerCase(base, { requests: [bad, bad], errors: [] }).join("\n");
    expect(out).toContain("expected 1 request(s) to the edge, saw 2");
    expect(out).toContain("expected the first request to go to /v1/events, it went to /v1/other");
    expect(out).toContain("expected a UUIDv7 eventId");
    expect(out).toContain("expected the first request body to contain");
    expect(out).toContain("requests the edge saw:\n  1. POST /v1/other");
  });
  it("counts only requests that send data", () => {
    const get = rec({ method: "GET", path: "/v1/sdk-config", status: 200 });
    expect(sends([get, good, rec({ method: "OPTIONS" })])).toEqual([good]);
    expect(checkServerCase(base, { requests: [get, good], errors: [] })).toEqual([]);
  });
  it("checks retries, idempotency keys, errors and batches", () => {
    const retry: ServerCase = { ...base, requests: 2, sameIdempotencyKey: true, uuidv7: false };
    const r = (k: string, status: number) =>
      rec({ status, body: {}, headers: { "idempotency-key": k } });
    expect(
      checkServerCase(
        { ...retry, body: {}, path: "/v1/events" },
        { requests: [r("k", 503), r("k", 200)], errors: [] },
      ),
    ).toEqual([]);
    expect(
      checkServerCase(
        { ...retry, body: {} },
        { requests: [r("a", 503), r("b", 200)], errors: [] },
      ).join(),
    ).toMatch(/same Idempotency-Key/);
    const err: ServerCase = {
      name: "e",
      consent: null,
      responses: [400],
      calls: [],
      requests: 1,
      errorStatus: 400,
    };
    expect(
      checkServerCase(err, { requests: [rec({ status: 400 })], errors: [{ status: 400 }] }),
    ).toEqual([]);
    expect(checkServerCase(err, { requests: [rec({ status: 400 })], errors: [] }).join()).toMatch(
      /status 400, got null/,
    );
    const batch: ServerCase = {
      name: "b",
      consent: null,
      responses: [],
      calls: [],
      requests: 1,
      batchEvents: ["a"],
    };
    const b = rec({
      path: "/v1/batch",
      body: { events: [{ eventName: "a" }, { eventName: "b" }] },
    });
    expect(checkServerCase(batch, { requests: [b], errors: [] }).join()).toMatch(
      /expected the batch to hold \["a"\], it held \["a","b"\]/,
    );
  });
});

describe("checkStepCase", () => {
  const batch = (names: string[], status = 202, search = "?k=pk") =>
    rec({
      path: "/v1/batch",
      search,
      status,
      body: { events: names.map((eventName) => ({ eventId: V7, eventName, schemaVersion: 1 })) },
    });
  const c = (expect: StepCase["expect"]): StepCase => ({
    name: "x",
    steps: [{ do: "flush" }],
    expect,
  });
  const inv = { eventId: "^[0-9a-f]{8}-[0-9a-f]{4}-7", schemaVersion: 1 };

  it("compares accepted batches, ignoring rejected ones and $-events", () => {
    const rs = [batch(["a"], 503), batch(["$pageview", "a", "b"]), batch(["$x"])];
    expect(
      checkStepCase(c({ sent: [["a", "b"]], sentCounts: [3, 1] }), { requests: rs }, inv),
    ).toEqual([]);
    expect(checkStepCase(c({ sent: [["a"]] }), { requests: rs }).join()).toMatch(
      /accept \[\["a"\]\], it accepted \[\["a","b"\]\]/,
    );
  });
  it("compares the path, with the query only when the case names one", () => {
    const rs = [batch(["a"])];
    expect(checkStepCase(c({ path: "/v1/batch?k=pk" }), { requests: rs })).toEqual([]);
    expect(checkStepCase(c({ path: "/v1/batch" }), { requests: rs })).toEqual([]);
    expect(checkStepCase(c({ path: "/v1/batch?k=other" }), { requests: rs }).join()).toMatch(
      /\/v1\/batch\?k=other/,
    );
  });
  it("needs the driver to report what the case asks about", () => {
    expect(
      checkStepCase(c({ storageEmpty: true, queueEmpty: true, errors: [] }), {
        requests: [],
        storageEmpty: true,
        queueEmpty: true,
        errors: [],
      }),
    ).toEqual([]);
    const out = checkStepCase(c({ storageEmpty: true }), { requests: [] }).join();
    expect(out).toContain("the driver did not report it");
    expect(checkStepCase(c({ errors: ["send"] }), { requests: [], errors: [] }).join()).toMatch(
      /errors \["send"\], got \[\]/,
    );
  });
  it("checks the invariants of every accepted event", () => {
    const bad = rec({
      path: "/v1/batch",
      body: { events: [{ eventId: "x", eventName: "a", schemaVersion: 2 }] },
    });
    const out = checkStepCase(c({}), { requests: [bad] }, inv).join();
    expect(out).toContain('eventId "x" of "a" is not a UUIDv7');
    expect(out).toContain('schemaVersion of "a" is 2, expected 1');
  });
  it("checks the app id header on every request", () => {
    const h = (v: string | undefined) => rec({ headers: v ? { "x-bivrotha-app": v } : {} });
    expect(checkStepCase(c({ header: "com.x" }), { requests: [h("com.x")] })).toEqual([]);
    expect(checkStepCase(c({ header: null }), { requests: [h("com.x")] }).join()).toMatch(
      /expected X-Bivrotha-App null/,
    );
  });
});

describe("envelope", () => {
  const golden = { eventId: "x", eventName: "y", schemaVersion: 1, subject: {}, purposes: [] };
  it("needs the identity fields and the golden types", () => {
    expect(
      envelopeProblems(
        { eventId: V7, eventName: "a", schemaVersion: 1, subject: { accountId: "u" }, extra: 1 },
        golden,
      ),
    ).toEqual([]);
    expect(envelopeProblems({ eventName: "a", schemaVersion: 1 }, golden)).toEqual([
      "the event has no eventId",
    ]);
    expect(
      envelopeProblems({ eventId: V7, eventName: "a", schemaVersion: 1, purposes: "x" }, golden),
    ).toEqual(["purposes is string, the envelope has array"]);
  });
  it("reads batches and single events", () => {
    expect(eventsOf(rec({ body: { eventName: "a" } }))).toEqual([{ eventName: "a" }]);
    expect(eventsOf(rec({ body: { events: [{ eventName: "a" }, 3] } }))).toEqual([
      { eventName: "a" },
    ]);
    expect(eventsOf(rec({ body: null }))).toEqual([]);
  });
});

describe("provenance", () => {
  const want = { sdk: "^bivrotha-", sdkVersion: "^\\d+\\.\\d+\\.\\d+$" };
  const batch = (...events: Record<string, unknown>[]) =>
    rec({ path: "/v1/batch", body: { events } });
  it("passes events that name an SDK and a semver", () => {
    const r = batch({
      eventName: "a",
      provenance: { sdk: "bivrotha-js", sdkVersion: "0.4.1" },
    });
    expect(provenanceProblems([r], want)).toEqual([]);
  });
  it("names the event and the field that is missing or wrong", () => {
    const r = batch(
      { eventName: "a", provenance: { sdk: "other", sdkVersion: "0.4.1" } },
      { eventName: "b" },
    );
    const p = provenanceProblems([r], want);
    expect(p).toHaveLength(3);
    expect(p[0]).toMatch(/provenance\.sdk of "a" is "other"/);
    expect(p[2]).toMatch(/provenance\.sdkVersion of "b" is null/);
  });
  it("skips the events the SDK builds itself and needs at least one other", () => {
    const r = batch({ eventName: "$session" }, { eventName: "consent.revoke" });
    expect(provenanceProblems([r], want)[0]).toMatch(/saw none/);
  });
  it("is checked by a server case and a step case", () => {
    const body = { eventName: "x", provenance: { sdk: "nope", sdkVersion: "1.0.0" } };
    const c: ServerCase = {
      name: "p",
      consent: ["analytics"],
      responses: [200],
      calls: [{ op: "track", event: "x", props: {}, subject: {}, purpose: "analytics" }],
      requests: 1,
      provenance: want,
    };
    const bad = checkServerCase(c, { requests: [rec({ body })], errors: [] });
    expect(bad.join("\n")).toMatch(/provenance\.sdk of "x"/);
    const step: StepCase = {
      name: "p",
      steps: [{ do: "track", name: "x" }],
      expect: { provenance: want },
    };
    expect(checkStepCase(step, { requests: [batch(body)] }).join("\n")).toMatch(/provenance\.sdk/);
  });
});
