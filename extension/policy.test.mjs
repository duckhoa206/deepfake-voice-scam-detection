import assert from "node:assert/strict";
import test from "node:test";
import { dashboardOrigin, evaluate, local, production } from "./policy.mjs";

const analyzedAudio = {
  status: "analyzed",
  voice_fake_score: 0.2,
  scam_intent_score: 0.85,
  branches: { voice: "ok", context: "ok" },
  reason_codes: ["request_transfer"],
  evidence: [{ rule: "request_transfer", start_s: 0, end_s: 3 }],
};

function evaluateAudio(overrides = {}) {
  return evaluate("audio", { ...analyzedAudio, ...overrides }, 1000, {});
}

test("credible transfer pressure produces a warning without camera input", () => {
  assert.deepEqual(evaluateAudio(), ["scam_intent"]);
});

test("ordinary transfers and context scores without evidence stay quiet", () => {
  assert.deepEqual(evaluateAudio({ scam_intent_score: 0.55 }), []);
  assert.deepEqual(evaluateAudio({ evidence: [{ rule: "request_otp" }] }), []);
});

test("acoustic evidence works when the context model is unavailable", () => {
  assert.deepEqual(evaluateAudio({
    branches: { voice: "ok", context: "model_unavailable" },
    voice_fake_score: 0.72,
  }), ["synthetic_voice"]);
});

test("a sample can produce both warnings", () => {
  assert.deepEqual(evaluateAudio({ voice_fake_score: 0.72 }), ["scam_intent", "synthetic_voice"]);
});

test("incomplete or failed audio analysis does not produce an acoustic warning", () => {
  assert.deepEqual(evaluateAudio({ voice_fake_score: 0.99, status: "insufficient_quality" }), []);
  assert.deepEqual(evaluateAudio({
    voice_fake_score: 0.99,
    branches: { voice: "model_unavailable", context: "ok" },
  }), ["scam_intent"]);
});

test("Meet can warn on the voice signal when benign context caps overall risk", () => {
  assert.deepEqual(evaluateAudio({
    scam_intent_score: 0, voice_fake_score: 0.69, voice_signal_score: 0.85,
  }), ["synthetic_voice"]);
});


test("dashboard link follows the active web origin or the selected Meet server", () => {
  const room = "https://meet.google.com/abc-defg-hij";
  assert.equal(dashboardOrigin(`${local}/#quan-ly`, false), local);
  assert.equal(dashboardOrigin(`${production}/#quan-ly`, true), production);
  assert.equal(dashboardOrigin(room, true), local);
  assert.equal(dashboardOrigin(room, false), production);
  assert.equal(dashboardOrigin(room), local);
  assert.equal(dashboardOrigin("https://example.com/", true), production);
  assert.equal(dashboardOrigin(`${local}0/#quan-ly`, true), production);
  assert.equal(dashboardOrigin(undefined), production);
});
