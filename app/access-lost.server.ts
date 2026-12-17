// The Shopify library throws a Response when the app has lost its access: a redirect
// to sign in again, or a refusal (401, 403). That must reach the page, because every
// other call will fail too. Throttling and server errors can arrive as a thrown
// Response as well; those are no reason to give up a lookup that only adds comfort.
export function isAccessLost(error: unknown): error is Response {
  if (!(error instanceof Response)) return false;
  const { status } = error;
  return status === 401 || status === 403 || (status >= 300 && status < 400);
}
