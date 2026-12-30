# Map Data

## Strong-motion Monitor - 24H (Earthquake Map)

The operator at https://eqdata.sakura.ne.jp/kyoshin/ credits NIED as the
observation image source. QuakeWatch displays NIED observation image colors
on its own integrated map together with separately received earthquake reports
and predicted P/S circles. No third-party monitor page is embedded or parsed.
Image colors are not exact numeric measurements or proof of an earthquake.

## Wolfx Open API

Wolfx is an unofficial data provider. QuakeWatch consumes its JMA EEW channel
for end-user display and notifications. The parser was checked against the
Open API documentation updated 2026-12-24 and WebSocket documentation updated
2026-12-27, including level-method compatibility values and regional PLUM fields.
Documentation: https://wolfx.jp/docs/open-api/
WebSocket: https://wolfx.jp/docs/websocket/
Terms: https://wolfx.jp/legal/terms/
The terms updated 2026-12-27 let clients that connect directly to Wolfx be given
to other people without individual permission if they name Wolfx Project as the
source. Running a server that redistributes the data needs prior permission.

## Lucide Settings Icon

The settings-2 icon is from https://lucide.dev/ (ISC License).
Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.
THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## Optional Cloud Speech: tts.quest / VOICEVOX

The opt-in cloud voice adapter uses the unofficial tts.quest service, not an
official VOICEVOX-hosted API. Text and speaker ID are sent only after consent.
The app displays the returned VOICEVOX speaker credit; generated audio is not
bundled or cached. Users must follow each voice library's terms.
Service documentation: https://voicevox.su-shiki.com/su-shikiapis/ttsquest/
API documentation: https://github.com/ts-klassen/ttsQuestV3Voicevox
VOICEVOX and voice library terms: https://voicevox.hiroshiba.jp/

## Central Weather Administration (Taiwan) RSS Headlines

The optional Taiwan panel uses the official CWA warning/advisory RSS:
https://www.cwa.gov.tw/rss/Data/cwa_warning.xml
RSS conditions: https://www.cwa.gov.tw/V8/C/S/eservice/rss.html
This personal, noncommercial reader shows original earthquake headlines with
source attribution and links back to CWA. It does not extract or derive quake
parameters, intensity scales, forecasts, maps, audio, or alerts from the RSS.
The relay preserves the original RSS bytes. No RSS snapshot is bundled.

## Natural Earth

The clipped basemap comes from Natural Earth 1:10m administrative country data.
Natural Earth data is public domain: https://www.naturalearthdata.com/about/terms-of-use/
The data source and its SHA-256 are recorded in data/basemap.geojson.
This is a small-scale outline, not a survey-grade map or a statement on borders.

## KyoshinEewViewerIngen Observation Point Metadata

The image-pixel correspondence is derived from ShindoObsPoints.mpk.lz4 in
https://github.com/ingen084/KyoshinEewViewerIngen
The pinned source URL and SHA-256 are recorded in data/monitor-points.json.
These community-maintained mappings are NOT an official NIED station feed.
The app matches station codes and geographic coordinates against its NIED
station catalog, rejects relocated/ambiguous mappings, and does not infer values
or earthquake detections from colors. Image colors are reproduced for display only.

MIT License

Copyright (c) 2019 ingen084

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## NIED Monitor Images

The local relay retrieves NIED images without modifying the source bytes.
Displaying image colors on another map is based on the user's stated permission.
That permission must cover image reuse/remapping before publication; it is not
conferred by the MIT metadata license or the J-SHIS API terms.
https://www.kyoshin.bosai.go.jp/ja/about_kmoni/

## QuakeWatch Generated Chime

audio/eew-chime.wav is generated by scripts/generate-eew-chime.mjs.
It uses synthesized oscillations and echoes with no recorded sound samples.
The generator is included in this repository to reproduce the asset.
Version 15.0.71 uses a dissonant upward arpeggio, a semitone rise between
strikes, and a short electric-piano-like transient. The timbre and timing
are synthesized for QuakeWatch; it is not the official NHK sound asset.
Version 15.0.73 corrects the register and voicing against figure 1 in
Shiozaki and Shiina, JCSS 2022 P1-038, and uses synthesized decaying string
partials instead of the previous FM transient. No source audio is sampled.
Score reference: https://jcss.gr.jp/meetings/jcss2022/proceedings/pdf/JCSS2022_P1-038.pdf
Version 15.0.74 removes nonlinear saturation after chord mixing, reduces upper
partials and output peak level, and resynthesizes at 44.1 kHz. Timing is shortened
to 1.92 seconds without shifting the played pitches.
Version 15.0.75 uses the user-provided nc354471 WAV only as an analysis reference
for note spacing, attack, and decay. Two ascending arpeggios are synthesized with
65 ms note spacing and 350 ms chord spacing, at 48 kHz. No bytes or recorded
samples from that WAV are included in the public asset or repository.
Version 15.0.76 repeats the 1.6-second cycle exactly twice and adds quiet stereo
early reflections around a centered direct signal. The final pause is preserved
for the speech handoff. Mixing remains linear, including when downmixed to mono.
Version 15.0.77 raises the generated PCM peak from 0.62 to 0.78 and file playback
gain from 0.14 to 0.20, retaining linear mixing and the existing attack/release.

## User-Supplied Alarm Sound (nc239566)

The user supplied an MP3 identified by nc239566 and requested it as the alarm.
The unmodified file is used only in a separate local work copy as
audio/eew-alarm.mp3 (42,688 bytes). It is not part of this public repository,
Pages build, or Service Worker cache. The public app uses a generated tone.
SHA-256: 1d86344aba88a522aa6ffe9ff54a846e6df5b2b4bf2f5620c18321e879a41363
The author, source URL, license, and redistribution conditions are not verified.
No license or attribution requirement is inferred from the filename. The map
metadata MIT license above does not cover this audio. Verify the audio's terms
before redistributing the asset. The MP3 has not been uploaded with this release.


## Distant earthquake and tsunami information (v15.0.87)

Distant earthquake bulletins originate from JMA's public earthquake JSON feed.
Tsunami forecast/warning snapshots originate from JMA and are delivered through
Wolfx: https://wolfx.jp/docs/open-api/ and https://wolfx.jp/docs/websocket .
The client checks the provider's trust deadline locally, preserves qualitative
forecast height and arrival wording, and distinguishes loss of verification
from official clearance. Forecast values are not observed tsunami heights.
Source links and issue times are displayed in the application.


## Tsunami forecast coastlines (v15.0.88)

Source: Japan Meteorological Agency, tsunami forecast area coastline GeoJSON:
https://www.jma.go.jp/bosai/common/const/geojson/tsunami.json
Retrieved 2026-11-30. Stored without geometry edits as data/tsunami-coasts.geojson.
SHA-256: 1acde2b6c6a43843fe171781e8126a8db82ef2dd42a2187db66a3a708fab1dc3
Contains 66 MultiLineString features keyed by official tsunami area code.
The app applies its own severity colors to received JMA/Wolfx area codes; this
colored map is a QuakeWatch visualization, not a JMA-authored map or inundation estimate.
Terms: https://www.jma.go.jp/jma/kishou/info/coment.html
Area explanation: https://www.jma.go.jp/jma/kishou/know/jishin/joho/tsunami-yohoku.html


## Synthesized tsunami warning notification (v15.0.89)

The tsunami notification is synthesized with Web Audio sine oscillations at
640 and 1024 Hz, switching at 64 steps/second for four seconds. It references
EWBS timbre; no broadcaster's recording or sampled audio is included. It is
not a complete official receiver-activation signal and encodes no area or date.
Technical reference: Institute of Electronics, Information and Communication
Engineers, Knowledge Base, https://www.ieice-hbkb.org/files/05/05gun_08hen_02.pdf
Background: JMA https://www.jma.go.jp/jma/kishou/know/faq/faq26.html
Automatic playback uses current trusted warning areas from the existing Wolfx
snapshot with client-side expiry, freshness and duplicate guards.
