/** Runs once when a Next.js server starts (not during `next build`). */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { refuseToStartIfSchemaBehind } = await import("./server/schema-check");
    await refuseToStartIfSchemaBehind();
  }
}
