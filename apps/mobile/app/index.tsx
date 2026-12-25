import { Redirect } from "expo-router";
import { useSession } from "@/session/sessionStore";

export default function Index() {
  const status = useSession((state) => state.status);
  return <Redirect href={status === "signedIn" ? "/(app)/(tabs)" : "/entrar"} />;
}
