# Frame by Frame / 一帧一帧

A mobile-first watch room for Mayank (English) and Siyue (Simplified Chinese). Pick a profile on the first screen to connect to the same room. A reload in the same tab keeps that profile, and the profile button returns to the picker.

Play, pause, and seek are shared over a live stream, with polling as a fallback. The player checks the current room timestamp after a connection drop or when a viewer returns to the tab. Reactions are saved at the movie position where they were sent. They appear across the viewport as the other viewer reaches that timestamp and can replay when a viewer rewinds through it. Chat stays below the player on phones and beside it on wider screens.

## Start the preview

Run `npm start` with Node.js 22.13 or later. The server listens on port 3000 by default and includes a silent demo clip. Unconfigured local runs store the shared room in SQLite under `.watch-data/`.

This room assumes a private deployment. The profile picker identifies the viewer inside the app. Restrict access to the whole site, including `/api/watch`, to Mayank and Siyue at the hosting layer before sharing it across accounts.

## Configure Supabase

1. Create a Supabase project and run [supabase.sql](supabase.sql) in its SQL Editor. Skip this step if the table is already set up.
2. Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in the server's environment. For local development, use a private `.env` file based on [.env.example](.env.example). Use the hosting platform's secret store for a deployment.
3. Restart the server. The configured deployment stores the shared room in Supabase.

The connected Supabase preview uses the `watch-room-store` Edge Function and a server-only `SUPABASE_ROOM_TOKEN`. For that deployment, set `SUPABASE_URL` and `SUPABASE_ROOM_TOKEN` in the server environment. The function accepts that one credential and limits its database requests to the shared watch room.

## Configure the movie in Cloudflare R2

1. Upload the movie to R2 with the `video/mp4` content type.
2. Set `WATCH_MOVIE_URL` to its direct HTTPS URL and `WATCH_MOVIE_TITLE` to the title, then restart the server. Use a presigned GET URL for a private object or a custom-domain URL for a public object. A new object URL path starts a new playback timeline and reaction history.
3. For iPhone playback, use an H.264 MP4 with AAC audio and byte-range support. If Safari asks for a tap, Play starts the movie at the shared timestamp.
4. For the current R2 copy of *The Coffee Table* (2022), set `WATCH_MOVIE_CHINESE_SUBTITLES=coffee-table-r2`. Siyue starts with the Simplified Chinese track enabled and can toggle it with **CC**. This track aligns the [provided Subtitle Cat file](https://www.subtitlecat.com/subs/1165/The%20Coffee%20Table%20(2022)-zh-CN.srt) to the R2 copy. Use `coffee-table` for the original subtitle timing.
