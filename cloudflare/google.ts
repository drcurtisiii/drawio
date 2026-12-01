/**
 * Google sign-in for a user's own Google Drive (/api/google/*).
 *
 * Nothing lives on the host. The user's Google refresh token is sealed (AES-256-GCM, keyed from
 * GOOGLE_TOKEN_SECRET) into an HttpOnly cookie in that user's own browser. The Worker keeps no
 * session, no token and no file. The page asks for a short-lived access token and then talks to
 * Google Drive directly; project files never pass through this Worker.
 *
 * The scope is drive.file: CLF Diagrams can see only the files it created in that person's Drive.
 */
export type GoogleEnv = { GOOGLE_OAUTH_CLIENT_ID?: string; GOOGLE_OAUTH_CLIENT_SECRET?: string; GOOGLE_TOKEN_SECRET?: string };
type Fetch = typeof fetch;

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const COOKIE = "clf-diagrams_google";
const STATE_COOKIE = "clf-diagrams_google_state";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const HALF_YEAR = 60 * 60 * 24 * 180;

const json = (status: number, value: unknown, cookies: string[] = []) => {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(value), { status, headers });
};
const cookie = (name: string, value: string, maxAge: number) => `${name}=${value}; Path=/api/google; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (request: Request, name: string) => (request.headers.get("cookie") || "").split(/;\s*/).map((item) => item.split("=")).find(([key]) => key === name)?.slice(1).join("=") || "";

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
async function sealKey(secret: string) {
  return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`clf-diagrams-google-token:${secret}`)), "AES-GCM", false, ["encrypt", "decrypt"]);
}
export async function seal(secret: string, text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(secret), new TextEncoder().encode(text)));
  return `${b64(iv)}.${b64(sealed)}`;
}
export async function unseal(secret: string, value: string) {
  try {
    const [iv, sealed] = value.split(".");
    if (!iv || !sealed) return undefined;
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await sealKey(secret), unb64(sealed)));
  } catch { return undefined; }
}

const missing = (env: GoogleEnv) => (["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_TOKEN_SECRET"] as const).filter((name) => !env[name]);
const page = (title: string, message: string, ok: boolean, cookies: string[]) => {
  const headers = new Headers({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  for (const item of cookies) headers.append("Set-Cookie", item);
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · CLF Diagrams</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px system-ui,sans-serif;background:#f3f5f6;color:#26343a}main{max-width:420px;padding:24px;text-align:center}a{color:#1677b8}</style></head><body><main><h1>${title}</h1><p>${message}</p><p><a href="/">Back to CLF Diagrams</a></p></main><script>try{if(window.opener){window.opener.postMessage({type:"clf-diagrams-google",ok:${ok}},location.origin);window.close();}}catch(e){}</script></body></html>`;
  return new Response(body, { status: ok ? 200 : 400, headers });
};

/** Answers /api/google/* requests; returns undefined for any other path. */
export async function handleGoogle(request: Request, env: GoogleEnv, fetcher: Fetch = fetch): Promise<Response | undefined> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/google/")) return undefined;
  const route = url.pathname.slice("/api/google/".length);
  const lacking = missing(env);
  const redirectUri = `${url.origin}/api/google/callback`;
  const sealedToken = readCookie(request, COOKIE);

  if (route === "status" && request.method === "GET") {
    const connected = !lacking.length && !!sealedToken && !!(await unseal(env.GOOGLE_TOKEN_SECRET!, sealedToken));
    return json(200, { configured: !lacking.length, missing: lacking, connected, redirectUri, scope: SCOPE });
  }
  if (lacking.length) return json(503, { error: `Google Drive is not set up on this site. Missing: ${lacking.join(", ")}.`, missing: lacking });

  if (route === "login" && request.method === "GET") {
    const state = b64(crypto.getRandomValues(new Uint8Array(18)));
    const target = new URL(AUTH_URL);
    target.search = new URLSearchParams({ client_id: env.GOOGLE_OAUTH_CLIENT_ID!, redirect_uri: redirectUri, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", include_granted_scopes: "false", state }).toString();
    return new Response(null, { status: 302, headers: { Location: target.href, "Set-Cookie": cookie(STATE_COOKIE, state, 600), "Cache-Control": "no-store" } });
  }

  if (route === "callback" && request.method === "GET") {
    const clearState = cookie(STATE_COOKIE, "", 0);
    const state = url.searchParams.get("state") || "";
    if (url.searchParams.get("error")) return page("Not connected", "Google sign-in was cancelled. Nothing was changed.", false, [clearState]);
    if (!state || state !== readCookie(request, STATE_COOKIE)) return page("Not connected", "This sign-in did not start in this browser, so it was refused. Try Connect again.", false, [clearState]);
    const code = url.searchParams.get("code") || "";
    const response = await fetcher(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, redirect_uri: redirectUri, grant_type: "authorization_code" }) });
    const body = await response.json().catch(() => ({})) as { refresh_token?: string };
    if (!response.ok || !body.refresh_token) return page("Not connected", "Google did not finish the sign-in. Try Connect again.", false, [clearState]);
    return page("Google Drive connected", "You can close this tab and go back to CLF Diagrams.", true, [clearState, cookie(COOKIE, await seal(env.GOOGLE_TOKEN_SECRET!, body.refresh_token), HALF_YEAR)]);
  }

  // The remaining routes act on the signed-in user's token, so they answer only this site's own page.
  if (request.method !== "POST") return json(405, { error: "Use POST." });
  if (request.headers.get("origin") !== url.origin) return json(403, { error: "This request did not come from CLF Diagrams." });
  const refreshToken = sealedToken ? await unseal(env.GOOGLE_TOKEN_SECRET!, sealedToken) : undefined;

  if (route === "token") {
    if (!refreshToken) return json(401, { error: "Google Drive is not connected in this browser. Choose Connect Google Drive.", connected: false }, sealedToken ? [cookie(COOKIE, "", 0)] : []);
    const response = await fetcher(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ refresh_token: refreshToken, client_id: env.GOOGLE_OAUTH_CLIENT_ID!, client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!, grant_type: "refresh_token" }) });
    const body = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string };
    if (body.error === "invalid_grant") return json(401, { error: "Google ended this connection. Choose Connect Google Drive again.", connected: false }, [cookie(COOKIE, "", 0)]);
    if (!response.ok || !body.access_token) return json(502, { error: "Google did not answer. Try again in a moment." });
    return json(200, { accessToken: body.access_token, expiresIn: body.expires_in || 3000 });
  }
  if (route === "logout") {
    if (refreshToken) await fetcher(REVOKE_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refreshToken }) }).catch(() => undefined);
    return json(200, { connected: false }, [cookie(COOKIE, "", 0)]);
  }
  return json(404, { error: "Not found." });
}
