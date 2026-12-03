/**
 * Replace the current URL's query without a server round-trip.
 *
 * Native history, synced with useSearchParams / usePathname by Next.js.
 * router.replace would fetch a fresh RSC payload and only update the URL
 * (and so the UI state read from it) once the server answered; while the
 * server is busy that froze tabs and filters. Our pages render nothing from
 * the query on the server, so that round-trip bought nothing. Do not use
 * this for a page whose server component reads searchParams.
 */
export function replaceQuery(pathname: string, params: URLSearchParams): void {
  const qs = params.toString();
  window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
}
