import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { parseCopilotUsageLimits } from "./copilotUsageLimits.ts";

const CHECKED_AT = "2026-12-02T12:00:00.000Z";

describe("parseCopilotUsageLimits", () => {
  it("skips quotas the plan does not include", () => {
    const limits = Option.getOrThrow(
      parseCopilotUsageLimits(
        JSON.stringify({
          quota_reset_date: "2027-01-01",
          quota_snapshots: {
            chat: { has_quota: true, percent_remaining: 75 },
            completions: { has_quota: true, percent_remaining: 100 },
            premium_interactions: { has_quota: false, percent_remaining: 0 },
          },
        }),
        CHECKED_AT,
      ),
    );

    assert.deepStrictEqual(
      limits.windows.map((window) => [window.id, window.usedPercent, window.resetsAt]),
      [
        ["chat", 25, "2027-01-01T00:00:00.000Z"],
        ["completions", 0, "2027-01-01T00:00:00.000Z"],
      ],
    );
  });

  it("reports an unmetered plan as having no limits to show", () => {
    const limits = Option.getOrThrow(
      parseCopilotUsageLimits(
        JSON.stringify({ quota_snapshots: { chat: { unlimited: true, percent_remaining: 100 } } }),
        CHECKED_AT,
      ),
    );

    assert.strictEqual(limits.unavailable?.reason, "unsupported");
  });

  it("rejects an error body", () => {
    assert.isTrue(Option.isNone(parseCopilotUsageLimits('{"message":"Not Found"}', CHECKED_AT)));
  });
});
