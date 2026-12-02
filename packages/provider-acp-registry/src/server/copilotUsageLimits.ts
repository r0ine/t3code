import type { ServerProviderUsageLimits, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  clampPercent,
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";

export const COPILOT_REGISTRY_AGENT_ID = "github-copilot-cli";

const Quota = Schema.Struct({
  has_quota: Schema.optionalKey(Schema.Boolean),
  unlimited: Schema.optionalKey(Schema.Boolean),
  percent_remaining: Schema.Finite,
});

const CopilotUser = Schema.Struct({
  quota_reset_date: Schema.optionalKey(Schema.String),
  quota_snapshots: Schema.Struct({
    premium_interactions: Schema.optionalKey(Quota),
    chat: Schema.optionalKey(Quota),
    completions: Schema.optionalKey(Quota),
  }),
});

const decodeCopilotUser = Schema.decodeUnknownOption(Schema.fromJsonString(CopilotUser));

const WINDOWS = [
  ["premium_interactions", "Premium requests"],
  ["chat", "Chat"],
  ["completions", "Completions"],
] as const;

export function parseCopilotUsageLimits(
  output: string,
  checkedAt: string,
): Option.Option<ServerProviderUsageLimits> {
  return Option.map(decodeCopilotUser(output), (user) => {
    const resetsAt = Option.map(
      Option.flatMap(Option.fromUndefinedOr(user.quota_reset_date), DateTime.make),
      DateTime.formatIso,
    );
    const windows: ServerProviderUsageWindow[] = [];
    for (const [id, label] of WINDOWS) {
      const quota = user.quota_snapshots[id];
      // A quota the plan does not include reports 0% remaining, which would read as spent.
      if (quota === undefined || quota.unlimited === true || quota.has_quota === false) continue;
      windows.push({
        id,
        kind: "monthly",
        label,
        usedPercent: clampPercent(100 - quota.percent_remaining),
        ...(Option.isSome(resetsAt) ? { resetsAt: resetsAt.value } : {}),
      });
    }
    return windows.length === 0
      ? makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" })
      : makeUsageLimits({ checkedAt, windows });
  });
}

/** Asks the GitHub CLI, so T3 Code never handles the token. */
export const readCopilotUsageLimits = Effect.fn("AcpRegistry.readCopilotUsageLimits")(function* (
  environment: NodeJS.ProcessEnv,
) {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  const ghOutput = yield* spawnAndCollect(
    "gh",
    ChildProcess.make("gh", ["api", "copilot_internal/user"], { env: environment }),
  ).pipe(Effect.timeout("10 seconds"), Effect.option);
  const limits = Option.flatMap(ghOutput, ({ code, stdout }) =>
    code === 0 ? parseCopilotUsageLimits(stdout, checkedAt) : Option.none(),
  );
  return Option.getOrElse(limits, () =>
    makeUnavailableUsageLimits({
      checkedAt,
      reason: "probeFailed",
      message: "Could not read Copilot quota. Sign in with `gh auth login`.",
    }),
  );
});
