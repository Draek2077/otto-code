// OTTO(website): use the same site frame and home link on unmatched URLs.
import { Link } from "@tanstack/react-router";
import { SiteShell } from "~/components/site-shell";

export function NotFoundPage() {
  return (
    <SiteShell width="default">
      <h1 className="mb-4 text-3xl font-medium tracking-tight">Page not found</h1>
      <Link to="/" className="text-muted-foreground underline hover:text-foreground">
        Back to Otto
      </Link>
    </SiteShell>
  );
}
