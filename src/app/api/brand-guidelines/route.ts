/**
 * GET/PUT /api/brand-guidelines — the GLOBAL default template.
 *
 * GET returns the current global guidelines (S3, or the bundled default if
 * nothing has been saved yet — `isBundledDefault` tells the client which).
 *
 * PUT is the ONLY way global guidelines change. It's an explicit action
 * (the `/brand` page requires a confirm before calling this) because it
 * affects every FUTURE campaign's snapshot — never existing ones, since
 * campaigns hold their own deep-copied snapshot (see
 * `POST /api/campaigns`'s `structuredClone` and its doc-comment for why).
 */
import { NextRequest } from "next/server";
import { loadEnv } from "../../../../core/config/env";
import { BrandGuidelinesSchema } from "../../../../core/schema/brand-guidelines.schema";
import { loadGlobalBrandGuidelines, saveGlobalBrandGuidelines } from "../../lib/global-brand";

export const dynamic = "force-dynamic";

export async function GET() {
  const env = loadEnv();
  try {
    const { brand, isBundledDefault } = await loadGlobalBrandGuidelines(env);
    return Response.json({ brand, isBundledDefault });
  } catch (err) {
    return Response.json(
      { error: `Could not load global guidelines: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  const env = loadEnv();
  const body = await req.json().catch(() => null);
  const result = BrandGuidelinesSchema.safeParse(body);
  if (!result.success) {
    return Response.json(
      { error: result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      { status: 400 },
    );
  }

  try {
    await saveGlobalBrandGuidelines(env, result.data);
  } catch (err) {
    return Response.json(
      { error: `Could not save global guidelines: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }

  return Response.json({ brand: result.data, isBundledDefault: false });
}
