import { test } from "node:test";
import assert from "node:assert/strict";
import { actualCost, wouldHavePaid, l1HitSavings, round6 } from "../src/cost.ts";
import { getPricing } from "../src/pricing.ts";

const u = {
  inputTokens: 1000,
  cachedInputTokens: 9000,
  cacheWriteTokens: 0,
  outputTokens: 500,
};

test("anthropic cached reads billed at 10% of input", () => {
  const paid = actualCost("anthropic", "claude-sonnet-4-6", u);
  // 1000/1M*3 + 9000/1M*0.3 + 500/1M*15 = 0.003 + 0.0027 + 0.0075
  assert.equal(round6(paid), 0.0132);
});

test("counterfactual bills all input at full rate", () => {
  const cf = wouldHavePaid("anthropic", "claude-sonnet-4-6", u);
  // 10000/1M*3 + 500/1M*15 = 0.03 + 0.0075
  assert.equal(round6(cf), 0.0375);
});

test("savings are positive when cache hits occur", () => {
  const saved =
    wouldHavePaid("anthropic", "claude-sonnet-4-6", u) -
    actualCost("anthropic", "claude-sonnet-4-6", u);
  assert.ok(saved > 0);
  assert.equal(round6(saved), 0.0243); // 64.8% saved on this request
});

test("openai cached input is 50% of input rate", () => {
  const p = getPricing("openai", "gpt-4.1");
  assert.equal(p.cachedInput, p.input * 0.5);
});

test("L1 hit saves the full counterfactual", () => {
  const s = l1HitSavings("openai", "gpt-4o-mini", u);
  assert.equal(round6(s), round6(wouldHavePaid("openai", "gpt-4o-mini", u)));
});

test("unknown model falls back to provider default, never throws", () => {
  const p = getPricing("openai", "gpt-99-experimental");
  assert.ok(p.input > 0);
});

test("dated model ids prefix-match", () => {
  const exact = getPricing("openai", "gpt-4o");
  const dated = getPricing("openai", "gpt-4o-2024-11-20");
  assert.deepEqual(dated, exact);
});

test("anthropic cache write billed at 1.25x input", () => {
  const p = getPricing("anthropic", "claude-sonnet-4-6");
  assert.equal(p.cacheWrite, p.input * 1.25);
});

test("longest prefix wins for dated model ids", () => {
  assert.deepEqual(getPricing("openai", "gpt-4o-mini-2024-07-18"), getPricing("openai", "gpt-4o-mini"));
  assert.deepEqual(getPricing("openai", "gpt-4.1-mini-2025-04-14"), getPricing("openai", "gpt-4.1-mini"));
});
