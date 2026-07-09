export type LastFmImage = {
  "#text"?: string;
  size?: string;
};

export type LastFmTrack = {
  name?: string;
  artist?: {
    "#text"?: string;
    name?: string;
    mbid?: string;
  };
  album?: {
    "#text"?: string;
    mbid?: string;
  };
  date?: {
    uts?: string;
    "#text"?: string;
  };
  url?: string;
  mbid?: string;
  image?: LastFmImage[];
  "@attr"?: {
    nowplaying?: string;
  };
};

export type FormattedTrack = {
  name: string;
  artist: string;
  album: string;
  playedAtText: string | null;
  playedAtUts: string | null;
  url: string | null;
  trackMbid: string | null;
  artistMbid: string | null;
  albumMbid: string | null;
  imageUrl: string | null;
  nowPlaying: boolean;
  fetchedAt: string;
  raw: LastFmTrack;
};

export type ApiErrorPayload = {
  error: string;
  code:
    | "MISSING_ENV"
    | "INVALID_API_KEY"
    | "USER_NOT_FOUND"
    | "RATE_LIMITED"
    | "INVALID_JSON"
    | "NETWORK_ERROR"
    | "LASTFM_ERROR";
  detail?: unknown;
};

const LASTFM_ROOT = "https://ws.audioscrobbler.com/2.0/";

function missingConfig(): ApiErrorPayload | null {
  if (!process.env.LASTFM_USERNAME && !process.env.LASTFM_API_KEY) {
    return {
      code: "MISSING_ENV",
      error: "LASTFM_USERNAME と LASTFM_API_KEY が未設定です。",
    };
  }

  if (!process.env.LASTFM_USERNAME) {
    return {
      code: "MISSING_ENV",
      error: "LASTFM_USERNAME が未設定です。",
    };
  }

  if (!process.env.LASTFM_API_KEY) {
    return {
      code: "MISSING_ENV",
      error: "LASTFM_API_KEY が未設定です。",
    };
  }

  return null;
}

export function configuredUsername(): string | null {
  return process.env.LASTFM_USERNAME ?? null;
}

export function imageUrl(images: LastFmImage[] | undefined): string | null {
  if (!images?.length) return null;

  const preferred =
    images.find((image) => image.size === "extralarge" && image["#text"]) ??
    images.find((image) => image.size === "large" && image["#text"]) ??
    images.find((image) => image["#text"]);

  return preferred?.["#text"] || null;
}

export function formatTrack(track: LastFmTrack, fetchedAt: string): FormattedTrack {
  return {
    name: track.name ?? "",
    artist: track.artist?.name ?? track.artist?.["#text"] ?? "",
    album: track.album?.["#text"] ?? "",
    playedAtText: track.date?.["#text"] ?? null,
    playedAtUts: track.date?.uts ?? null,
    url: track.url ?? null,
    trackMbid: track.mbid || null,
    artistMbid: track.artist?.mbid || null,
    albumMbid: track.album?.mbid || null,
    imageUrl: imageUrl(track.image),
    nowPlaying: track["@attr"]?.nowplaying === "true",
    fetchedAt,
    raw: track,
  };
}

export function mapLastFmError(status: number, payload: unknown): ApiErrorPayload {
  const errorNumber =
    typeof payload === "object" && payload !== null && "error" in payload
      ? Number((payload as { error?: unknown }).error)
      : undefined;
  const message =
    typeof payload === "object" && payload !== null && "message" in payload
      ? String((payload as { message?: unknown }).message)
      : "Last.fm APIでエラーが発生しました。";

  if (status === 429 || errorNumber === 29) {
    return {
      code: "RATE_LIMITED",
      error: "Last.fm APIのレート制限に達しました。しばらく待ってから再試行してください。",
      detail: payload,
    };
  }

  if (errorNumber === 10) {
    return {
      code: "INVALID_API_KEY",
      error: "Last.fm API Keyが無効です。.env.local の LASTFM_API_KEY を確認してください。",
      detail: payload,
    };
  }

  if (errorNumber === 6) {
    return {
      code: "USER_NOT_FOUND",
      error: "Last.fmユーザーが見つかりません。LASTFM_USERNAME を確認してください。",
      detail: payload,
    };
  }

  return {
    code: "LASTFM_ERROR",
    error: message,
    detail: payload,
  };
}

export async function fetchRecentTracks(limit: number): Promise<{
  tracks: LastFmTrack[];
  raw: unknown;
  fetchedAt: string;
}> {
  const configError = missingConfig();
  if (configError) {
    throw configError;
  }

  const params = new URLSearchParams({
    method: "user.getrecenttracks",
    user: process.env.LASTFM_USERNAME as string,
    api_key: process.env.LASTFM_API_KEY as string,
    format: "json",
    limit: String(limit),
    extended: "1",
  });

  let response: Response;

  try {
    response = await fetch(`${LASTFM_ROOT}?${params.toString()}`, {
      cache: "no-store",
    });
  } catch (error) {
    throw {
      code: "NETWORK_ERROR",
      error: "Last.fm APIへのネットワーク接続に失敗しました。",
      detail: error instanceof Error ? error.message : error,
    } satisfies ApiErrorPayload;
  }

  const text = await response.text();
  let payload: unknown;

  try {
    payload = JSON.parse(text);
  } catch {
    throw {
      code: "INVALID_JSON",
      error: "Last.fm APIがJSON以外のレスポンスを返しました。",
      detail: text.slice(0, 500),
    } satisfies ApiErrorPayload;
  }

  if (!response.ok || (typeof payload === "object" && payload !== null && "error" in payload)) {
    throw mapLastFmError(response.status, payload);
  }

  const tracks =
    typeof payload === "object" &&
    payload !== null &&
    "recenttracks" in payload &&
    typeof payload.recenttracks === "object" &&
    payload.recenttracks !== null &&
    "track" in payload.recenttracks &&
    Array.isArray(payload.recenttracks.track)
      ? (payload.recenttracks.track as LastFmTrack[])
      : [];

  return {
    tracks,
    raw: payload,
    fetchedAt: new Date().toISOString(),
  };
}
