import { NextResponse } from "next/server";
import { ApiErrorPayload, fetchRecentTracks, formatTrack } from "@/app/lib/lastfm";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { tracks, fetchedAt } = await fetchRecentTracks(1);
    const latest = tracks[0] ? formatTrack(tracks[0], fetchedAt) : null;

    if (!latest?.nowPlaying) {
      return NextResponse.json({
        isPlaying: false,
        message: "現在再生中の曲はありません",
      });
    }

    return NextResponse.json({
      isPlaying: true,
      name: latest.name,
      artist: latest.artist,
      album: latest.album,
      url: latest.url,
      imageUrl: latest.imageUrl,
      raw: latest.raw,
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
