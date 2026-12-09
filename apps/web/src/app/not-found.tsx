// Replaces Next's built-in 404, whose inline system-ui font skips the app font.
export default function NotFound() {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <h1 className="text-heading font-semibold">404</h1>
      <p className="text-body text-muted-foreground">This page could not be found.</p>
    </div>
  );
}
