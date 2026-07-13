"use client";
/**
 * Wraps the app in Amplify's Authenticator when Cognito is configured,
 * passes children through directly when it isn't (local dev bypass).
 *
 * WHY component-level (not middleware): the Authenticator is a React
 * component that manages its own sign-in UI. Middleware-level auth
 * (edge tokens) would add complexity without value for this demo scope.
 * The tradeoff is that unauthenticated requests still hit the server —
 * acceptable for a POC; production would layer edge auth on top.
 *
 * The "use client" boundary is required because:
 *  1. The Authenticator uses hooks and browser APIs.
 *  2. We need to call isCognitoConfigured() which reads NEXT_PUBLIC_ vars
 *     (those are resolved at build time in client bundles, not per-request).
 */
import "@aws-amplify/ui-react/styles.css";
import "@/lib/amplify-config"; // side-effect: Amplify.configure() if env set

import { Authenticator } from "@aws-amplify/ui-react";
import { isCognitoConfigured } from "@/lib/amplify-config";

export function AuthGate({ children }: { children: React.ReactNode }) {
  if (!isCognitoConfigured()) {
    return <>{children}</>;
  }
  return (
    <Authenticator>
      {() => <>{children}</>}
    </Authenticator>
  );
}
