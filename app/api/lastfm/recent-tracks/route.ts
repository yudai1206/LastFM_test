import { NextResponse } from "next/server";
import { ApiErrorPayload, fetchRecentTracks, formatTrack } from "@/app/lib/lastfm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { tracks, raw, fetchedAt } = await fetchRecentTracks(20);

    return NextResponse.json({
      fetchedAt,
      tracks: tracks.map((track) => formatTrack(track, fetchedAt)),
      raw,
    });
  } catch (error) {
    const payload = error as ApiErrorPayload;
    const status =
      payload.code === "MISSING_ENV"
        ? 500
        : payload.code === "RATE_LIMITED"
          ? 429
          : payload.code === "INVALID_API_KEY" || payload.code === "USER_NOT_FOUND"
            ? 400
            : 502;

    return NextResponse.json(payload, { status });
  }
}
