import { useEffect, useRef, useState } from "react";
import { authOrigin } from "./api";
export interface Session {
  token: string;
  role: string;
  sub: string;
  expiresAt: number;
}
// Claims only control presentation. Every protected API verifies the JWT on the server.
function toSession(token: unknown): Session {
  if (typeof token !== "string") throw new Error();
  const part = token.split(".")[1].replaceAll("-", "+").replaceAll("_", "/");
  const claims = JSON.parse(
    new TextDecoder().decode(Uint8Array.from(atob(part), (c) => c.charCodeAt(0))),
  );
  if (
    typeof claims.sub !== "string" ||
    !["buyer", "seller", "admin"].includes(claims.role) ||
    !Number.isFinite(claims.exp) ||
    claims.exp * 1000 <= Date.now()
  )
    throw new Error();
  return { token, sub: claims.sub, role: claims.role, expiresAt: claims.exp * 1000 };
}
// The refresh cookie is HttpOnly: the page cannot read it, it can only ask Auth for a new access token.
// Returns null when there is no session or Auth cannot be reached.
async function refreshSession(): Promise<Session | null> {
  try {
    const response = await fetch(`${authOrigin}/auth/refresh`, {
      method: "POST", credentials: "include", signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 200) return null;
    return toSession((await response.json()).access_token);
  } catch {
    return null;
  }
}
export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [pending, setPending] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState("");
  const [reactivationToken, setReactivationToken] = useState("");
  const popup = useRef<Window | null>(null);
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (
        event.origin !== authOrigin ||
        !popup.current ||
        event.source !== popup.current ||
        event.data?.type !== "umkm:login"
      )
        return;
      setPending(false);
      popup.current.close();
      popup.current = null;
      setReactivationToken("");
      if (event.data.error) {
        if (event.data.error === "ACCOUNT_SUSPENDED" && typeof event.data.reactivation_token === "string" && event.data.reactivation_token.length < 4096) setReactivationToken(event.data.reactivation_token);
        setError(event.data.error === "ACCOUNT_SUSPENDED"
          ? "Akun Anda sedang ditangguhkan. Hubungi admin."
          : "Login Google belum berhasil. Silakan coba lagi.");
        return;
      }
      try {
        setSession(toSession(event.data.access_token));
        setError("");
      } catch {
        setError("Respons login tidak valid. Silakan masuk kembali.");
      }
    }
    window.addEventListener("message", receive);
    const interval = window.setInterval(() => {
      if (popup.current?.closed) {
        popup.current = null;
        setPending(false);
        setError("Jendela login ditutup. Kamu dapat mencoba masuk kembali.");
      }
    }, 500);
    return () => {
      window.removeEventListener("message", receive);
      clearInterval(interval);
      popup.current?.close();
    };
  }, []);
  // A reload restores the session from the HttpOnly cookie. A login that finishes first is not overwritten.
  useEffect(() => {
    let active = true;
    refreshSession().then((restored) => {
      if (!active) return;
      if (restored) setSession((current) => current ?? restored);
      setRestoring(false);
    });
    return () => { active = false; };
  }, []);
  // Renew the access token one minute before it expires; sign out only if renewing fails.
  useEffect(() => {
    if (!session) return;
    let active = true;
    const timer = window.setTimeout(
      async () => {
        const renewed = await refreshSession();
        if (!active) return;
        if (renewed) {
          setSession(renewed);
        } else {
          setSession(null);
          setError("Sesi telah berakhir. Silakan masuk kembali.");
        }
      },
      Math.max(0, session.expiresAt - Date.now() - 60_000),
    );
    return () => { active = false; clearTimeout(timer); };
  }, [session]);
  function login() {
    if (popup.current && !popup.current.closed) {
      popup.current.focus();
      return;
    }
    setError("");
    setReactivationToken("");
    popup.current = window.open(
      `${authOrigin}/auth/login?ui=1`,
      "pasar-umkm-login",
      "popup,width=520,height=700",
    );
    if (!popup.current)
      setError("Izinkan pop-up untuk melanjutkan login Google.");
    else setPending(true);
  }
  function logout() {
    popup.current?.close();
    popup.current = null;
    setPending(false);
    setSession(null);
    setReactivationToken("");
    setError("");
    // Drop the refresh cookie too; without this the next reload would sign the same user in again.
    fetch(`${authOrigin}/auth/logout`, { method: "POST", credentials: "include" }).catch(() => {});
  }
  return {
    session,
    restoring,
    pending,
    error,
    login,
    logout,
    reactivationToken,
    clearError: () => { setError(""); setReactivationToken(""); },
  };
}
