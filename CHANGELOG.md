# Changelog

Notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). This file was started on 2026-10-31; for anything earlier,
see the [commit history](https://github.com/mrzroot/universal-video-downloader/commits).

## [Unreleased]

### Fixed
- Popup no longer inserts video URLs, titles, format or size as HTML, so a crafted link cannot inject markup.
- Downloads keep the real file type (.webm, .m3u8, .mp3, .m4a, ...) instead of always ending in .mp4.
- The list of found videos survives the background service worker going to sleep (kept in `chrome.storage.session`).
- Added `node --test` tests for these fixes.

### Changed
- README rewritten: banner, plain-language introduction, quick start and contributing sections.
- Added issue templates and this changelog.
