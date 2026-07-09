"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Track = {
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
  raw: unknown;
};

type RecentTracksResponse = {
  fetchedAt: string;
  tracks: Track[];
  raw: unknown;
};

type NowPlayingResponse =
  | {
      isPlaying: true;
      name: string;
      artist: string;
      album: string;
      url: string | null;
      imageUrl: string | null;
      raw: unknown;
    }
  | {
      isPlaying: false;
      message: string;
    };

type ApiError = {
  error: string;
  code?: string;
  detail?: unknown;
};

type TrackWithDelay = Track & {
  firstSeenAt: string | null;
  delaySeconds: number | null;
};

type RealtimeLog = {
  id: string;
  track_name: string;
  artist_name: string;
  album_name: string;
  image_url: string | null;
  lastfm_url: string | null;
  detected_at: string;
  lat: number;
  lng: number;
};

const STORAGE_KEY = "lastfm-sandbox-first-seen";
const REALTIME_LOG_STORAGE_KEY = "lastfm-sandbox-realtime-logs";

function trackKey(track: Track): string | null {
  if (!track.playedAtUts) return null;
  return `${track.playedAtUts}:${track.name}:${track.artist}`.toLowerCase();
}

function formatJapanDate(value: string | number | null): string {
  if (value === null) return "-";

  const date = typeof value === "number" ? new Date(value * 1000) : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";

  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date);
}

function durationText(seconds: number | null): string {
  if (seconds === null) return "-";
  return `${seconds.toFixed(1)}秒 / ${(seconds / 60).toFixed(2)}分`;
}

function nowPlayingSignature(track: {
  name: string;
  artist: string;
  album: string;
  url: string | null;
}): string {
  return `${track.name}:${track.artist}:${track.album}:${track.url ?? ""}`.toLowerCase();
}

function logSignature(log: RealtimeLog): string {
  return `${log.track_name}:${log.artist_name}:${log.album_name}:${log.lastfm_url ?? ""}`.toLowerCase();
}

function findScrobbleMatch(log: RealtimeLog, tracks: Track[]): Track | null {
  return (
    tracks.find((track) => {
      const sameUrl = Boolean(log.lastfm_url && track.url && log.lastfm_url === track.url);
      const sameText =
        log.track_name.toLowerCase() === track.name.toLowerCase() &&
        log.artist_name.toLowerCase() === track.artist.toLowerCase();

      return !track.nowPlaying && (sameUrl || sameText);
    }) ?? null
  );
}

function getCurrentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("このブラウザではGeolocation APIを利用できません。"));
      return;
    }

    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: true,
      timeout: 10_000,
      maximumAge: 15_000,
    });
  });
}

async function safeJson<T>(response: Response): Promise<T | ApiError> {
  try {
    return (await response.json()) as T | ApiError;
  } catch {
    return {
      error: "APIレスポンスのJSON解析に失敗しました。",
      code: "CLIENT_INVALID_JSON",
    };
  }
}

export function SandboxClient({ username }: { username: string | null }) {
  const [recent, setRecent] = useState<RecentTracksResponse | null>(null);
  const [nowPlaying, setNowPlaying] = useState<NowPlayingResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [status, setStatus] = useState("未取得");
  const [loading, setLoading] = useState<"recent" | "now" | null>(null);
  const [autoCheck, setAutoCheck] = useState(false);
  const [realtimeTest, setRealtimeTest] = useState(false);
  const [realtimeStatus, setRealtimeStatus] = useState("停止中");
  const [firstSeen, setFirstSeen] = useState<Record<string, string>>({});
  const [realtimeLogs, setRealtimeLogs] = useState<RealtimeLog[]>([]);
  const realtimeLogsRef = useRef<RealtimeLog[]>([]);
  const realtimeCheckingRef = useRef(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) setFirstSeen(JSON.parse(saved) as Record<string, string>);
    } catch {
      setFirstSeen({});
    }

    try {
      const savedLogs = localStorage.getItem(REALTIME_LOG_STORAGE_KEY);
      if (savedLogs) setRealtimeLogs(JSON.parse(savedLogs) as RealtimeLog[]);
    } catch {
      setRealtimeLogs([]);
    }
  }, []);

  useEffect(() => {
    realtimeLogsRef.current = realtimeLogs;
  }, [realtimeLogs]);

  const tracksWithDelay: TrackWithDelay[] = useMemo(() => {
    return (
      recent?.tracks.map((track) => {
        const key = trackKey(track);
        const firstSeenAt = key ? firstSeen[key] ?? null : null;
        const delaySeconds =
          firstSeenAt && track.playedAtUts
            ? (new Date(firstSeenAt).getTime() - Number(track.playedAtUts) * 1000) / 1000
            : null;

        return {
          ...track,
          firstSeenAt,
          delaySeconds,
        };
      }) ?? []
    );
  }, [firstSeen, recent]);

  function rememberFirstSeen(tracks: Track[]) {
    const fetchedAt = new Date().toISOString();
    setFirstSeen((previous) => {
      const next = { ...previous };

      for (const track of tracks) {
        const key = trackKey(track);
        if (key && !next[key]) {
          next[key] = fetchedAt;
        }
      }

      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Measurement still works for the current session even if storage is unavailable.
      }

      return next;
    });
  }

  async function fetchRecentTracks() {
    setLoading("recent");
    setError(null);
    setStatus("最新再生履歴を取得中...");

    try {
      const response = await fetch("/api/lastfm/recent-tracks", { cache: "no-store" });
      const payload = await safeJson<RecentTracksResponse>(response);

      if (!response.ok || "error" in payload) {
        setError(payload as ApiError);
        setStatus("エラー");
        return;
      }

      setRecent(payload);
      rememberFirstSeen(payload.tracks);
      setStatus(`最新再生履歴を取得しました: ${formatJapanDate(payload.fetchedAt)}`);
    } catch (fetchError) {
      setError({
        error: "フロントエンドからAPI Routeへのfetchに失敗しました。",
        detail: fetchError instanceof Error ? fetchError.message : fetchError,
      });
      setStatus("ネットワークエラー");
    } finally {
      setLoading(null);
    }
  }

  async function fetchRecentTracksForRealtime(): Promise<RecentTracksResponse | null> {
    try {
      const response = await fetch("/api/lastfm/recent-tracks", { cache: "no-store" });
      const payload = await safeJson<RecentTracksResponse>(response);

      if (!response.ok || "error" in payload) {
        setError(payload as ApiError);
        setRealtimeStatus("recent tracks の取得でエラーが発生しました。");
        return null;
      }

      setRecent(payload);
      rememberFirstSeen(payload.tracks);
      return payload;
    } catch (fetchError) {
      setError({
        error: "リアルタイム記録テスト中に recent tracks のfetchに失敗しました。",
        detail: fetchError instanceof Error ? fetchError.message : fetchError,
      });
      setRealtimeStatus("recent tracks のネットワークエラー");
      return null;
    }
  }

  async function fetchNowPlaying() {
    setLoading("now");
    setError(null);
    setStatus("現在再生中を取得中...");

    try {
      const response = await fetch("/api/lastfm/now-playing", { cache: "no-store" });
      const payload = await safeJson<NowPlayingResponse>(response);

      if (!response.ok || "error" in payload) {
        setError(payload as ApiError);
        setStatus("エラー");
        return;
      }

      setNowPlaying(payload);
      setStatus(
        payload.isPlaying
          ? `現在再生中を取得しました: ${payload.artist} - ${payload.name}`
          : payload.message,
      );
    } catch (fetchError) {
      setError({
        error: "フロントエンドからAPI Routeへのfetchに失敗しました。",
        detail: fetchError instanceof Error ? fetchError.message : fetchError,
      });
      setStatus("ネットワークエラー");
    } finally {
      setLoading(null);
    }
  }

  async function fetchNowPlayingForRealtime(): Promise<NowPlayingResponse | null> {
    try {
      const response = await fetch("/api/lastfm/now-playing", { cache: "no-store" });
      const payload = await safeJson<NowPlayingResponse>(response);

      if (!response.ok || "error" in payload) {
        setError(payload as ApiError);
        setRealtimeStatus("now playing の取得でエラーが発生しました。");
        return null;
      }

      setNowPlaying(payload);
      return payload;
    } catch (fetchError) {
      setError({
        error: "リアルタイム記録テスト中に now playing のfetchに失敗しました。",
        detail: fetchError instanceof Error ? fetchError.message : fetchError,
      });
      setRealtimeStatus("now playing のネットワークエラー");
      return null;
    }
  }

  async function runRealtimeCheck() {
    if (realtimeCheckingRef.current) {
      setRealtimeStatus("前回のリアルタイム確認が完了していないため、今回の確認をスキップしました。");
      return;
    }

    realtimeCheckingRef.current = true;
    setError(null);
    setRealtimeStatus("now playing と recent tracks を確認中...");

    try {
      const [nowPlayingPayload] = await Promise.all([
        fetchNowPlayingForRealtime(),
        fetchRecentTracksForRealtime(),
      ]);

      if (!nowPlayingPayload) return;

      if (!nowPlayingPayload.isPlaying) {
        setRealtimeStatus("now playing は検出されませんでした。15秒後に再確認します。");
        return;
      }

      const currentSignature = nowPlayingSignature({
        name: nowPlayingPayload.name,
        artist: nowPlayingPayload.artist,
        album: nowPlayingPayload.album,
        url: nowPlayingPayload.url,
      });

      const latestLog = realtimeLogsRef.current[0] ?? null;
      if (latestLog && logSignature(latestLog) === currentSignature) {
        setRealtimeStatus(
          `同じ曲を継続検出中のため重複保存しません: ${nowPlayingPayload.artist} - ${nowPlayingPayload.name}`,
        );
        return;
      }

      setRealtimeStatus("now playing を検出しました。現在地を取得中...");
      const position = await getCurrentPosition();
      const detectedAt = new Date().toISOString();
      const log: RealtimeLog = {
        id: `${detectedAt}:${currentSignature}`,
        track_name: nowPlayingPayload.name,
        artist_name: nowPlayingPayload.artist,
        album_name: nowPlayingPayload.album,
        image_url: nowPlayingPayload.imageUrl,
        lastfm_url: nowPlayingPayload.url,
        detected_at: detectedAt,
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };

      setRealtimeLogs((previous) => {
        const next = [log, ...previous];
        localStorage.setItem(REALTIME_LOG_STORAGE_KEY, JSON.stringify(next));
        realtimeLogsRef.current = next;
        return next;
      });
      setRealtimeStatus(`保存しました: ${log.artist_name} - ${log.track_name}`);
    } catch (geoError) {
      setError({
        error: "now playing は検出しましたが、現在地を取得できませんでした。",
        detail: geoError instanceof Error ? geoError.message : geoError,
      });
      setRealtimeStatus("位置情報の取得に失敗したため保存しませんでした。");
    } finally {
      realtimeCheckingRef.current = false;
    }
  }

  useEffect(() => {
    if (!autoCheck) return;

    fetchNowPlaying();
    fetchRecentTracks();

    const timer = window.setInterval(() => {
      fetchNowPlaying();
      fetchRecentTracks();
    }, 30_000);

    return () => window.clearInterval(timer);
  }, [autoCheck]);

  useEffect(() => {
    if (!realtimeTest) {
      setRealtimeStatus("停止中");
      return;
    }

    runRealtimeCheck();

    const timer = window.setInterval(() => {
      runRealtimeCheck();
    }, 15_000);

    return () => window.clearInterval(timer);
  }, [realtimeTest]);

  function clearRealtimeLogs() {
    setRealtimeLogs([]);
    localStorage.removeItem(REALTIME_LOG_STORAGE_KEY);
    setRealtimeStatus("検出済みログを削除しました。");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <section className="flex flex-col gap-3">
        <p className="text-sm font-medium text-red-700">Music Walk Map 検証用</p>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-gray-950">Last.fm Sandbox</h1>
            <p className="mt-2 text-sm text-gray-600">
              設定中のLast.fmユーザー名:{" "}
              <span className="font-semibold text-gray-900">{username ?? "未設定"}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className="rounded-md bg-gray-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              disabled={loading !== null}
              onClick={fetchRecentTracks}
            >
              最新の再生履歴を取得
            </button>
            <button
              className="rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
              disabled={loading !== null}
              onClick={fetchNowPlaying}
            >
              現在再生中を取得
            </button>
            <button
              className="rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-semibold text-gray-900"
              onClick={() => setAutoCheck((value) => !value)}
            >
              {autoCheck ? "自動チェック停止" : "30秒ごとに自動チェック"}
            </button>
            <button
              className="rounded-md border border-red-300 bg-red-50 px-4 py-2 text-sm font-semibold text-red-800"
              onClick={() => setRealtimeTest((value) => !value)}
            >
              {realtimeTest ? "リアルタイム記録停止" : "リアルタイム記録テスト開始"}
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-md border border-gray-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-gray-900">APIの状態</h2>
        <p className="mt-2 text-sm text-gray-700">{status}</p>
        {error ? (
          <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p className="font-semibold">{error.error}</p>
            {error.code ? <p className="mt-1">code: {error.code}</p> : null}
            {error.detail ? (
              <details className="mt-2">
                <summary className="cursor-pointer font-medium">エラー詳細</summary>
                <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">
                  {JSON.stringify(error.detail, null, 2)}
                </pre>
              </details>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="rounded-md border border-gray-200 bg-white p-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-lg font-semibold text-gray-950">リアルタイム記録テスト</h2>
            <p className="mt-1 text-sm text-gray-600">
              15秒ごとに now playing を確認し、検出時に現在地を取得して localStorage に保存します。
            </p>
          </div>
          <button
            className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-900"
            onClick={clearRealtimeLogs}
          >
            ログを削除
          </button>
        </div>
        <div className="mt-3 rounded-md bg-gray-50 p-3 text-sm text-gray-700">
          状態: <span className="font-semibold text-gray-950">{realtimeStatus}</span>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
          <div>
            <h2 className="text-lg font-semibold text-gray-950">検出済みログ</h2>
            <p className="mt-1 text-sm text-gray-600">
              now playing で保存した曲が recent tracks に後から入ったかを照合します。
            </p>
          </div>
          <p className="text-xs text-gray-500">保存件数: {realtimeLogs.length}</p>
        </div>
        {realtimeLogs.length === 0 ? (
          <div className="rounded-md border border-gray-200 bg-white p-4 text-sm text-gray-600">
            検出済みログはまだありません。
          </div>
        ) : (
          realtimeLogs.map((log) => (
            <RealtimeLogCard key={log.id} log={log} recentTracks={recent?.tracks ?? []} />
          ))
        )}
      </section>

      <section className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <div className="rounded-md border border-gray-200 bg-white p-4">
          <h2 className="text-lg font-semibold text-gray-950">現在再生中</h2>
          {!nowPlaying ? (
            <p className="mt-3 text-sm text-gray-600">未取得です。</p>
          ) : nowPlaying.isPlaying ? (
            <TrackSummary
              album={nowPlaying.album}
              artist={nowPlaying.artist}
              imageUrl={nowPlaying.imageUrl}
              name={nowPlaying.name}
              url={nowPlaying.url}
            />
          ) : (
            <p className="mt-3 text-sm text-gray-600">{nowPlaying.message}</p>
          )}
          {nowPlaying ? (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold text-gray-900">生JSON</summary>
              <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-gray-950 p-3 text-xs text-gray-50">
                {JSON.stringify(nowPlaying, null, 2)}
              </pre>
            </details>
          ) : null}
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-gray-950">最新再生履歴</h2>
            {recent ? (
              <p className="text-xs text-gray-500">取得時刻: {formatJapanDate(recent.fetchedAt)}</p>
            ) : null}
          </div>

          {tracksWithDelay.length === 0 ? (
            <div className="rounded-md border border-gray-200 bg-white p-4 text-sm text-gray-600">
              最新再生履歴は未取得です。
            </div>
          ) : (
            tracksWithDelay.map((track, index) => <TrackCard key={`${trackKey(track) ?? index}`} track={track} />)
          )}

          {recent ? (
            <details className="rounded-md border border-gray-200 bg-white p-4">
              <summary className="cursor-pointer text-sm font-semibold text-gray-900">recent tracks 生JSON</summary>
              <pre className="mt-3 max-h-96 overflow-auto rounded-md bg-gray-950 p-3 text-xs text-gray-50">
                {JSON.stringify(recent.raw, null, 2)}
              </pre>
            </details>
          ) : null}
        </div>
      </section>
    </main>
  );
}

function TrackSummary({
  album,
  artist,
  imageUrl,
  name,
  url,
}: {
  album: string;
  artist: string;
  imageUrl: string | null;
  name: string;
  url: string | null;
}) {
  return (
    <div className="mt-3 flex gap-3">
      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md bg-gray-100">
        {imageUrl ? <img alt="" className="h-full w-full object-cover" src={imageUrl} /> : null}
      </div>
      <div className="min-w-0">
        <p className="truncate text-base font-semibold text-gray-950">{name}</p>
        <p className="truncate text-sm text-gray-700">{artist}</p>
        <p className="truncate text-sm text-gray-500">{album || "アルバム情報なし"}</p>
        {url ? (
          <a className="mt-2 inline-block text-sm font-medium text-red-700 underline" href={url} rel="noreferrer" target="_blank">
            Last.fmで開く
          </a>
        ) : null}
      </div>
    </div>
  );
}

function TrackCard({ track }: { track: TrackWithDelay }) {
  return (
    <article className="rounded-md border border-gray-200 bg-white p-4">
      <div className="flex flex-col gap-4 md:flex-row">
        <div className="flex min-w-0 flex-1 gap-3">
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md bg-gray-100">
            {track.imageUrl ? <img alt="" className="h-full w-full object-cover" src={track.imageUrl} /> : null}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-base font-semibold text-gray-950">{track.name}</h3>
              {track.nowPlaying ? (
                <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                  now playing
                </span>
              ) : null}
            </div>
            <p className="truncate text-sm text-gray-700">{track.artist}</p>
            <p className="truncate text-sm text-gray-500">{track.album || "アルバム情報なし"}</p>
            {track.url ? (
              <a className="mt-2 inline-block text-sm font-medium text-red-700 underline" href={track.url} rel="noreferrer" target="_blank">
                Last.fm URL
              </a>
            ) : null}
          </div>
        </div>

        <dl className="grid flex-1 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <Info label="date.uts" value={track.playedAtUts ?? "-"} />
          <Info
            label="日本時間"
            value={track.playedAtUts ? formatJapanDate(Number(track.playedAtUts)) : "-"}
          />
          <Info label="fetched_at" value={formatJapanDate(track.fetchedAt)} />
          <Info label="first_seen_at" value={formatJapanDate(track.firstSeenAt)} />
          <Info label="first_seen - date.uts" value={durationText(track.delaySeconds)} />
          <Info label="track mbid" value={track.trackMbid ?? "-"} />
          <Info label="artist mbid" value={track.artistMbid ?? "-"} />
          <Info label="album mbid" value={track.albumMbid ?? "-"} />
        </dl>
      </div>
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">このtrackの生JSON</summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-gray-950 p-3 text-xs text-gray-50">
          {JSON.stringify(track.raw, null, 2)}
        </pre>
      </details>
    </article>
  );
}

function RealtimeLogCard({ log, recentTracks }: { log: RealtimeLog; recentTracks: Track[] }) {
  const matchedTrack = findScrobbleMatch(log, recentTracks);

  return (
    <article className="rounded-md border border-gray-200 bg-white p-4">
      <div className="flex flex-col gap-4 md:flex-row">
        <div className="flex min-w-0 flex-1 gap-3">
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md bg-gray-100">
            {log.image_url ? <img alt="" className="h-full w-full object-cover" src={log.image_url} /> : null}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-base font-semibold text-gray-950">{log.track_name}</h3>
              <span
                className={
                  matchedTrack
                    ? "rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700"
                    : "rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-semibold text-yellow-800"
                }
              >
                {matchedTrack ? "recent tracksで確認済み" : "recent tracks未確認"}
              </span>
            </div>
            <p className="truncate text-sm text-gray-700">{log.artist_name}</p>
            <p className="truncate text-sm text-gray-500">{log.album_name || "アルバム情報なし"}</p>
            {log.lastfm_url ? (
              <a className="mt-2 inline-block text-sm font-medium text-red-700 underline" href={log.lastfm_url} rel="noreferrer" target="_blank">
                Last.fm URL
              </a>
            ) : null}
          </div>
        </div>

        <dl className="grid flex-1 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          <Info label="detected_at" value={formatJapanDate(log.detected_at)} />
          <Info label="lat" value={String(log.lat)} />
          <Info label="lng" value={String(log.lng)} />
          <Info label="scrobble date.uts" value={matchedTrack?.playedAtUts ?? "-"} />
          <Info
            label="scrobble 日本時間"
            value={matchedTrack?.playedAtUts ? formatJapanDate(Number(matchedTrack.playedAtUts)) : "-"}
          />
          <Info
            label="scrobble 反映差分"
            value={
              matchedTrack?.playedAtUts
                ? durationText(
                    (new Date(log.detected_at).getTime() - Number(matchedTrack.playedAtUts) * 1000) / 1000,
                  )
                : "-"
            }
          />
        </dl>
      </div>
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">保存データ</summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded-md bg-gray-950 p-3 text-xs text-gray-50">
          {JSON.stringify(log, null, 2)}
        </pre>
      </details>
    </article>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md bg-gray-50 p-2">
      <dt className="text-xs font-semibold text-gray-500">{label}</dt>
      <dd className="mt-1 break-words text-gray-900">{value}</dd>
    </div>
  );
}
