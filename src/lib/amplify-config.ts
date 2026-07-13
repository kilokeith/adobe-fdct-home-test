"use client";
/**
 * Client-side Amplify/Cognito configuration.
 *
 * WHY module-level configure: Amplify recommends calling configure once,
 * as early as possible. Module-level execution in a "use client" module
 * runs once on first import — never on the server (React guarantees
 * "use client" modules don't execute during SSR).
 *
 * WHY the bypass: NEXT_PUBLIC_COGNITO_USER_POOL_ID is optional so the
 * app runs in local dev and CI without real AWS credentials. The README
 * calls this out. When unconfigured, AuthGate passes children through
 * without an auth wall — correct for a demo, wrong for production.
 *
 * WHY NEXT_PUBLIC_* (not the server-only COGNITO_* vars in env.ts):
 * The Authenticator is a client component — it runs in the browser and
 * cannot reach server-only env vars. NEXT_PUBLIC_* vars are baked into
 * the client bundle by Next.js at build time. The server-side vars in
 * env.ts are for API routes that call Cognito server-to-server.
 */
import { Amplify } from "aws-amplify";

const poolId = process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID;
const clientId = process.env.NEXT_PUBLIC_COGNITO_USER_POOL_CLIENT_ID;

/** True when Cognito is configured. AuthGate and any component that
 *  branches on auth state should call this rather than re-reading env. */
export function isCognitoConfigured(): boolean {
  return !!(poolId && clientId);
}

if (isCognitoConfigured()) {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: poolId!,
        userPoolClientId: clientId!,
      },
    },
  });
}
