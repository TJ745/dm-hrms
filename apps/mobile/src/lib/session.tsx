import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, api, setUnauthenticatedHandler } from "./api";
import { authClient } from "./auth";
import { registerForPush, unregisterPush } from "./push";

/**
 * Who is signed in, which workspace they work in, and whether the app is unlocked (D75: an
 * optional Face ID or fingerprint check when the app opens or returns after a while).
 */
export type Me = {
  user: { id: string; name: string; email: string; locale: string | null; digitPreference: string };
  tenants: { slug: string; name: string; status: string; defaultLocale: string }[];
};

export type AppContext = {
  tenant: { slug: string; name: string; status: string };
  membershipId: string;
  employeeId: string | null;
  isOwner: boolean;
  modules: string[];
  can: Record<
    | "punch"
    | "attendance"
    | "correction"
    | "leave"
    | "leaveRequest"
    | "payslips"
    | "documents"
    | "uploadRequested"
    | "hrRequests"
    | "loans"
    | "loanRequest"
    | "team"
    | "teamLeave"
    | "approvals",
    boolean
  >;
  openTasks: number;
  unread: number;
};

type Status = "loading" | "signedOut" | "locked" | "chooseTenant" | "ready";

type Session = {
  status: Status;
  me: Me | null;
  ctx: AppContext | null;
  slug: string | null;
  biometric: boolean;
  /** After signing in: load the account and pick the workspace. */
  start: () => Promise<void>;
  chooseTenant: (slug: string) => Promise<void>;
  refreshContext: () => Promise<void>;
  unlock: () => Promise<boolean>;
  setBiometric: (on: boolean) => Promise<boolean>;
  signOut: () => Promise<void>;
};

const TENANT_KEY = "dmhr.tenant";
const BIOMETRIC_KEY = "dmhr.biometric";
/** The app locks again after this long in the background. */
const RELOCK_MS = 5 * 60_000;

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error("useSession outside SessionProvider");
  return s;
}

/** The current workspace's context (screens under the tabs only render once it's loaded). */
export function useApp(): AppContext & { slug: string } {
  const { ctx, slug } = useSession();
  if (!ctx || !slug) throw new Error("useApp before a workspace is chosen");
  return { ...ctx, slug };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [ctx, setCtx] = useState<AppContext | null>(null);
  const [slug, setSlug] = useState<string | null>(null);
  const [biometric, setBiometricState] = useState(false);
  const backgroundAt = useRef<number | null>(null);

  const reset = useCallback(() => {
    setMe(null);
    setCtx(null);
    setSlug(null);
    setStatus("signedOut");
  }, []);

  const enter = useCallback(async (s: string) => {
    const c = await api<AppContext>("/context", { tenant: s });
    setSlug(s);
    setCtx(c);
    setStatus("ready");
  }, []);

  const start = useCallback(async () => {
    try {
      const account = await api<Me>("/me");
      setMe(account);
      const saved = await SecureStore.getItemAsync(TENANT_KEY);
      const pick =
        account.tenants.find((t) => t.slug === saved) ?? (account.tenants.length === 1 ? account.tenants[0] : null);
      if (pick) await enter(pick.slug);
      else setStatus("chooseTenant");
      void registerForPush();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) reset();
      else throw error;
    }
  }, [enter, reset]);

  // Cold start: locked first if biometrics are on, then the account.
  useEffect(() => {
    setUnauthenticatedHandler(() => {
      void authClient.signOut().catch(() => undefined);
      reset();
    });
    void (async () => {
      const on = (await SecureStore.getItemAsync(BIOMETRIC_KEY)) === "on";
      setBiometricState(on);
      const cookie = await authClient.getCookie();
      if (!cookie) return reset();
      if (on) return setStatus("locked");
      await start().catch(() => reset());
    })();
    return () => setUnauthenticatedHandler(null);
  }, [reset, start]);

  // Back from the background after a while: lock again.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") backgroundAt.current = Date.now();
      if (state === "active" && biometric && backgroundAt.current && Date.now() - backgroundAt.current > RELOCK_MS) {
        setStatus((s) => (s === "ready" || s === "chooseTenant" ? "locked" : s));
      }
    });
    return () => sub.remove();
  }, [biometric]);

  const unlock = useCallback(async () => {
    const result = await LocalAuthentication.authenticateAsync({ disableDeviceFallback: false });
    if (!result.success) return false;
    if (ctx && slug) setStatus("ready");
    else await start().catch(() => reset());
    return true;
  }, [ctx, slug, start, reset]);

  const setBiometric = useCallback(async (on: boolean) => {
    if (on) {
      const ready = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
      if (!ready) return false;
      const ok = await LocalAuthentication.authenticateAsync({ disableDeviceFallback: false });
      if (!ok.success) return false;
    }
    await SecureStore.setItemAsync(BIOMETRIC_KEY, on ? "on" : "off");
    setBiometricState(on);
    return true;
  }, []);

  const chooseTenant = useCallback(
    async (s: string) => {
      await SecureStore.setItemAsync(TENANT_KEY, s);
      await enter(s);
    },
    [enter],
  );

  const refreshContext = useCallback(async () => {
    if (slug) setCtx(await api<AppContext>("/context", { tenant: slug }));
  }, [slug]);

  const signOut = useCallback(async () => {
    await unregisterPush();
    await authClient.signOut().catch(() => undefined);
    await SecureStore.deleteItemAsync(TENANT_KEY);
    reset();
  }, [reset]);

  const value = useMemo<Session>(
    () => ({ status, me, ctx, slug, biometric, start, chooseTenant, refreshContext, unlock, setBiometric, signOut }),
    [status, me, ctx, slug, biometric, start, chooseTenant, refreshContext, unlock, setBiometric, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
