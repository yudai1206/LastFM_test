# Last.fm Sandbox

卒論用アプリ「Music Walk Map」に Last.fm を組み込めるか検証するための Next.js ミニアプリです。

主な確認対象は、Spotify で再生した曲が Last.fm にどれくらいの遅延で反映されるか、Last.fm API から現在再生中の曲を取得できるかです。DB、認証、地図表示、Supabase 連携は含めていません。

追加で、Last.fm の now playing をリアルタイム音楽検出に使えるか確認するため、ブラウザの Geolocation API と localStorage だけを使った記録テスト機能を含めています。

## Last.fm API Key の取得方法

1. Last.fm アカウントにログインします。
2. [Last.fm API account page](https://www.last.fm/api/account/create) を開きます。
3. アプリケーション名などを入力して API Key を発行します。
4. 発行された API Key を `.env.local` の `LASTFM_API_KEY` に設定します。

## 環境変数

プロジェクト直下に `.env.local` を作成してください。

```env
LASTFM_USERNAME=your_lastfm_username
LASTFM_API_KEY=your_lastfm_api_key
```

API Key は Next.js の API Route だけで使用し、フロントエンドには直接出しません。

## 起動コマンド

```bash
npm install
npm run dev
```

ブラウザで `http://localhost:3000` を開きます。

## 実装している API Route

- `GET /api/lastfm/recent-tracks`
  - `user.getrecenttracks`
  - `limit=20`
  - `extended=1`
  - 曲名、アーティスト名、アルバム名、再生日時、`date.uts`、Last.fm URL、各 mbid、画像 URL、now playing 判定、生 JSON を返します。

- `GET /api/lastfm/now-playing`
  - `user.getrecenttracks`
  - `limit=1`
  - `@attr.nowplaying === "true"` の場合だけ `isPlaying: true` を返します。

## 検証手順

1. Last.fm と Spotify を連携します。
2. Spotify で曲を再生します。
3. `現在再生中を取得` ボタンで now playing が取れるか確認します。
4. `最新の再生履歴を取得` ボタンで recent tracks に何分遅れで出るか確認します。
5. 必要に応じて `30秒ごとに自動チェック` を使い、反映タイミングを継続観察します。
6. `リアルタイム記録テスト開始` を押し、15秒ごとの now playing 検出と位置情報保存を確認します。
7. 検出済みログの曲が recent tracks に後から入るか確認します。
8. ListenBrainz の検証結果と比較します。

## リアルタイム記録テスト

`リアルタイム記録テスト開始` を押すと、15秒ごとに `/api/lastfm/now-playing` と `/api/lastfm/recent-tracks` を取得します。

now playing の曲を検出した場合、ブラウザの Geolocation API で現在地を取得し、localStorage に以下を保存します。

- `track_name`
- `artist_name`
- `album_name`
- `image_url`
- `lastfm_url`
- `detected_at`
- `lat`
- `lng`

同じ曲が連続して検出された場合は重複保存しません。検出済みログでは、保存した曲が recent tracks に入ったかを照合して表示します。

位置情報の取得にはブラウザの許可が必要です。許可されない場合、now playing は検出できても位置情報つきログとしては保存しません。

## 遅延測定

recent tracks の各 track について、以下を表示します。

- Last.fm 上の再生時刻 `date.uts`
- 日本時間に変換した再生日時
- アプリが取得した時刻 `fetched_at`
- その track を初めて検出した時刻 `first_seen_at`
- `first_seen_at - date.uts` の差分
- 差分の秒表示、分表示

`first_seen_at` は localStorage に保存します。同じ track を再取得しても、初回に見つけた時刻を保持します。識別キーは `date.uts + track name + artist name` を基本にしています。

now playing の曲は `date.uts` が存在しない場合があるため、遅延計算は行わず画面が落ちないようにしています。

## 卒論アプリでの判断基準

- now playing が安定して取れるなら、リアルタイム記録候補として扱う。
- recent tracks だけ安定して取れるなら、履歴照合用として扱う。
- 遅延が大きい場合は、GPS ログとの時刻結合が必要。
- now playing 取得と位置情報取得の組み合わせが安定しない場合は、Supabase へ直接リアルタイム保存する前に再検証する。

## エラーハンドリング

画面上に以下を表示します。

- 環境変数未設定
- API Key 未設定
- Last.fm API Key が無効
- Last.fm ユーザー名が間違っている
- レート制限
- Last.fm API が JSON 以外を返した場合
- ネットワークエラー
