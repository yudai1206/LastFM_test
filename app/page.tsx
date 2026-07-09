import { configuredUsername } from "@/app/lib/lastfm";
import { SandboxClient } from "@/app/sandbox-client";

export const dynamic = "force-dynamic";

export default function Home() {
  return <SandboxClient username={configuredUsername()} />;
}
