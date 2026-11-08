import { useEffect, useRef, useState } from "react";
import { authOrigin } from "./api";
export interface Session {
  token: string;
  role: string;
  sub: string;
  expiresAt: number;
}
export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [pending, setPending] = useState(false);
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
        const token = event.data.access_token;
        if (typeof token !== "string") throw new Error();
        // Claims only control presentation. Every protected API verifies the JWT on the server.
        const part = token
          .split(".")[1]
          .replaceAll("-", "+")
          .replaceAll("_", "/");
        const claims = JSON.parse(
          new TextDecoder().decode(
            Uint8Array.from(atob(part), (c) => c.charCodeAt(0)),
          ),
        );
        if (
          typeof claims.sub !== "string" ||
          !["buyer", "seller", "admin"].includes(claims.role) ||
          !Number.isFinite(claims.exp) ||
          claims.exp * 1000 <= Date.now()
        )
          throw new Error();
        setSession({
          token,
          sub: claims.sub,
          role: claims.role,
          expiresAt: claims.exp * 1000,
        });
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
  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(
      () => {
        setSession(null);
        setError("Sesi telah berakhir. Silakan masuk kembali.");
      },
      Math.max(0, session.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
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
  }
  return {
    session,
    pending,
    error,
    login,
    logout,
    reactivationToken,
    clearError: () => { setError(""); setReactivationToken(""); },
  };
}
