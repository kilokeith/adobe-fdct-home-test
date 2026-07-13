/**
 * Cognito user-pool probe.
 *
 * Describes the configured user pool and its app client, printing the fields
 * the Phase 4 Amplify Authenticator cares about:
 *   - pool region + ID exist and are reachable with these creds
 *   - the client ID belongs to that pool
 *   - client is configured for the SRP flow the Authenticator uses
 *
 * NOT a sign-in test — that requires user credentials and OTP flows that a
 * one-shot probe can't drive. This is "is my config internally consistent",
 * not "can a user actually log in".
 *
 * Run:  pnpm probe:cognito
 * Env:  COGNITO_REGION + COGNITO_USER_POOL_ID + COGNITO_USER_POOL_CLIENT_ID
 */
import {
  CognitoIdentityProviderClient,
  DescribeUserPoolCommand,
  DescribeUserPoolClientCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { loadProbeEnv, envRequire, timed, section, pass, fail, ms } from "./_probe-utils";

async function main() {
  const env = loadProbeEnv();
  const region = envRequire(env, "COGNITO_REGION");
  const poolId = envRequire(env, "COGNITO_USER_POOL_ID");
  const clientId = envRequire(env, "COGNITO_USER_POOL_CLIENT_ID");

  section(`Cognito describe  (region: ${region})`);
  const client = new CognitoIdentityProviderClient({ region });

  // Pool describe: proves creds + region + pool ID.
  try {
    const { result, ms: elapsed } = await timed(() =>
      client.send(new DescribeUserPoolCommand({ UserPoolId: poolId })),
    );
    const pool = result.UserPool;
    pass(`DescribeUserPool ${poolId}`, ms(elapsed));
    console.log(
      `    name: ${pool?.Name ?? "?"}  status: ${pool?.Status ?? "?"}  mfa: ${pool?.MfaConfiguration ?? "?"}`,
    );
    console.log(
      `    username attrs: ${(pool?.UsernameAttributes ?? []).join(",") || "(none)"}  ` +
        `auto-verified: ${(pool?.AutoVerifiedAttributes ?? []).join(",") || "(none)"}`,
    );
  } catch (err) {
    fail("DescribeUserPool", err);
    process.exit(1);
  }

  // Client describe: proves the client ID belongs to this pool and the auth
  // flow that Amplify's <Authenticator> expects is enabled.
  try {
    const { result, ms: elapsed } = await timed(() =>
      client.send(
        new DescribeUserPoolClientCommand({
          UserPoolId: poolId,
          ClientId: clientId,
        }),
      ),
    );
    const c = result.UserPoolClient;
    pass(`DescribeUserPoolClient ${clientId}`, ms(elapsed));
    const flows = c?.ExplicitAuthFlows ?? [];
    console.log(`    name: ${c?.ClientName ?? "?"}  flows: ${flows.join(",") || "(none)"}`);
    // Amplify's default <Authenticator> uses SRP; flag if the client isn't
    // configured for it, since sign-in will just fail with an opaque error.
    if (!flows.some((f) => f.includes("USER_SRP_AUTH") || f.includes("USER_PASSWORD_AUTH"))) {
      fail(
        "auth flow",
        "no USER_SRP_AUTH / USER_PASSWORD_AUTH enabled — Amplify Authenticator won't be able to sign in",
      );
    } else {
      pass("auth flow enabled for Authenticator");
    }
  } catch (err) {
    fail("DescribeUserPoolClient", err);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("\n✖ probe failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
