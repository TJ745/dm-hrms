import { Redirect } from "expo-router";
import { Loading } from "../components/ui";
import { useSession } from "../lib/session";

/** Sends the user where the session says: sign in, unlock, pick a workspace, or the app. */
export default function Index() {
  const { status } = useSession();
  switch (status) {
    case "loading":
      return <Loading />;
    case "signedOut":
      return <Redirect href="/sign-in" />;
    case "locked":
      return <Redirect href="/unlock" />;
    case "chooseTenant":
      return <Redirect href="/workspaces" />;
    case "ready":
      return <Redirect href="/home" />;
  }
}
