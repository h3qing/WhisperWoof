# Changelog

All notable changes to WhisperWoof will be documented in this file.
WhisperWoof is a fork of OpenWhispr — see below for inherited changes.

## [Unreleased]

### Changed
- **Smart Cleanup now recommends Gemma 4 E4B instead of Qwen3.5 2B.** On real Chinese–English dictations, Qwen3.5 2B sometimes translated English words into Chinese, sometimes changing the meaning, even though the cleanup prompt forbids it. Gemma 4 E4B never did, and it stayed closer to what was said. It's about as quick (about 0.4 s per dictation on Apple Silicon) and uses about the same memory while running, but it's a bigger one-time download: 4.6 GB instead of 1.3 GB. New setups download Gemma, and it's the model marked "Recommended" in Settings. If you already use Qwen3.5 2B, nothing changes until you pick Gemma 4 E4B yourself. Measurements: `eval/real-dictation/RESULTS.md`.

## [2.8.7] - 2026-12-28 - Your Mac sleeps again, and WhisperWoof rests when you do

### Fixed
- **Your Mac can go to sleep by itself again.** After a dictation with sound cues on, WhisperWoof kept the speaker open for as long as it ran, and macOS doesn't idle-sleep while something holds the speaker. It now lets go about half a second after each cue.
- **WhisperWoof uses much less power while you're not using it.** The agent window is loaded hidden at launch, and its microphone icon pulsed the whole time, about 7% of a CPU core all day even if you never opened it. The icon now stays still while the agent waits.
- **The live dictation server rests while nobody is dictating.** It checked for work every 2 ms around the clock; it now checks every 30 ms until a dictation connects, and every 2 ms during one.

## [2.8.6] - 2026-12-26 - Retry dictation and measure delivery

### Fixed
- Dictation waits for the paste, copy or note operation before announcing success. If paste fails, click Retry to paste at the current cursor or Copy to keep the text. Neither action repeats transcription or adds another history entry.
- On macOS, native dictation pastes can use the shorter streaming delay when the target keeps focus. Retry rechecks Accessibility permission immediately.
- Latency measurements separate recognition, optional cleanup and delivery. The benchmark reports median and p95 for confirmed paste commands and counts how many exceed 500 ms. It excludes failed attempts, other destinations and legacy timings.

### Recording and privacy
- Turning off Data Retention now keeps new dictations out of both histories, search and the locked inbox. You can still paste, copy or save a note on purpose.
- Cancelled dictations no longer paste late results into your next recording.
- Cloud meetings save the final words to the original note. If saving fails, the app keeps the audio for recovery.
- Switching notes flushes pending edits. Quitting waits for saves and asks before discarding unconfirmed edits.

### Release checks
- Publishing requires tests, type checking and a renderer build on the same revision. The macOS ZIP is unpacked and checked for signature, version, assets, local engines and database access before upload.

## [2.8.5] - 2026-12-26 - Reliable dictation and note saves

### Fixed
- Turning off Data Retention keeps new dictations out of both histories, search and the locked inbox. You can still paste, copy or deliberately save a note.
- Cancelling a dictation discards its result, including cloud streaming results. Starting another recording immediately keeps its audio and text together.
- Cloud meetings save the final words to the original note before releasing the audio buffer. A failed save keeps the audio available for recovery.
- Switching notes or leaving the editor flushes pending edits. Failed drafts can be retried. Quitting waits for pending saves and asks before discarding unconfirmed edits.

## [2.8.4] - 2026-12-03 - Recording keeps going when macOS blocks system audio

### Fixed
- **Recording no longer dies silently when macOS blocks system audio.** Clicking the mic in a note (or starting a meeting) showed "recording" for half a second and then went back with no message when system audio could not start, for example after reinstalling an unsigned build reset the Screen & System Audio Recording permission. Now the recording keeps going with your microphone, and a message says what is missing and where to allow it in System Settings. If neither the mic nor system audio can start, you get the reason instead of nothing. (#159)
- **Start failures are shown, not swallowed.** A meeting prompt's Start that can't create a note, expires, or isn't picked up by the window; a second start while a recording is already running; a preferred mic falling back to the system default; a mid-recording connection or system-audio helper failure; and a dictation error in the agent panel (which used to say only "Transcription failed") all show a visible message. (#159)

## [2.8.3] - 2026-12-01 - Meeting notes work again, and your preferred mic falls back when unplugged

### Fixed
- **Generate Notes works in a packaged install.** Releases since 2.8.0 shipped without the on-device llama-server binary, so clicking Generate Notes after a meeting showed "llama-server binary not found." The download now picks a llama.cpp build that actually has the macOS binary, the release job fails if it is missing, and the error message tells you to use a cloud provider or reinstall. (#158)
- **Dictation works when your picked mic is unplugged.** The mic chosen in Settings is now your *preferred* microphone. When it's plugged in, WhisperWoof records from it (it's found by name too if macOS gives it a new id). When it isn't, WhisperWoof records from the system default instead of failing, and Mando says so once. Plug it back in and the next recording uses it again. Meeting recordings follow the same rule. (#155)
- **macOS releases build on the current GitHub runner.** The release workflow used a retired macos-14 image, so a 2.8.2 release never shipped. It now uses macos-latest, the same runner as CI. (#157)

### Added
- **Cardputer inbox, off by default.** With Settings > WhisperWoof > Cardputer recordings turned on, WhisperWoof finds the Cardputer Assistant's recordings in `~/CardputerNotes/recordings`, transcribes them on this Mac and writes the transcript next to the audio.
- **Background reasoning steps aside for dictation.** Background work can share the bundled local model without slowing dictation down: it waits until dictation has been idle for a while and yields as soon as you dictate.
- **The local transcriber can take recorded audio, not just live audio**, with its own time zero and silence gate, groundwork for the Cardputer inbox.

## [2.8.1] - 2026-10-13 — Start on the meeting prompt works while WhisperWoof is locked

### Fixed
- **Start on the meeting prompt records the meeting, even while WhisperWoof is locked.** With encryption on, WhisperWoof locks when your Mac sleeps, and dictation keeps working, so it's easy to be locked for days without noticing. A meeting prompt's Start then did nothing at all: no note, no recording, no transcript, and nothing saying so. Now Start asks for Touch ID right away and the meeting starts recording. Without Touch ID you get the unlock screen, and the meeting starts once you unlock within 5 minutes. Cancelling Touch ID means "not now": nothing starts later by surprise.
- **The meeting still opens after unlocking.** Unlocking reloads the WhisperWoof window, and a meeting started right then used to vanish with it, leaving an empty note and meeting prompts switched off until a restart. Main now holds on to the meeting until the reloaded window takes it.
- **No meeting prompt every few seconds while it waits for you to unlock**, and a meeting that couldn't start no longer turns meeting prompts off for the rest of the session.
- **Auto-start never asks to unlock by itself.** While locked, it shows the prompt instead.

## [2.8.0] - 2026-09-30 — Mando says it in the panel, no more pop-up box

### Changed
- **Mando tells you things in the panel, not in a pop-up box.** Tips, learned words, "Always change X to Y?", errors and "Saved as note" used to open an old-style box above the dictation panel: it covered a big part of the screen, caught every click around it for up to 15 seconds, and turned the panel see-through. Now Mando says them in the panel's own capsule, one at a time and never during a dictation, for 3.5–8 seconds (point at one to keep it). Only the capsule itself catches clicks. The "one language per recording" tip is down to two short lines, and the "Text polished" pop-up is gone.
- **Setup warnings don't vanish unseen.** "Hotkey unavailable" and "Accessibility access needed" now bring the overlay up (with auto-hide on they used to run out while it was hidden), and a message never counts down while the overlay is hidden.

## [2.7.0] - 2026-09-28 — Live typing by default, and a full security review

### Changed
- **Live typing is the default.** Words now appear while you speak, from the first dictation; "After you finish" is still one click away in Settings → Transcription. Live typing needs its own small streaming model (X-ASR 中英, 134 MB), so WhisperWoof now downloads it in the background when it's missing (once per launch, and never alongside another download: if you start a download yourself, it takes over the same model or replaces the background one). Until it's ready, the live panel says "Getting live typing ready" and your text appears when you let go. Anyone who already chose "After you finish" keeps it.

### Security
A full red-team review of the app (details: `docs/security/red-team-2026-09-27.md`).
- **Passwords from your password manager no longer end up in clipboard history.** After a dictation, WhisperWoof put your earlier clipboard back, but as plain text: a copied password lost its "private" mark, and the next clipboard check saved it. A password manager's copy is now never put back, and nothing WhisperWoof restores is recorded again.
- **Password managers are respected on Windows and Linux too** (KeePass, Bitwarden, 1Password, KeePassXC), and on macOS a few older markers are now recognized as well.
- **Secrets aren't kept, whatever app you copy them from.** API keys and tokens, private keys, 12–24-word recovery phrases, card numbers and password-like words are skipped, and nothing is kept while a password manager is in front.
- **Turning clipboard monitoring off stays off.** Before, it quietly came back on at every launch while Settings still said off.
- **Deleting really deletes.** Deleted clipboard items, entries and notes are erased from the database file and its search index, including what you deleted before this update. Deleting a dictation in History also deletes its transcript and recording.
- **Parakeet, live dictation and local meetings no longer open a port to your network.** The speech server they use listened on every network interface, and one crafted message could crash it (or worse). It's now built with a fix: it listens only on this Mac, refuses web pages, and checks every message.
- **Web pages can't use the app's local servers.** The local transcription and text-cleanup servers now need a secret that changes every launch.
- **Only WhisperWoof's own window can talk to WhisperWoof.** A page that somehow ended up in one of its windows used to get the same access as the app. Links open in your browser only when they're web or mail links.
- **Other programs can't borrow WhisperWoof's permissions** by running its binary as a script engine or with a debugger, and release builds have no developer tools.
- **Password fields and terminals are never read.** Learning from your edits after a dictation skipped nothing before; now it doesn't read password fields, terminals or password managers, doesn't learn from edits that contain a secret, and saves no copy of the field. Existing "style examples" (field text that was never used) are deleted.
- **Files and addresses are checked in main.** Transcribing a file only reads audio files, custom endpoints must use HTTPS (plain http only to this computer or your network), the notes folder is chosen only in the folder dialog, and downloads are HTTPS-only with checksums when GitHub provides them.
- **Logs, temp files and keys are private to you.** Debug logs keep lengths, not text; app files, logs and temp audio are readable only by your account; and the local speech and text servers (Whisper, Parakeet, SenseVoice, the text-cleanup model) and ffmpeg no longer receive your API keys.
- **The Telegram companion answers only chats you allow** (`TELEGRAM_ALLOWED_CHAT_IDS`).
- **Local builds no longer bundle the repo's `.env`**, which would have shipped a builder's API keys to everyone.
- **Words in images leave secrets out.** With Words in images on, a screenshot of an API key, token, private key, card number, recovery phrase or password-like word used to make it searchable text. Those are now kept as •••••, including in words read before this update; the image itself stays in your history. The text reader also no longer receives your API keys, and turning Words in images off erases the words from the database file right away.

### Fixed
- **No more "�" in Chinese dictation.** Whisper spells the full-width ，？！：； as three separate bytes and Whisper Turbo sometimes drops one, so a sentence came out as "方便查询�看这个数据". Where a mark broke between two words in Chinese text, WhisperWoof now puts the comma back ("方便查询，看这个数据"); anywhere else the broken character is removed. The same repair runs on SenseVoice / X-ASR results and on the local cleanup model's output. Separately, whisper-server's and llama-server's replies were decoded piece by piece as they arrived, which could also split a Chinese character; they're now decoded once, whole.
- **An accidental press types nothing.** Holding the key with nobody talking could still type odd characters: one key click or bump counted as speech, and Whisper answers silence with things like "…", "[BLANK_AUDIO]", "字幕由Amara.org社区提供" or "Thanks for watching!". Now a recording needs at least two voice-like moments (about 0.2 s) before it's transcribed, and a transcript that is only punctuation or symbols, only tags like [Music] or (音乐), or one of those subtitle credit lines (or a video outro, when there was barely any voice) is dropped. Instead of typing, Mando tilts his head with a "?" and the live panel says "Didn't hear anything, so nothing was typed." (没听到声音，这次就不打字啦。). The "No Audio Detected" toast now only shows with the dot and compact indicators, which have no Mando.

## [2.6.0] - 2026-09-28 — Meetings in the sidebar

### Added
- **Meetings has its own place in the sidebar.** Your recorded meetings used to open only from a meeting notification, search or the recording pill. Meetings now sits under Notes: "New meeting" starts recording right away, today's calendar events that haven't ended are listed on top with a Record button each (the note gets the event's name), and meetings are listed under a divider per day. The folder capsule above the list switches to your other folders (Personal, where uploaded audio lands by default, and your own), and renaming, deleting and new folders are in it too. To move a note, use its menu's Move to folder; dragging it onto a folder went with the folder list.

### Fixed
- **A meeting that's under way shows up.** Upcoming meetings on Home listed only meetings that hadn't started, so the one happening now never got its "Now" badge. Meetings that started today and haven't ended are listed now, on Home and in Coming up today (where they can be recorded); an event running for days isn't.
- **A meeting reminder that comes due during a meeting no longer spins.** The reminder was put off and retried at once, about 800 times a second, until the meeting started. It's now skipped for that event.

## [2.5.0] - 2026-09-28 — Meetings, transcribed on your Mac

### Added
- **Meetings are transcribed on your Mac.** Once the SenseVoice speech model is downloaded (the same one dictation can use), recording a meeting no longer needs OpenAI or an internet connection: your mic and the other side's audio are transcribed on this Mac, two minutes at a time, and nothing leaves it. The transcript is saved into the meeting's note as it goes, so a crash loses at most the last few minutes, and their audio is kept for recovery. Lines appear every two minutes rather than word by word; when you stop, or quit WhisperWoof mid-meeting, the last part takes a few seconds. On a 10-minute test recording of two people talking in Chinese and English, with overlapping speech and some background noise, about 16 words in 100 (characters, for Chinese) differed from another meeting transcriber's transcript, and on an M5 Pro transcribing ran about 30 times faster than the meeting itself. Without SenseVoice, meetings use OpenAI as before.
- **A heads-up that Whisper hears one language per recording.** In Auto-detect, Whisper picks the language from the first 30 seconds and transcribes the whole recording in it. A few English words inside Chinese are fine, but if you start in Chinese and then switch to a long stretch of English, the Chinese part can come out translated into English. WhisperWoof doesn't fix this for you yet. A real fix means running the model several extra times on every dictation. Instead, it now tells you once, after your first dictation in Chinese, Japanese or Korean. The same note appears under Transcription language in Settings and on Upload audio, where a long recording in several languages gets one language for the whole file.

### Changed
- **Whisper Turbo and Qwen3.5 2B are the recommended models.** They're the most stable pair in daily Chinese + English dictation, so they're now the only on-device models marked Recommended: Whisper Turbo for speech-to-text, Qwen3.5 2B for cleanup. New users already start on Turbo, and onboarding offers the 2B for cleanup. Before, the pickers recommended Base, the English-only Distil models, Parakeet and Qwen3.5 9B instead. When WhisperWoof chooses a cleanup model for you (switching to local mode, or to another model family), it now picks the recommended one if you've downloaded it, instead of the first one in the list.

### Fixed
- **Parakeet and SenseVoice servers no longer start on a port that's taken.** The check for a free port missed a sherpa-onnx server already listening on it (they listen on every network interface), so a second one could start on the same port and die. It now checks both ways.
- **Debug logs no longer contain what was said in meetings.** With debug logging on, each meeting line was written to the plaintext log file, even with encryption on.
- **A note shows only its own recording.** After recording into one note, opening another note showed the first note's transcript as its own, and AI actions ran on it.
- **Leaving Notes no longer cuts a recording off.** Switching to another view used to stop the mic and lose the transcript while the transcription kept running in the background with no way to stop it. Recordings now keep going in any view, the recording pill shows them and can stop them, and the transcript is saved to the note that was open when you started. If the WhisperWoof window crashes or reloads, the recording stops instead of running on unseen. A recording transcribed on this Mac still saves its transcript to the note; one transcribed by OpenAI keeps its audio on disk for a day. (Closing the window only hides it, and the recording keeps going.)

## [2.4.0] - 2026-09-27 — ⌘K searches everything, even the words in your images

### Added
- **⌘K searches everything.** One box finds what you said, wrote and copied: History (dictations, meetings, imported audio), Notes, meeting notes, copied text, images (by name, and by the words in them when Words in images is on) and kept files. Results come in groups, newest first, with the words around the match highlighted, so part of a Chinese sentence is found too. ↵ opens a result where it lives, or copies a clipboard item straight back (images as images); ⌘↵ shows it in Clipboard; "Show all" opens History or Clipboard with the same search. The sidebar's Search button opens the same box.
- **Commands start with a slash.** Typing `/` turns the box into the command bar you know: `/note`, `/project`, `/todo`, `/slack`, `/cal`, and the new `/paste` (text without a command used to be pasted at your cursor; now it searches).
- **Clipboard search finds screenshots by what they say.** Turn on **Words in images** in the Clipboard view and WhisperWoof reads the text in the images you copy, so searching "bottleneck" also finds the screenshot of the chat where someone wrote it. Chinese and English (and the other languages your Mac is set to) are read. A search result shows the words around the match, and **Look closer** shows everything read from an image with a **Copy text** button.
- **It asks first, and says what it means.** Nothing is read until you say yes to a short explanation: why (search), how (macOS's own text recognition, on this Mac: nothing is uploaded or downloaded), what it costs (your older images are read in the background, newest first, only while your Mac is plugged in), and what it means for privacy (the words are kept with your clipboard history, encrypted when encryption is on, so a screenshot of a password becomes searchable text too). Turning it off stops reading and deletes every word it read; your images stay.
- **You shouldn't notice it running.** One image at a time, at background priority. New copies are read a few seconds after you copy them; older ones in the background with a rest after each. It waits while you dictate (and while your words are transcribed and polished), while a meeting records, while your Mac is busy, hot or locked, and on battery it reads only new copies. A line under the search box says how far it's got and why it's waiting.

### Changed
- **Sharing the site shows Mando.** The link preview (Messages, Slack, X, Discord…) was a dark card of small text. It's now a sticker of Mando's head on caramel (the app icon's cream die-cut edge, faint paw prints behind), tilting his head to listen as sound waves reach him, next to the WhisperWoof name and "psst… he's listening." Messages plays it as a short silent loop (`og:video`, 3.2 s, 0.3 MB); everywhere else shows the still. Both pages of the site carry the preview now, not just the home page. The card is an HTML page (`website/social-preview.html`); `node scripts/build-social-preview.js` renders `social-preview.png` and `social-preview.mp4` from it with headless Chrome and ffmpeg.

### Fixed
- **History search finds part of a Chinese sentence.** It used SQLite's full-text index, which treats a whole Chinese sentence as one word, so searching "瓶颈" missed "现在真正的瓶颈". It now matches any part of the text, and quotes or dashes in a search can't break it.

### Security
- Image bytes go to the text reader through a pipe: an encrypted image is decrypted in memory, never written out, and the decrypted copy is wiped once it has been read. Only files inside WhisperWoof's own image folder are ever read. The reader is a small helper built into the app that makes no network requests.

## [2.3.3] - 2026-09-27 — Encryption without the freeze

### Fixed
- **Turning on encryption no longer freezes WhisperWoof.** With a lot of data (tens of thousands of clipboard images), the app froze for minutes: every file was encrypted on the app's main thread, and each one waited for the disk twice. It now runs in the background, about three times faster, with a progress bar you can close, and WhisperWoof keeps working meanwhile. Turning encryption off and making a new recovery phrase work the same way.
- **Touch ID is checked before anything is encrypted.** Setup asks for one touch when you click Turn on encryption. If Touch ID doesn't work, nothing is encrypted and your recovery phrase still holds, so you can try again or go on without Touch ID. Before, the check came at the very end.
- **The Touch ID prompt says it's from WhisperWoof, with Mando on it.** It was titled "macos-vault-helper" with a blank icon. It now reads "WhisperWoof is trying to…", shows WhisperWoof's icon, and says what the touch is for: checking Touch ID before encrypting, unlocking your history and notes, or confirming it's you.
- **A lock that comes while your data is being encrypted waits for it.** If your Mac sleeps part-way through, WhisperWoof locks as soon as encrypting finishes, instead of skipping the lock.
- **Encryption settings wait for a conversion to finish.** While your data is being encrypted or decrypted, changing your password or Touch ID asks you to try again when it's done. If a conversion stopped part-way, Try again finishes it before anything else can change. Anything you dictate or copy meanwhile is kept, including while turning encryption off.

## [2.3.2] - 2026-09-26 — Fn+T says what it does

### Fixed
- **The shortcut list in Settings says Fn+T copies to the clipboard.** It called Fn+T "Route to todo", but Fn+T puts the cleaned-up text on your clipboard instead of pasting it; there is no todo route. The same label is fixed in the keybinding list, and a test now fails if the list in Settings drifts from the real shortcuts again.

## [2.3.1] - 2026-09-26 — Your files stay yours

### Fixed
- **Deleting an imported recording no longer deletes your audio file.** An import remembers where your original file lives, and deleting the entry in Storage (selected entries, or "older than N days") also deleted that original from your disk. Deleting an entry now only removes files WhisperWoof made itself (clipboard images and their thumbnails in its own folder), never anything outside it.
- **The app only opens its own images.** Showing a clipboard image in History read whatever file path it was handed. It now reads only from WhisperWoof's image folder, and a saved entry can only point at files inside the app's own folders.
- **Settings export and import pick their file themselves.** WhisperWoof now shows its own Save and Open dialogs, limited to `.json`, instead of trusting a file path from the app window. Before, a compromised window could have overwritten any file (like `~/.zshrc`) or read any file back. Import also refuses JSON that isn't a WhisperWoof export, never echoes file content in its "Invalid JSON" error, and export writes only WhisperWoof's own settings fields.
- **Settings export includes your Memory when encryption is on.** Export used to skip the encrypted Memory and style examples, and import wrote them back as plain files next to the encrypted ones. Both now go through encryption, and imported words show up in Memory right away (before, the next Memory change could quietly drop them).
- **Plugins ask before they run anything.** Before a plugin's MCP server starts, a macOS dialog shows the exact command, and it runs only if you click Allow. That's once per command per session, and a Don't Allow sticks until you restart. Before, whatever command was in the plugins file just ran, whether it got there from the Plugins screen, a settings import, or a compromised window of the app. The built-in Todoist, TickTick, Notion, Calendar and Slack entries ask too: they start with `npx`, which runs whatever is published under that name. Setting up a plugin can now only set that plugin's own API-key variable, not things like `PATH`.
- **Meeting audio no longer piles up in your temp folder.** While you record a meeting, the audio is also written to WAV files on disk so a crash can't lose it, but those files were never deleted. Now they're removed as soon as the meeting ends normally. They're kept only when something went wrong (stopping failed, the transcript couldn't be saved, or the connection dropped for good), and leftovers are deleted after 24 hours.
- **The Audio Retention setting works.** Saved dictation audio was deleted after 30 days whatever you picked. Now 7, 14, 60 or 90 days means exactly that, and Disabled stops saving new recordings (audio you already have stays until you clear it). The cleanup also no longer runs at launch before your setting is known, so a 60- or 90-day choice isn't cut to 30.
- **Meeting transcription no longer stops after 25 minutes.** Long meetings switch to a fresh transcription session before OpenAI's 30-minute limit, but the old session was closed and never replaced, so everything after minute 25 stayed untranscribed. The new session now connects first and takes over without a gap, and the words spoken as the switch happens aren't lost. The full meeting transcript is shown when you stop, not only the part since the last switch. Sessions that meeting mode opens before you press record are switched on time too; they used to run into OpenAI's limit early because the clock only started at record.
- **Dropped meeting connections reconnect when you're signed in.** A lost meeting connection used to reconnect with your own OpenAI key, which signed-in users usually don't have, so it never recovered. It now gets a new session the same way the meeting started.
- **Locking and unlocking no longer log an error.** Each reload of the WhisperWoof window threw a harmless error in the downloaded app (it had no dev-server address to compare against). Encryption reloads the window on every lock and unlock, so it showed up often.
- **Turning encryption on or off no longer makes old recordings and notes look new.** Converting a file gave it today's date, so Audio Retention started counting again (a 7-day setting could keep a recording for two weeks) and the Notes list moved old notes to the top. Files now keep their original dates, including when you make a new recovery phrase.
- **A lock that waited for a meeting now always happens.** If WhisperWoof should have locked during a meeting (your Mac slept, say), it locks a minute after the meeting ends. When stopping or starting the meeting failed, it used to stay unlocked until you locked it yourself.
- **Stopping kept no text when OpenAI hung up at that moment.** If the connection closed while a meeting (or OpenAI live dictation) was saving its last words, the stop came back empty for that whole session. Its text is kept now.

### Security
- **The app window can no longer delete folders.** An unused `meeting-audio-cleanup` channel passed a path from the window straight to a recursive delete, so a compromised or buggy window could erase any folder you can write to. The channel is gone, and the meeting audio buffer now only deletes its own finished `meeting-audio-<id>` folders in the temp directory, never the meeting being recorded.

## [2.3.0] - 2026-09-25 — Encryption: your notes and recordings, locked

### Added
- **Encrypt everything WhisperWoof keeps about you.** Settings → Encryption turns it on. Your history (search still works), notes, recordings, clipboard images, Memory and meeting audio are then stored encrypted on this Mac. It unlocks with Touch ID or your password, and a 12-word recovery phrase opens your data on any Mac if you forget the password. There's no back door: if you lose both the password and the phrase, the data is gone, and the setup screen says so before you start. It's off until you turn it on.
- **Dictation keeps working while WhisperWoof is locked.** It locks when your Mac locks or sleeps (and, if you like, after you've been idle). Anything you dictate, save as a note (Fn+N, Fn+P) or copy as text while it's locked is sealed so nobody can read it, and joins your history, at the time you said it, when you unlock. (Images copied while it's locked aren't kept.)
- **Touch ID really holds the key.** It uses the Mac's Secure Enclave, so the key can't be read without your finger, even by someone who knows your Mac password. If you add a fingerprint, Touch ID turns off until you enter your password once.
- **Copy the recovery phrase in one click**, straight into your password manager. WhisperWoof keeps it out of clipboard history, marks it so clipboard managers skip it, and clears it from the clipboard after a minute.
- **Notes can stay readable by other apps.** Turn on "Keep notes readable by other apps" to keep them as plain Markdown for Obsidian or iCloud.
- **Home asks once.** A small card offers encryption. "I don't need encryption" hides it for good, and you can always turn it on later in Settings → Encryption.
- From Settings you can change your password, make a new recovery phrase (the old one stops working), lock right away, or turn encryption off again.

### Changed
- **Your recordings no longer pass through the temp folder.** Converting audio for speech-to-text now happens in memory.
- **The debug log leaves out what you said or typed** while encryption is on.
- **Resetting WhisperWoof asks you to turn off encryption first**, so encrypted notes in your notes folder can't become unreadable.

### Fixed
- **Passwords copied from a password manager really aren't captured now.** The clipboard history skips anything marked concealed or transient (1Password, Bitwarden and other password managers mark what they copy), as Settings already said it did.
- **Telegram notes that failed to import are tried again** instead of being marked done. With encryption on, imported notes are removed from the plain inbox file.

## [2.2.0] - 2026-09-25 — A clipboard you can actually use

### Added
- **Clipboard: text on one side, images on the other.** Each image shows a preview; "Look closer" opens it large. Search covers text and photo file names.
- **Images copy back as images.** Click any item to put it back on your clipboard: a screenshot or photo pastes into chats and documents as the picture, not as its file name. It moves to the top of its list instead of being saved twice.
- **Photos copied in Finder are kept as the photos.** Copying a photo file used to save only its name (and the Finder icon); now the photo itself is kept, up to 10 per copy and 50 MB each, HEIC included.
- **Other files are opt-in.** PDFs, documents, videos and other files keep only their name unless you turn on **Keep copied files**, which first explains that files are saved in full (up to 100 MB each) and count towards the space limit. Kept files paste back as files, show in Finder, and can be saved to Notes (as a link to a copy in `attachments/`).
- **Save to Notes.** Any item becomes a note in your notes folder. An image goes into `attachments/` and the note links to it, so it shows in Notes (and in Obsidian).
- **Pin, remove, clear.** Pinned items are never cleaned up. Remove one item from its row, or clear all text, all images, everything older than a week, or everything, after a confirmation that says how much goes.
- **You decide how much it keeps.** The Clipboard view says how many things are kept and how much space images and files take. Choose how long history is kept (forever, 90, 30 or 7 days) and how much space images and files may use (up to 2 GB, or no limit); past the limit the oldest go first. The default keeps all text and caps images at 1 GB.

### Fixed
- **Images in the Clipboard view had no preview**, and clicking one copied the text "[Image 1024×1024]": the view never recognised an image.
- **Deleted clipboard images stayed on disk.** Removing an image (from Clipboard or History) now deletes its file and preview too.
- **An image sitting on the clipboard was decoded twice a second** for as long as it stayed there. The monitor now compares the clipboard's raw bytes and only reads an image when it changes. Copying the same thing again no longer adds a duplicate.

## [2.1.1] - 2026-09-25 — Live typing and Parakeet actually ship

### Fixed
- **Live typing works in the downloaded app.** Every release since 1.16.0 was built without the sherpa-onnx speech servers: the release build downloaded them and then its cleanup step deleted them again, because the list of files to keep was compared as one long string. So the live preview could never start (the panel sat on "Start talking…"), and the Parakeet, SenseVoice and X-ASR models couldn't run either. Building from source was fine, which is why it went unnoticed. The servers are now kept, and the release build fails loudly if they're ever missing again.

## [2.1.0] - 2026-09-25 — Live typing as a one-line ticker

### Changed
- **Live typing is a one-line ticker.** Mando sits on the left with a small sign under him, your words run along one line to the right, and as you keep talking the line slides left and the oldest words fade off the edge (you've already read them). The panel is 360 × 72 instead of 420 × 112.
- **The sign under Mando says where your words go, then what's happening.** From the moment you press Fn+N, Fn+P or Fn+T it reads Note, Project or Copy (with its icon), then Checking… / Polishing…, then Pasted, Saved, Filed or Copied. It reads in English in every app language, like the route chip on the regular indicator.
- **Glassier on macOS.** The panel uses the translucent HUD material, so the app behind it shows through, blurred, instead of a solid grey slab, with a lit top edge and a soft sheen (`glass-native`).

### Fixed
- **Live typing says why your words aren't appearing.** If the live preview can't run (its model isn't downloaded, or the streaming server didn't start or dropped mid-capture), the panel says so, points to Settings → Transcription when the model is missing, and still shows the pasted text when you let go. Before, it sat on "Start talking…" for the whole dictation, and a stream that failed after starting went unnoticed because nothing listened for its error.
- **No more frozen "Listening" panel.** With "hide when not recording" on (the default), a live-mode dictation that couldn't stream (for example, a pinned language the preview model doesn't cover) kept the last Listening frame on screen until it finished. It now shows the regular indicator.

## [2.0.0] - 2026-09-24 — A new look: glass in Mando's colors

### Changed
- **WhisperWoof has a new look, in Mando's colors.** The app and website use Apple-style liquid glass the way it's meant to be used: glass only for things still in motion (the sidebar, menus, the dictation overlay), solid sheets for everything that has landed, and a pill shape for every control. The palette comes from photos of Mando: a caramel accent, smoky-saddle text, white-chest sheets and a mauve glow. Dark mode has its own brown-black palette.
  - **Words still being heard sit in frosted glass.** In live typing, the part the recognizer may still rewrite is a caramel glass capsule instead of a dotted underline, and it turns to plain text once it settles. The Settings demo and the website hero show the same thing.
  - **A friendlier font.** Nunito, with rounded letters, everywhere in the app and on the site. Chinese uses PingFang.
  - **Floating sidebar and page titles.** The sidebar floats just inside the window edge with the traffic lights inside it, and every page has its title at the top.
  - **Home opens with a sentence.** "93 entries in the last 7 days, 24 of them today." followed by your streak, average recording, voice time, cleanup rate and all-time total, next to the activity heatmap.
  - **History and Notes sit on sheets**, and hovered or selected rows are easy to pick out. The Notes folder column is glass.
  - **Settings is a glass window** with a pill-shaped menu. Its groups sit flat inside the page instead of cards on cards.
  - **No more all-caps labels.** Everything is in sentence case.
  - **The background stays still.** The Mando color field no longer drifts; things move only when you do something.
- **New app icon background.** The same Mando head, now on a smoky-brown squircle with caramel and mauve glows, a sticker edge and a glass rim, sized so macOS 26 shows it without a gray tile.
- **The website matches the app.** Both pages (home and How it works) use the new look, follow your system's dark mode, and load everything from the site itself: no Google Fonts or other third-party requests, fitting "nothing leaves your Mac".

### Fixed
- **Website:** the How it works step dots on the home page no longer squeeze into a narrow column, and the guide's progress meter no longer restyles the navigation bar.

## [1.22.0] - 2026-09-24 — Memory learns what it misheard, and reaches every engine

### Added
- **Memory fixes the words it keeps mishearing, once you say so.** Correct the same mishearing twice ("super base" → Supabase) and Memory asks: *Always change "super base" to "Supabase"?* Say **Always** and it is swapped in before polish from then on, with every local engine (including Parakeet, X-ASR and SenseVoice, which take no word hints) and the batch cloud providers. Say **Not now**, or change a swapped word back, and Memory never asks again. It only asks when the misheard text couldn't be something you really said: never for a real word or one of its forms ("their", "bills", "going"), a number ("10" → "10am"), or a phrase with everyday words ("a team" → Adam). Words you type next to a fix ("Supabase today") aren't learned as part of it. Mishearings you type into Memory yourself apply straight away. Memory → **Automatic fixes** lists every swap it makes for you; stop one there and Memory won't offer it again.
- **Word hints in Auto language mode.** Local Whisper now uses your Memory, Dictionary and Word Pack words when the dictation language is Auto, not only when it is pinned. If the hints ever turn Chinese, Japanese or Korean speech into English (Whisper still detects the language correctly), that dictation is transcribed again without hints, and hints stay off until you next dictate in another language. Mixed Chinese and English keeps its hints.
- **The website explains how it all works.** A new "How it works" section on the home page and a full guide (the speech models, the 224-token window, a Memory playground), in the app's liquid glass.
- **Words from the app you're dictating into come first.** Memory tags learned words with the app the text was pasted into and puts that app's words first in the hints.

### Changed
- **Word Packs are off by default.** Generic pack words pull Whisper toward them: with Brands & Products on, "Vercel" came out as "Versacell". Earlier versions didn't record whether you chose a pack yourself, so this update switches every pack off once; turn back on the ones you want in Memory → Word Packs, and from then on your choice sticks.

### Fixed
- **Whisper was nudged toward the wrong spellings.** Every Memory word and Word Pack entry keeps "alternatives": how speech gets misheard ("air mez", "keen wah", "hero" for gyro). All of them went into the Whisper prompt, which Whisper reads as prior context, so they pushed it toward writing exactly those mishearings. Only correct spellings are sent now.
- **Your own words were cut from the prompt.** The prompt budget assumed 4 characters per token; whisper.cpp's tokenizer measures about 3, so the default Word Packs alone came to 296 tokens. Whisper keeps only the last 224, and the dropped start was exactly where Memory and Dictionary words sat. The prompt now fits (about 203 tokens), your words go last where Whisper keeps them, and pack words are the first to go when space runs out.
- **New corrections stopped reaching STT after about 80 learned words.** Memory was ordered oldest first, so once it filled the prompt, fresh corrections never made it in. Newest words now come first, for both Memory and the Dictionary.
- **Dictionary words disappeared from the prompt** as soon as Memory or any Word Pack had words. Memory, the Dictionary and Word Packs are now merged.
- **Undo on "Learned X" didn't stick.** It cleared the Dictionary but left the word in Memory, and the next keystroke in the same field learned it again. Undo now clears both and stops watching that field.
- **Deleting a learned word only deleted it in one place.** Deleting it in Memory now clears the Dictionary copy, and deleting it in the Dictionary tab clears the Memory copy.
- **Learning a word could wipe the Dictionary** if the Dictionary couldn't be read at that moment. Learning now skips that edit instead.

## [1.21.1] - 2026-09-24 — Easier install, Mando in the menu bar

### Added
- **A one-line installer.** Running `curl -fsSL https://raw.githubusercontent.com/h3qing/WhisperWoof/main/scripts/install.sh | bash` downloads the latest release, checks it against GitHub's SHA-256, installs it to `/Applications` (replacing an older copy) and opens it. It needs nothing beyond a stock Mac, and running it again updates. Because `curl` downloads aren't quarantined, macOS doesn't show its "can't verify" prompt.
- **The DMG window now shows what to do:** Mando-toned background, "Drag WhisperWoof into Applications", and an arrow from the app to the Applications folder.
- **Developer ID signing is ready.** When five Apple secrets are added to the repo, releases are signed and notarized automatically. They then open like any Mac app, install updates from inside the app, and keep the Accessibility grant across updates. Setup: `docs/release-signing.md`. Until then, releases stay unsigned.

### Changed
- **The menu bar icon is Mando's head**, replacing the generic waveform. It's a template image, so macOS tints it for light and dark menu bars.
- **Install instructions** (release notes, README, website) now lead with the one-liner. For the DMG they describe today's macOS flow (Done → System Settings → Privacy & Security → Open Anyway); right-click → Open no longer bypasses the check.

## [1.21.0] - 2026-09-24 — Notes and projects in one place

### Changed
- **Notes and Projects are one view now, like Apple Notes.**
  - **Folder column:** All notes, one folder per project with its note count, and No project.
  - **Drag and drop:** drag a note onto a project to file it, or onto No project to take it out. Its recording moves with it.
  - **Project on every note:** in All notes, each note shows its project. The note's own project picker does the same move from the keyboard.
  - **Managing projects:** **+** creates a project. Each project's **⋯** menu has Rename (also updates the name inside its notes), Make fn+P save here, and Delete (its notes are kept and simply leave the project).
  - **Sidebar:** the separate Projects page is gone, along with its per-project plugin selector, which pointed at plugin packages that were never published.

### Added
- **Each voice note links to its recording.** A note saved with fn+N or fn+P records its dictation (`entry:` in the frontmatter). The note shows **Play recording**, so you can hear what you actually said.
- **fn+P saves a note into your default project** (★ in the folder column). An "Inbox" is created the first time, and you choose a different default from the ⋯ menu. The "Saved to …" message has an **Open** button. Before this, fn+P only tagged the dictation and filed it nowhere.
- **Project names are checked:** not empty, at most 80 characters, and not a duplicate (ignoring case). Values written into frontmatter can't add extra lines to it.

## [1.20.0] - 2026-09-24 — Notes: every fn+N note in the app

### Added
- **Notes in the sidebar: every note you save with fn+N, in one place.**
  - **The folder is the source of truth.** Notes are the Markdown files in your notes folder (default `~/Documents/WhisperWoof Notes/`, changeable in Settings), so Obsidian, iCloud and Finder keep working.
  - **What the view does:**
    - lists them newest first, with the title and a preview;
    - searches titles and text, Chinese included;
    - edits a note in place, saving as you type and keeping the file's frontmatter;
    - shows a note in Finder, or moves it to the Trash (recoverable).
  - **Live updates:** a note saved while the view is open appears straight away with a "new" dot.
  - **Opening a new note:** outside live mode, the "Saved as note" toast has an **Open** button that jumps to the note.
  - **Code:** `bridge/notes-folder.js` + `notes-folder-pure.js`. Every note name coming from the window is checked, so it can't point outside the notes folder. Tests: 14 new, including a real temp-folder integration test.

### Fixed
- **The install script could launch a stale build.** A leftover `dist/` copy with the same bundle id (1.15.6) was launched instead of the new `/Applications` build. The script now unregisters and removes the build's `dist/` copy after installing.

## [1.19.1] - 2026-09-23 — Fn+T / Fn+N / Fn+P work, and show where your words go

### Fixed
- **Fn+T / Fn+N / Fn+P never worked on installed builds.** Builds ran with `mac.identity=null`, which skips signing, so the app kept Electron's stock signature, which no longer matched the renamed bundle (`codesign --verify` failed). macOS cannot hold an Accessibility grant for an app whose signature doesn't verify, so the Fn listener fell back to a read-only monitor: it saw Fn but never the letter, the letter was typed into the focused app, and the text was pasted. Paste kept working through its AppleScript fallback, which hid the problem. An `afterPack` hook now ad-hoc signs the whole bundle (`scripts/after-pack-adhoc-sign.js`), and the build fails if the signature doesn't verify.
- **The Fn listener picks up Accessibility without an app restart.** In fallback mode it polls `AXIsProcessTrusted()` and restarts itself in tap mode once permission is granted.
- **Fn+T copied nothing.** The dictation overlay never takes focus, and Chromium rejects `navigator.clipboard.writeText` from an unfocused page. The copy now goes through the main process's clipboard (`core/router/copy-to-clipboard.ts`, with tests).

### Added
- **You can see where a dictation is going.** When Fn+T, Fn+N or Fn+P is pressed, the overlay shows a Copy, Note or Project chip. In live mode the panel then ends on "Copied", "Saved as note" or "Filed to project" instead of "Pasted", and no toast covers it. The hotkey → route map lives in one place (`core/router/dictation-route.ts`, with tests).

### Note
- Ad-hoc signatures change with every build, so macOS asks for the Accessibility grant again after each update. In Settings → Privacy & Security → Accessibility, remove WhisperWoof and add it back.

## [1.19.0] - 2026-09-23 — Liquid glass in Mando's hue

### Changed
- **Liquid glass in Mando's hue.** The whole UI follows Apple's Liquid Glass layering (rules in `docs/design/liquid-glass.md`): a slow, blurred field of Mando colours behind each window; sidebars, toolbars, popovers, toasts, Cmd+K and the overlays are glass (`glass`, `glass-thick`, `glass-tint` utilities); content stays on solid cards. The light theme is warm cream instead of cool grey, amber is kept for the primary action and selection, and every screen uses theme tokens, so light and dark both work. Reduced transparency, increased contrast and reduced motion are respected.
- **Native macOS glass on the live dictation panel and the agent overlay.** The window becomes exactly the panel and carries real desktop vibrancy (`LIVE_PANEL` size, `vibrancyForSize`); the cancel button moved into the panel's corner. With a toast or menu open, or off macOS, the panel falls back to CSS glass. The native material follows the app's own theme setting (`nativeTheme.themeSource`).
- **Home: lighter cards.** Each day's history is one grouped card with hairline rows instead of a card per entry, the date header is a small floating capsule, the activity heatmap has small cells aligned to the right, and cards have a lit edge in dark mode.

### Fixed
- The control panel window no longer flashes cold navy before the page loads; it paints the theme's background.

## [1.18.0] - 2026-09-23 — Live typing: see your words while you speak

### Added
- **Live typing mode: text appears while you speak, IME-style.** Settings → Transcription → "How dictation works" now offers two modes, each with a small demo of what you'll see: **Live typing** and **After you finish** (the previous behavior, still the default). In live mode the dictation indicator becomes a wide panel: committed words are solid, the tail the model may still rewrite carries a dotted underline, older lines scroll off the top (3 lines max). On release the panel shows Checking… → Polishing… → Pasted with the final text, then collapses. The streamed draft stays on screen through the final pass, so there is never a blank wait.
- **A Chinese + English streaming model for the preview: X-ASR Streaming 中英 (134MB).** A sherpa-onnx zipformer transducer with punctuation, registered as `x-asr-zh-en-streaming-480ms`. Its int8 export keeps the decoder in fp32, so the registry gained per-model `transducerFiles` overrides. The Nemotron streaming models can be picked as the preview too (marked "No Chinese").
- **You choose what gets pasted in live mode:** re-check the whole recording with your transcription model (default, most accurate) or paste the live text as is (fastest). If the re-check fails, the live draft is pasted instead, so a dictation is never lost; silence and an empty result are still treated as silence.
- **Streaming vs whole-recording models, explained in the app.** A collapsible explainer in the new section, a "Streaming" tag on streaming models in the model list, and language labels that come from each model's own list (Nemotron 3.5 and SenseVoice were both labelled "25 languages").

### Changed
- **Offline and streaming sherpa models now run as two separate servers** (disjoint port ranges, separate sidecar pid keys). The live preview model stays loaded while SenseVoice/Parakeet decode the same capture; a streaming model picked as the transcription model previews itself, so nothing swaps models per dictation. The preview model is pre-warmed at startup (`LIVE_PREVIEW_MODEL`).
- **Streaming flush tail padding raised from 0.6s to 1.0s.** 0.6s clipped the last token on X-ASR ("检查报告" came back "检查报") for ~15ms more latency.
- **Streaming partials carry a committed/provisional split** (`{text, committed, partial}`), joined CJK-aware: no space between Chinese segments, and the tokenizer's spelled-out acronyms ("V P N") are rejoined.

### Fixed
- **Local streaming could not start in dev: the CSP blocked the mic PCM worklet.** AudioWorklet modules are governed by `script-src`, not `worker-src`, and the worklet is built as a same-page `blob:` URL, so `addModule` failed with "Unable to load a worklet's module" and every capture silently fell back to batch. `script-src` now allows `blob:`. Only verified in dev.
- **The "Text polished" learning toast no longer duplicates the live panel**, and the toast-sized window is wide enough for the panel's Pasted hold.

### Fixed after field testing
- **Live mode wrecked the recording on Bluetooth mics.** The tap opened a second AudioContext at 16kHz on the same mic as the MediaRecorder; with AirPods (24kHz) the batch recording came out buried in noise (dynamic range 46dB → 14dB) and every engine transcribed garbage. The tap now runs at the device rate and downsamples inside the worklet (`core/audio/downsampler.js`, +6 tests).
- **The first words never reached the preview.** Building the tap's AudioContext + worklet took ~2s per capture in the app; it is now built once, warmed at startup, suspended between captures and reused (~5ms).
- **The preview defaults to X-ASR 160ms chunks:** first words ~0.2s sooner, several updates a second, and slightly more accurate on real dictation (2.3% vs 2.8% MER). 480ms stays as the Steady option.
- **The widget landed on the laptop's top edge with an external monitor above or left of it.** Window placement clamped coordinates to 0; it now clamps to the display's own work area (+4 tests). Live mode also keeps the overlay at a fixed size, so the panel no longer draws center-first and leaves no stale frame.
- **The old idle icon no longer flashes around a live capture:** Listening shows from the hotkey press, and the finished frame holds while auto-hide removes the window.
- **Spoken enumerations become numbered lists** (第一… 第二… 第三… → 1. 2. 3.), and short Chinese utterances that skip the LLM still get commas and an end mark. Deterministic, after polish (`core/polish/format-dictation.ts`, +10 tests).
- **Silent captures no longer paste "Thank you."** A two-stage speech gate ported from upstream OpenWhispr skips recordings with no speech-like window (`core/audio/speech-gate.js`, +6 tests).

### Measured
- **On 52 of the owner's real dictations (zh/en code-switching), every engine lands at 2-3% MER:** X-ASR streaming final 2.8% (24ms after release), SenseVoice re-check 2.1% (65ms), Whisper Turbo re-check 3.1% (807ms). The profiles differ more than the totals: Whisper Turbo keeps English terms (9% missed vs ~20%), SenseVoice and X-ASR are better on Chinese homophones. 480ms chunks give 3x fewer visible rewrites than 160ms for ~0.2s later first text. Aggregates only in `eval/dictation-bench/README.md`; the new `run_streaming.py` reproduces the TTS half.

## [1.17.0] - 2026-09-22 — Animated Mando, Fn hold-to-talk with double-tap latch, polish that never translates or answers, History → Regenerate

> This is the first release since 1.15.6: the 1.16.0 section below (reliable zh/en transcription, turbo default, Nemotron streaming, SenseVoice) was merged without a VERSION bump and never published, so upgrading from 1.15.6 brings all of it too.

### Fixed
- **A polish model's inline deliberation can no longer reach your pasted text.** Observed with Qwen3.5 2B: a dictation came back as the cleaned sentence plus 300 characters of the model discussing whether a word was a typo ("注：原文中…修正后：…"). `<think>`-stripping and `enable_thinking: false` already existed, but plain-text commentary passes both. A deterministic guard now compares every polish result against the raw transcript — output that balloons past 2x (+60 chars) or contains meta-markers the user never said ("注：", "修正后：", "here is the cleaned"…) is rejected and the raw transcript pastes instead. Applied on all three polish surfaces (live dictation, History retry, Cmd+K command bar), with the production leak itself as a regression test. `src/whisperwoof/core/polish/polish-output-guard.ts` (+9 tests). Extended same-day with two more production-observed failure modes: whole-sentence translation (raw "Pizzo,你知不知道你的手机可不可以用eSIM?" came back in pure English — caught by a language-composition check: a mostly-Han input can never return with almost no Han characters, and vice versa) and roleplay emotes (a reply that is just `*punch*` when no asterisk was dictated). Spoken punctuation words (星号 etc.) are exempted from the ratio so "星号 punch 星号" still legitimately becomes `*punch*`. Extended again for **partial** translation — one clause flipped while the rest survives ("我们明天要 review 这个 pull request 然后再决定要不要 merge" → "我们明天要 review this pull request and then decide whether to merge") never collapsed the whole-sentence ratio, and short utterances ("好的谢谢" → "Okay, thanks") were skipped as too little signal. Cleanup can legitimately *drop* letters of either script (fillers, self-corrections, spoken punctuation, 三百块 → 300元) but has no reason to drop one script while growing the other in proportion — translating N Han characters yields ~2-3N Latin letters — so that combination is now rejected too, both directions, with the short-input floor lowered from 6 letters to 2 (+10 tests covering the leaks and the cleanups that must still pass). And for a model that ANSWERS the dictation instead of cleaning it (observed: a dictated question came back as the question plus "**回答：** 1. …" with a full markdown answer): "回答：/答：/answer:" join the meta-markers, and markdown emphasis the user never dictated (`**…**`, no asterisk or 加粗/bold in the raw text) is rejected on its own, so even a short answer is caught before the growth check would notice.
- **Home stats and History now refresh in real time.** Dictation runs in the overlay window while Home/History live in the control panel, and nothing told them a new entry existed — counts sat at 0 until a remount. The main process now broadcasts `whisperwoof-entry-saved` after each save, both views subscribe, and window focus refetches as a catch-all.

### Changed
- **The Fn hotkey is now hold-to-talk with a double-tap latch (Wispr-Flow style).** Hold Fn, speak, release — the transcript pastes, exactly as before. New: double-tap Fn to latch recording on hands-free, then tap once to stop and paste; a stray single tap cancels quietly instead of pasting a 150ms blip. The latency-critical property is preserved by construction: only presses shorter than 250ms enter the 300ms double-tap window, so a normal hold's release still stops and processes immediately, with zero added latency — and because recording starts 75ms after the FIRST press, a latch loses none of the opening words. Implemented as a pure, fully unit-tested state machine (`src/helpers/fnActivationMachine.js`, 18 timing-path tests); right-side modifier hotkeys (e.g. RightOption) get the same behavior. Fn+letter combo routing is unchanged.
- **…and it works in both activation modes, not just "Hold".** The first cut only engaged the machine when the activation mode was "push", but "Tap" is the default everywhere (renderer store, main's `.env` reader, the window-manager cache) and the renderer's startup sync forces main's value — so on a Mac that never touched the setting, Fn still went to the old toggle and the new behavior never appeared. The machine now drives Fn in both modes; the setting only decides what a lone single tap means. **Tap:** tap to start, tap again to stop — and hold-to-talk and double-tap-to-lock come for free. **Hold:** hold to talk, double-tap to lock; a stray tap is discarded. The mode is read per press so a settings change applies on the next key-down; switching modes mid-latch finishes the recording (your words paste); hotkey capture keeps the machine out of the loop. The Tap/Hold descriptions in all 10 locales now say what each mode does.

### Fixed (updater)
- **No more "update available" prompts on builds that could never install one.** Every macOS build this fork produces is unsigned (`fresh-install-mac.sh`, `ci.yml` and `release.yml` all pass `--config.mac.identity=null`), and macOS refuses to auto-install an unsigned app — so "Update Now" could only ever download ~200MB and fail, while the prompt came back 3s after every launch and every four hours. Builds now stamp `whisperwoofUpdateMode` into their `package.json` via electron-builder's `extraMetadata`: **`off`** for local (`fresh-install-mac.sh`) and CI test builds — no checks at all, Settings shows a "Local build" badge — and **`manual`** for releases, where the prompt's button opens the GitHub release page for a drag-in install instead of a download that cannot finish. The local script also stamps the `VERSION` file's number so About matches. Two further causes of phantom prompts fixed underneath: electron-updater's per-arch channel setter silently turns on `allowDowngrade` (any version *difference* counted as an update — now off), and a failed *background* check (offline, a release without a channel yml) was forwarded as `update-error`, which Settings turned into an "Update Error" alert on every mount — background failures now only log; errors from something you clicked still surface. The prompt gains a **Skip** that persists the version (`SKIPPED_UPDATE_VERSION` in the user `.env`), so a re-check never resurrects it while a newer version still shows. Decisions live in `src/whisperwoof/bridge/update-policy-pure.js` (+11 tests). `release.yml` now also publishes `latest-arm64-mac.yml` so release builds can actually see new versions.

### Added
- **Mando is animated now.** The dictation indicator's static head is replaced by the full Mando character from the v6 animation pack: a head-tilt while it waits for your voice, a nod along while you speak, a chin-scratch think while transcribing and polishing, and a single hop the moment your text lands (auto-hide waits for the hop to finish). The Cmd+K agent bar shows the same thinking Mando while it transcribes or reasons. Animations are CSS `steps()` over four small single-row WebP spritesheets (~320KB total, 2x for Retina, 12.5fps) in `src/assets/mando`, built by `scripts/build-mando-sprites.js` from the 78MB source pack, which stays out of git. State → animation mapping (and the hop state machine, which cancels a pending hop the moment a new recording starts so auto-hide can never get stuck) lives in `src/whisperwoof/ui/indicator/mando-sprite.ts` (+29 tests, including a drift guard that keeps the website demo constants in sync with the sprite manifest). The website's live demo plays the same sprites through the listen → polish → paste cycle, and the README's three steps show the animations as WebP loops (`website/mando/`).
- **History → Regenerate: re-run any dictation through a different transcription model and/or cleanup model.** Every entry now keeps the link to the recording it came from (`metadata.transcriptionId`, the upstream row that owns the audio file; older entries are matched by exact text + timestamp the first time the panel opens). The panel offers every Whisper / Parakeet / SenseVoice / Nemotron model that is actually downloaded and runnable (the parakeet status check used to stat a transducer file SenseVoice does not have, so SenseVoice showed as "not downloaded" — fixed), and every downloaded local cleanup model plus "None (raw transcript)" and the cloud cleanup when signed in. Transcription runs in the main process on the stored audio; cleanup runs through the same ReasoningService + output guard as live dictation, minus the 25-char skip and 3s timeout. The result replaces the entry (the linked upstream row too, so Home agrees), the previous text is kept for **Undo** (10 deep), and the header shows which models produced the current text. Decisions live in `src/whisperwoof/bridge/regenerate-entry-pure.js` (+25 tests) and `src/whisperwoof/ui/history/regenerate-selections.ts` (+11 tests).
- **Polish eval can target the bundled engine.** `LLAMA_URL=http://127.0.0.1:8080 node eval/run-polish-eval.js` sends exactly what the app sends to llama-server (prompt, directive, script hint, sampling, `enable_thinking:false`), so the shipped GGUF is what gets measured instead of an Ollama proxy.

### Fixed (retry)
- **The upstream "Re-transcribe" button's Whisper path could never work.** It listed `<userData>/models` (Whisper models live under the cache root) and then passed a file path where `transcribeLocalWhisper` requires a registry id. It now asks the Whisper manager which models are downloaded and passes the id, falling back to the best downloaded model. `resolveRetryWhisperModel` in `retry-transcription-pure.js` (+5 tests).

## [1.16.0] - 2026-08-24 — Reliable zh/en transcription: turbo default, script fix, working retry, Nemotron streaming + SenseVoice

### Fixed
- **The cleanup prompt no longer lets the polish model translate embedded English into Chinese.** Neither the en nor the zh prompts said anything about preserving the input's language mix, and production selects the prompt by UI language — so a zh-CN user's mixed dictation ran under all-Chinese instructions, which small local models read as license to "normalize" the English into Chinese. All three prompts (en/zh-CN/zh-TW) now carry an explicit never-translate rule: every word stays in the language it was spoken in. The polish eval gains five zh/en code-switching cases (its 15 existing cases contained no Chinese at all) and a `LOCALE=zh-CN` switch so the prompt users actually get is the one measured. `src/locales/*/prompts.json`, `eval/polish-cases.json`, `eval/run-polish-eval.js`.
- **The auto-updater no longer offers to replace WhisperWoof with upstream OpenWhispr.** `updater.js` still pointed its feed at `OpenWhispr/openwhispr` — inherited from the fork — so installed copies checked upstream's releases and could surface upstream versions (e.g. "1.8.3 is ready to download") as updates. Accepting one would have installed a different product over this app. The feed now matches this repo's `electron-builder.json` publish coordinates.
- **Retry-transcription was broken for Whisper and always claimed no model was downloaded.** The handler read a `getSettings()` that does not exist in the Electron main process; the `ReferenceError` was swallowed by a bare `catch`, leaving the model path null, so every Whisper retry returned "No Whisper model downloaded. Go to Settings → Transcription to download a model, then retry." — with models sitting on disk. Retry now takes the engine, model and language from the caller (settings live in the renderer store, so the main process cannot read them). `src/helpers/ipcHandlers.js`, `src/whisperwoof/bridge/retry-transcription-pure.js` (+ unit tests).
- **Retry no longer sends Chinese audio to Parakeet.** It tried Parakeet first whenever its server was up, ignoring the configured engine — but Parakeet TDT has no CJK coverage, so retrying a Chinese recording returned empty. Retry now applies the same language guard `audioManager.processAudio` applies to live dictation.
- **Dictation no longer returns Traditional characters for Simplified speech.** Whisper's auto-detection selects a language (`zh`), never a script, and `getBaseLanguageCode` drops the `-CN`/`-TW` suffix before the request is built, so nothing downstream knows which script the user writes. Measured on real human audio (`eval/dictation-bench`): whisper-small returns `開放時間早上9點至下午5點`. Output is now normalized to Simplified unless the dictation language is `zh-TW`/`zh-HK`. Applied on all seven transcript paths — local Whisper, local Parakeet, the OpenAI/Mistral/OpenWhispr-cloud batch paths, the local fallback, and streaming — so the script cannot change with the engine. `src/whisperwoof/bridge/chinese-script.js` (+ unit tests).
- **…and the script fix now actually ships in the packaged app.** The first cut shared one CommonJS module between the renderer and the main process — but Vite only applies its CommonJS transform to `node_modules`, so the production bundle carried a literal `require("opencc-js/t2cn")` and a bare `module.exports`, which throws the moment the chunk loads (the renderer runs with `nodeIntegration: false`, so there is no `require` to fall back on). Dev mode and Vitest both transform CJS, which is why every test stayed green around it. The renderer now has a true ES-module implementation (`core/language/normalize-chinese-script.ts`) that Vite bundles with the ~49KB dictionary, the main process keeps its CJS copy (`bridge/chinese-script.js`), and a parity suite (`chinese-script-parity.test.ts`) runs every behavioral case through both copies so they cannot drift.
- **…and the Simplified default no longer tramples Traditional-script users on `auto`.** The first cut resolved `auto` to Simplified unconditionally — correct for Simplified speakers, silently wrong for a zh-TW/zh-HK user on the recommended auto setting. The script is now resolved from the user's own signals, most specific first: dictation language, then the app's UI language, then the OS locale, and only then the Simplified majority default. The retry path passes the renderer-resolved script over IPC so a re-run applies the same script as live dictation. `resolveChineseScript` in `core/language/normalize-chinese-script.ts` (+ unit tests).

### Changed
- **The default Whisper model is now large-v3-turbo, not small.** Measured on the app's real capture path with zh/en code-switching speech: turbo 24.8% mixed error rate vs small 34.9%, and small leaks Traditional characters where turbo does not. Costs 1.6GB on disk against 0.5GB. The model advisor already preferred turbo on machines with the RAM for it, so the default and the recommendation now agree. `src/stores/settingsStore.ts`.

### Removed
- **Voice editing commands, which hijacked dictation.** Every capture ran a regex check before polish and paste, and a match (`^translate … (to|into) `, `^make (this|that|it) `, `^(summarize|tldr) `, …) read the clipboard and posted it to `http://localhost:11434` — an Ollama endpoint this app stopped shipping. So a sentence merely *starting* like a command cost a failed round-trip before landing, and on a machine that happened to run Ollama it was replaced outright by a rewrite of the clipboard. The feature was on by default with no UI toggle anywhere (the only way to disable it was setting `whisperwoof-voice-commands` in localStorage by hand), and its detection was the sole consumer of the module — `whisperwoofGetVoiceCommands` was never called by any UI. Removed the interception, the three IPC handlers, the preload bridges and the bridge module. Historical `routed_to` values with the `voice-command:` prefix still render in analytics.

### Added
- **Live local streaming dictation (NVIDIA Nemotron).** Two new local models — Nemotron 3.5 Streaming (15 languages, auto language detection) and Nemotron Streaming EN — decode as you speak: partial text appears live in the floating indicator, and on release the already-committed transcript replaces the batch decode entirely, so the result lands near-instantly. The engine layer (dual offline/online sherpa websocket runtime, sidecar PID reaping, streaming accumulator, sherpa-onnx 1.13.4 with the macOS arm64 codesign fix) is ported from upstream OpenWhispr; the renderer integration is WhisperWoof's own and rides the existing partial-transcript indicator. The batch recording keeps running in parallel, so an unclean streaming flush falls back to today's batch decode with nothing lost. Chinese is not in Nemotron's language set — pinned-zh dictation is routed to Whisper exactly like Parakeet is today.
- **SenseVoice as a local engine option — the best measured choice for zh/en mixed speech.** Measured through the app's real engine path (server, silence gate and websocket protocol included): 20.0% mixed error rate vs Whisper Turbo's 24.8% at roughly 5x the speed (RTF 0.063 on 4 CPU threads), with Simplified Chinese and punctuation built into the model. 155MB download covering zh/en/ja/ko/yue. Retry and live dictation both know its language coverage, so Chinese now stays on the sherpa engine when SenseVoice is selected instead of being rerouted to Whisper.
- **`scripts/fresh-install-mac.sh` — wipe every installed copy and build a fresh one.** Quits the app, removes the bundle from `/Applications`, `~/Applications`, `~/Downloads` and `~/Desktop`, ejects mounted DMGs, and rebuilds the Launch Services database so no ghost icon survives — then builds unsigned arm64 the same way CI does and installs it. Dictation history and downloaded models are kept unless `--purge-data` is passed. `--clean-only` skips the build.
- **`eval/dictation-bench` — a zh/en code-switching bench for the local STT path.** The Vitest suite covers `src/whisperwoof/core/` side-features and touched none of the dictation path. This measures the text itself, feeding audio through the real capture path (MediaRecorder webm/opus stereo → `ffmpegUtils.convertToWav` 16k mono) rather than clean WAVs, and re-checking the decisive cases on human recordings so no conclusion rests on TTS artifacts.

## [1.15.6] - 2026-07-03 — Truthful privacy pill + canonical local provider setting

### Fixed
- **The home-screen Cleanup pill no longer claims "sent to the cloud" for an on-device model.** Same root cause as the v1.15.4 prewarm bug: picking a local model stored the model *family* ("qwen", "llama", …) in the reasoning-provider setting, and the pill only showed "On-device" for exactly `"local"` — so local users saw a cloud icon and "sent to the cloud" on their own machine's model. This release fixes it at the source: the Settings picker now always stores the canonical `"local"`, a one-time migration cleans up existing installs (the v1.15.4 sync-boundary normalization stays as a safety net for old settings backups), and the pill accepts legacy values. `src/components/ReasoningModelSelector.tsx`, `src/components/ModelStatusBar.tsx`, `src/stores/settingsStore.ts`, `src/whisperwoof/core/settings/local-reasoning-provider.ts` (+ unit tests for every family id, the migration, and tab resolution).
- **The Cleanup pill now shows "Cloud" when signed-in OpenWhispr cloud cleanup is active.** Cloud mode routes polish to OpenWhispr regardless of the local model settings, but the pill previously read only the local provider setting — a signed-in user with a local model configured saw a lock icon while transcripts went to the cloud. The pill now keys on the effective routing.
- **Switching Cleanup from Cloud back to Local no longer forgets your model family.** Entering local mode used to overwrite the remembered picker tab with the default (Qwen) and could clear a working model selection; the remembered family is now resolved before anything is written.

### Changed
- **The local model picker's family tab is remembered per picker.** The dictation cleanup picker and the agent-mode picker each keep their own last-used family tab instead of silently sharing (and overwriting) one another's.

## [1.15.5] - 2026-07-02 — Health pass: crash fix, KDE guide fix, real CI gates

### Fixed
- **Creating a custom capture template no longer crashes when a section has no id.** The template's output-format fallback referenced an undeclared loop index, throwing `ReferenceError: i is not defined` the moment it ran. `src/whisperwoof/bridge/entry-templates.js`.
- **KDE Wayland users can now actually see the xclip setup guide.** The Settings paste-diagnostics panel stored the guide under a `guide` key while the dialog reads `steps`, so clicking the xclip check opened an empty guide. Also adds a step description. `src/components/SettingsPage.tsx`.
- **All 11 TypeScript errors cleared** — typed unwraps for CJS test imports, missing optional callback keys in the agent overlay, a JSON-cast fix in the model registry, and one `Window.electronAPI` declaration instead of two conflicting ones.

### Changed
- **CI's "Lint & Typecheck" job can now actually fail.** Both steps were wrapped in `|| true`, so the job was green no matter what — which is how 11 type errors and a lint config break sat unnoticed on main. Typecheck now enforces; lint stays soft until 24 newly-unmasked react-hooks errors are fixed. Plugins lint as ESM. `.github/workflows/ci.yml`, `eslint.config.js`.

## [1.15.4] - 2026-07-02 — Dictation polish reliability fix

### Fixed
- **Dictation cleanup silently stopped running after picking a local AI model in Settings.** Selecting a local model wrote the model *family* name ("qwen", "llama", …) into the reasoning-provider setting, but the app only pre-warms — and keeps alive — the local cleanup engine when that setting is exactly `"local"`. The mismatch skipped the boot pre-warm and actively shut the engine down on every settings sync, so every dictation shipped the raw transcript with no polish and no warning. Provider family ids are now normalized to `"local"` at the sync boundary, so pre-warm fires at boot and the engine stays warm; cloud providers are untouched. `src/hooks/useSettings.ts`, `src/whisperwoof/core/settings/startup-reasoning-prefs.ts` (+ unit tests covering every family id, cloud passthrough, and the "openai" vs "openai-oss" distinction).

## [1.15.3] - 2026-06-30 — Reliable multilingual dictation + clearer model picker

### Fixed
- **Chinese (and other non-English) dictation no longer comes out as English.** When a custom dictionary or vocabulary pack was set, the app fed those words to Whisper as a decode "initial prompt." An all-English word list biases Whisper's language detection, so on Chinese speech it transcribed (and effectively translated) the audio into English — even when the dictation language was auto. The dictionary prompt is now skipped in auto-detect mode and only applied when a specific dictation language is pinned, where the hint is scoped and safe. English-pinned users keep the dictionary benefit. Verified end-to-end on real recordings: same clip went from English garbage to correct Chinese once the prompt was withheld. `src/helpers/audioManager.js`.
- **Dictating in a non-English language no longer comes back translated to English.** The bundled local cleanup model (Qwen 2B) was biased toward English by the all-English cleanup prompt and its examples, so it intermittently *translated* non-English speech instead of just cleaning it — Chinese dictation, for instance, came back as English. The same-language hint was a single weak line appended at the very end of the prompt, which the small model under-weighted. The fix hoists one short rule — "Output in the same language as the input. Never translate." — to the very top of the cleanup prompt (cleanup mode only; agent-mode "translate this to X" still works, and custom prompts are untouched). Measured on a qwen2.5:3b proxy, Chinese-preserved went from ~2/6 to ~6/6 with English dictation unaffected. `src/config/prompts.ts`.
- **Chinese dictation now uses real full-width punctuation with consistent spacing.** Cleanup output is normalized so 句号/逗号 land as full-width `。，？！：；` with a single space after each, instead of stray half-width `.`/`,` or cramped spacing. It runs as a deterministic post-process on the transcript (`normalizeCjkPunctuation`), so it costs the model nothing and only touches punctuation adjacent to a Han character — decimals (`3.14`), times (`5:30`), emails, and URLs are left alone, and English output is untouched. Wired into the dictation path (Whisper + Parakeet + fallback). `src/whisperwoof/core/language/normalize-cjk-punctuation.ts`, `src/helpers/audioManager.js`.

### Changed
- **The speech-to-text model picker now explains each model.** Every model shows a one-line description of its real tradeoffs (speed, accuracy, multilingual support) — and the English-only "Distil" models now carry a clear ⚠️ warning that they turn Chinese and other languages into English. These descriptions existed in the data but were never rendered. `src/components/TranscriptionModelPicker.tsx`, locale files.
- **History shows the original transcript next to the cleaned one by default.** When cleanup changed the text, the home list now expands the raw transcript inline instead of hiding it behind a hover-and-click, so you can see what you actually said versus the polished result. `src/components/ui/TranscriptionItem.tsx`.

## [1.15.2] - 2026-06-14 — Remove dead Ollama-only modules

### Removed
- **Cut 8 unused Ollama-era feature modules and their wiring (~3,100 lines).** These bridge modules were scaffolding from the legacy WhisperWoof Ollama experiment: each was reachable only through an IPC handler with no renderer caller, so none ran in the shipping app. Removed `auto-tagger`, `semantic-search`, `backtrack`, `intent-capture`, `conversation-memory`, `daily-digest`, `smart-reply`, and `screen-context` — including their `ipcHandlers.js` handlers, `preload.js` bindings, `src/types/electron.ts` declarations, the `daily-digest`/`semantic-search` DB-init blocks in `app-init.js`, and their tests. The separate tag CRUD (`whisperwoof-get-tags` etc.), voice-commands, and agentic-actions are untouched.
- **Home no longer pings a local LLM for a "fun insight."** `HomeStats` made an Ollama/llama call to generate a one-line observation; it's gone. The static fun facts (streaks, busiest hour, voice %) stay.

## [1.15.1] - 2026-06-14 — Floating indicator fixes

### Fixed
- **The waveform no longer animates when you're not talking.** Voice-activity detection used a flat RMS threshold (0.005) that sat below many microphones' ambient noise floor, so the indicator "waved" constantly even in silence. It now uses hysteresis — start at a clear voice level (0.02), hold until it drops below 0.012 — so it reacts to your voice, not room noise.
- **Mando's head shows again during dictation.** The floating panel was 140px tall and the indicator is bottom-anchored, so in the taller "speaking" layout the head (topmost element) was clipped off the top — you saw the waveform but not the dog. The panel is now tall enough (188px) to keep the head visible. (Compounded by the always-on waveform bug above, which held the panel in its tallest layout.)

## [1.15.0] - 2026-06-10 — Local Polish: Tuned, On by Default, Legacy Stack Removed

### Performance
- **Local polish was silently broken on the default model — fixed, ~16x faster.** The bundled/recommended local reasoning models (Qwen3.5 / Qwen3) default to "thinking" mode, so the cleanup call spent its entire 512-token budget emitting `<think>…` (~4 s, empty `content`) — which blew past `POLISH_TIMEOUT_MS` (3 s) and silently fell back to the raw transcript on every dictation. The polish path now sends `chat_template_kwargs: {enable_thinking: false}` to llama-server (both the dictation non-streaming path in `llamaServer.js` and the streaming/CommandBar path in `ReasoningService.ts`). Measured on an M5 Pro with the bundled Qwen3.5-2B: **~245 ms vs ~4 s**, and it actually returns cleaned text. No-op for model templates that don't use `enable_thinking`.
- **Parakeet TDT 0.6b available as an opt-in fast STT (Whisper stays the default).** Measured local Whisper STT latency (M5 Pro, warm): base ~114 ms, turbo ~865 ms, large-v3 ~1155 ms for a 5 s clip — an 8–10x model-dependent swing. Parakeet TDT is a faster on-device transducer for English + 24 European languages, so it's offered as a speed option in Settings. It is **not** the default: it has no Chinese/CJK support, so defaulting to it would silently break multilingual users (Parakeet returns empty → a misleading "No audio detected"). Whisper (multilingual) remains the default. Profiling harness added: `eval/bench-stt.sh`.

### Fixed
- **Chinese (and other non-European) dictation no longer breaks under Parakeet.** Parakeet TDT only covers English + 24 European languages; speaking Chinese produced empty output surfaced as "No audio detected". Two fixes: (1) Whisper is the default again (multilingual), and (2) when Parakeet *is* selected but the chosen language isn't in its set, `audioManager` now auto-transcribes that capture with Whisper instead (`validateLanguageForModel`). A one-time migration moves anyone left on the brief Parakeet default back to Whisper.

### Fixed
- **Settings showed two STT models as "Active" at once.** The transcription picker marked the selected model "Active" per tab, and merely *clicking a provider tab silently switched the active provider* — so browsing Whisper ↔ Parakeet made each look active and could revert your choice without you touching a model. Tabs are now view-only (the active provider changes only when you pick a specific model), exactly one model is ever marked "Active", a guard stops browsing one tab from corrupting the other provider's saved model, and an authoritative "Active for dictation: …" caption sits under the tabs. `src/components/TranscriptionModelPicker.tsx`.

### Added
- **Active-model indicator on the home screen.** The main view now shows two at-a-glance pills — **Speech-to-text** and **Cleanup** — with the live model name, a one-line description, and a lock/cloud icon for on-device vs cloud. Click either to jump to its Settings section. Fixes the "what's actually running?" gap. `src/components/ModelStatusBar.tsx`.
- **Smart Cleanup is now set up during onboarding and on by default.** Polish (the filler-removal / grammar / formatting pass) was off by default and never surfaced in onboarding — so new users got raw transcription and never saw the feature, and the tuned `cleanupPrompt` never ran. The default comment even referenced the long-deleted Ollama path ("was adding 40s!"). Added a new onboarding step (Welcome → STT → **Smart Cleanup** → Permissions → Activation, `src/components/SmartCleanupStep.tsx`) that one-click downloads a recommended small local model (Qwen 2B, ~1.3 GB) via `useModelDownload` and enables local polish; fully skippable. Defaults flipped: `useReasoningModel` → `true`, `reasoningProvider` → `local` (local-first, consistent with `useLocalWhisper`). Until a model is downloaded the path no-ops cleanly (raw transcript), so existing users and skippers see no regression; boot prewarm (`sync-startup-preferences`) covers first-dictation latency.

### Removed
- **Removed the snippet subsystem** (Kanban board, Cmd+Shift+1-9 quick-paste hotkeys, voice trigger-phrase expansion, AI suggestions, analytics tracking, settings export). Its main surface — a Kanban board on the Clipboard tab — was replaced by the clipboard timeline, which orphaned the UI; rather than leave a large half-wired feature, the whole thing was cut (~13 files + the `bf_snippets`/`bf_snippet_boards` tables, IPC handlers, preload bridges, storage types/interface, and cross-cutting hooks in analytics/settings-export/main). The concept is preserved for a clean future rebuild in `docs/ideas/snippets.md`. 862 tests pass; build clean.
- **Deleted the "Voice Style" (TuningBench) feature and the entire legacy Ollama polish stack.** TuningBench was the last consumer keeping the legacy stack alive, and it tuned a pipeline that no longer ships — legacy presets via a separate Ollama install — rather than the production `cleanupPrompt` + llama-server path. Removed the UI (`src/whisperwoof/ui/tuning/`), its 7 IPC handlers + preload bridges + `electron.ts`/`api.ts` type decls, the "Voice Style" sidebar entry, and the now-unreachable `whisperwoof-get-providers` handler. Deleted the dead modules `tuning-bench.js`, `ollama-bridge.js`, `polish-presets.js`, `polish-presets-pure.js`, `llm-providers.js`, `core/polish/ollama-service.ts`, the `core/polish/{index,types}.ts` barrel (zero runtime importers), and the obsolete `eval/run-eval.js` (it benchmarked the legacy preset prompts, not the shipping prompt). Completes the deletion deferred in v1.13.0. Net −14 files; 905 tests pass; renderer builds clean.

### Changed
- **Clipboard tab is now a clipboard-activity timeline.** It previously showed a Kanban snippet board (boards/columns of reusable snippets) — not what most people expect from a "Clipboard" tab. It's now a condensed, card-based timeline of everything you've copied (`bf_entries` where `source = "clipboard"`), newest-first and grouped by day (Today / Yesterday / date). Click a card to re-copy, hover to delete, search to filter; text shows char count and any routing destination, images show dimensions. Backed by a new source-filtered query (`getWhisperWoofEntriesBySource` + `whisperwoof-get-entries-by-source`) so old clipboard items aren't buried under voice entries. `src/whisperwoof/ui/smart-clipboard/ClipboardTimeline.tsx`. (The old `SmartClipboard` Kanban board is now unwired — pending a decision on removing the snippet backend.)
- **Tuned the production dictation cleanup prompt for local models.** Measured the real `cleanupPrompt` (not the legacy presets the old eval tested) against local models on realistic raw-STT transcripts. Added three validated, regression-free rules: assemble spoken emails/URLs (`"john at acme dot com"` → `john@acme.com`), preserve the speaker's point of view (`"remind me to X"` no longer rewritten as a request to the reader), and fully resolve self-corrections (`"the blue one, no wait the green one"` → keep only green). Applied to `src/locales/en/prompts.json` and the synced `src/config/promptData.json`. New faithful eval harness lives in `eval/run-polish-eval.js` + `eval/polish-cases.json`.

## [1.14.0] - 2026-06-10 — STT Reliability + Transcription UX

### Fixes
- **Fixed broken `distil-large-v3.5` Whisper model download.** The registry entry (marked `recommended`) pointed at `distil-whisper/distil-large-v3.5-ggml/.../ggml-distil-large-v3.5.bin`, which 404s — selecting the model produced a failed download. Repointed `downloadUrl` to the repo's actual file (`ggml-model.bin`) and corrected the size metadata (claimed 756 MB → real 1.52 GB / 1519521155 bytes) so `validateFileSize` (10% tolerance, `downloadUtils.js:353`) no longer rejects the completed download. `fileName` (local save name) is unchanged. Verified the URL resolves (HTTP 206); an audit of all 36 registry model download URLs confirmed the other 35 (Whisper, Parakeet, and every local Qwen/Gemma/Llama/Mistral/GPT-OSS GGUF) are healthy.
- **Auto-paste now prompts for macOS Accessibility instead of silently failing.** When a paste needed Accessibility but it wasn't granted, the paste path checked silently (`isTrustedAccessibilityClient(false)`, `clipboard.js`) and only threw "Accessibility permissions required…" + showed a guidance dialog — it never triggered the macOS system prompt, so the app was never added to System Settings → Privacy & Security → Accessibility and users (especially on the unsigned dev Electron build) had to add the binary by hand. `ClipboardManager.requestAccessibilityPermission()` now fires the system prompt once per session on the first paste that needs it (passing `true`, which registers the app in the Accessibility list so granting is a single toggle); guarded so a denied user isn't re-prompted every paste. Added a `_systemPreferences()` test seam + regression tests in `src/whisperwoof/core/clipboard/paste-accessibility.test.ts`.
- **Seamless STT model fallback — no more silent downgrade to `tiny`.** When the selected Whisper model wasn't downloaded, transcription used to fetch/use a worse model (often `tiny`, which can't do Chinese and is weak at English) with no signal — so a bilingual user got garbage and assumed STT was broken. It now transcribes with the best model already on disk (multilingual-first: `turbo → large → medium → small → base`, never silently `tiny`) and tags the result (`requestedModel`/`modelUsed`). Language stays auto-detect, so Chinese is recognized when a multilingual model is present. New pure picker `src/helpers/whisperModelFallback.js` (`pickBestDownloadedModel`), wired in `src/helpers/whisper.js`; tests in `src/whisperwoof/core/stt/model-fallback.test.ts`.

### Added
- **Keyboard-shortcut cheatsheet in Settings → Hotkeys.** The hotkeys page previously taught only the dictation key; `Fn+T` (todo) was surfaced nowhere in-app. Added a read-only, grouped cheatsheet (Core / Routing / Navigation / Focus / Privacy) sourced from `keybindings-pure.js` (`DEFAULT_KEYBINDINGS`) so it can't drift from the real bindings. `src/components/SettingsPage.tsx`.
- **NVIDIA Parakeet TDT 0.6B v2 (English) STT model.** Added the English-optimized Parakeet v2 (`sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8`, ~482 MB) alongside the multilingual v3. Same on-device TDT transducer layout (encoder/decoder/joiner/tokens) as v3, so it drops into the existing sherpa-onnx runtime; URL verified (HTTP 206). `src/models/modelRegistryData.json`.
- **Permissions are now manageable in Settings.** Mic, Accessibility, and System Audio status + grant buttons now live in Settings → Privacy & Data (previously reachable only during onboarding, so a user who denied had no in-app way to see status or re-grant). Reuses the onboarding `PermissionsSection`. The Accessibility troubleshooting copy now warns that the Fn routing shortcuts — not just auto-paste — stop working without it. `src/components/SettingsPage.tsx`, `src/locales/en/translation.json`.
- **Dictation indicator distinguishes Transcribing vs Polishing, with a slow-state hint.** The post-recording indicator previously showed one random dog-pun for the entire STT+polish window, so a long or cold-model run looked identical to a hang. It now shows "Transcribing…" then "Polishing…" (`audioManager` emits a new additive `onProcessingPhase` signal when the reasoning step starts) and, after ~8 s of processing, "Still working…". `src/helpers/audioManager.js`, `src/hooks/useAudioRecording.js`, `src/App.jsx`.
- **Transcription model picker: one click selects-and-downloads, plus language labels.** Clicking a not-yet-downloaded model did nothing — you had to find a separate Download button — so the default `small` model (which isn't bundled) looked selected but never ran, and dictation silently fell back. Now clicking any model card downloads it if needed and activates it when ready (your current model keeps working meanwhile via the STT fallback above). Whisper cards also show a **Multilingual / English** label so a bilingual user doesn't pick an English-only model (e.g. `distil-*`) and lose Chinese. `src/components/TranscriptionModelPicker.tsx`.

### Accessibility
- **Toasts and the dictation indicator are now screen-reader accessible.** The toast viewport is a labeled `role="region"`; each toast is a `role="status"` (or `role="alert"` for errors) live region with `aria-atomic`, so messages (mic denied, offline, copied, polished, …) are announced instead of silent. The floating indicator's status text is a `role="status"` `aria-live="polite"` region, the mic button gets a state-reflective `aria-label`, and the rapidly-updating live-transcript preview is `aria-hidden` to avoid char-by-char spam. `src/components/ui/Toast.tsx`, `src/App.jsx`.

## [1.13.0] - 2026-05-18 — Polish Architecture Consolidation + Speed Wins

### Refactor
- **Consolidated text polish onto OpenWhispr's canonical reasoning path.** WhisperWoof previously shipped a parallel polish stack (Ollama backend, BYOM panel, 5 presets, custom-prompt textbox, free-text model field) layered on top of OpenWhispr's existing Intelligence panel (model picker with downloads, Prompt Studio, llama-server backend). Two overlapping UIs, two overlapping backends, only one of which actually ran on dictation. Removed the duplication: dictation polish now flows through `audioManager.processTranscription` → `ReasoningService.processText` → llama-server, gated by Intelligence > "Enable text cleanup". The "Polish (Ollama)" section is gone from WhisperWoof Settings; cleanup is configured in Intelligence + Prompt Studio.
- **Eliminated double polish.** `useAudioRecording.js` was calling `whisperwoofOllamaPolish` after `audioManager.processTranscription` had already polished the transcript — wasting ~3-4s every dictation on a redundant inference pass. Removed.
- **Routed CommandBar (Cmd+K), file-import, and meeting-end polish through `ReasoningService`.** Three remaining production callers were still on the parallel WhisperWoof Ollama polish stack — `CommandBar.tsx` (`/note` route + default paste-at-cursor) called `whisperwoofOllamaPolish` directly, and the `whisperwoof-import-audio` + `whisperwoof-meeting-end` IPC handlers in `ipcHandlers.js` invoked `polishWithOllama` inline. All three now use the canonical `cleanupPrompt` and the user's `useReasoningModel` setting. CommandBar mirrors `audioManager.processTranscription` directly. The two IPC handlers return raw transcripts and save with `polished: null`, leaving polish as a renderer-layer concern (clean separation: IPC handles audio→text; polish is a UI setting that may not even be enabled). Deleted the now-dead `whisperwoof-ollama-polish` IPC handler and the `whisperwoofOllamaPolish` preload binding. The legacy Ollama polish stack is retained only because `src/whisperwoof/bridge/tuning-bench.js` (dev-only preset-comparison bench) still uses it directly.

### Fixes
- **Reverted overzealous polish prompt rewrite (commit `dddf61f87`).** The added "PARAGRAPH SEPARATION: detect topic changes" and "do NOT collapse" rules caused small Ollama models (`llama3.2:1b/3b`) to duplicate paragraphs, apply random Title Case, prepend "Here is the cleaned-up version:" preambles, and refuse simple inputs. Restored the simpler pre-rewrite prompts; tests now guard against re-introducing the offending rules.
- **Ollama model fallback** in `llm-providers.js` — when the configured Ollama model isn't installed, polish silently 404'd. Now pre-checks `/api/tags` (cached 30s) and falls back to a ranked list of preferred models (`qwen2.5:3b → llama3.2:3b → ... → llama3.2:1b`) with a clear log warning. Bumped Ollama timeout 5s → 15s for cold-start of 1B-3B models on Apple Silicon.

### Performance
- **llama-server pre-warm at startup.** When `sync-startup-preferences` fires (on app boot via `useSettings` mount), if local reasoning is enabled, `modelManager.prewarmServer(modelId)` starts loading the model in parallel with whatever else is happening — saving ~10-15s on the first dictation after launch. Idempotent (`serverManager.start` returns early if already running).
- **Skip polish for short transcripts.** Dictations under 25 characters now short-circuit before the reasoning round-trip — LLM cleanup on text this short usually returns the input unchanged and just adds latency. Tested: a 15-char dictation that previously paid the full polish round-trip (13s cold / ~500ms warm) now skips it entirely. Threshold overridable via `POLISH_SKIP_CHARS` env var.
- **Polish timeout + raw fallback (3s cap).** Wrapped `ReasoningService.processText` in `Promise.race` with a 3s default timeout. On timeout (cold-starting model, stalled provider, etc.), the caller catches and falls back to the raw transcript — better to ship raw fast than block dictation. Threshold overridable via `POLISH_TIMEOUT_MS`.
- **Surface env-write persistence failures.** The `_syncStartupEnv` handler was silently catching `saveAllKeysToEnvFile` errors — a real persistence bug observed on 2026-05-17 (user's `.env` hadn't been updated in a month despite reasoning settings being active) was invisible in logs. Replaced `.catch(() => {})` with a `debugLogger.warn` so future failures become diagnosable. When the userData `.env` doesn't get written, every subsequent boot loses pre-warm (main.js gates on `REASONING_PROVIDER` being present).

### Tests
- 53 test files / 963 tests — all green.

## [1.12.0] - 2026-04-21 — Live Transcript Ticker + Meeting Hotkey Removal

### New Features
- **Live transcript ticker in floating indicator** — when using a streaming STT provider (Deepgram or OpenAI Realtime), the floating indicator now shows your words streaming in real-time as you speak, replacing the static "Listening..." label. Text flows right-to-left with a fade mask — newest words on the right, older words scroll off the left edge. Falls back to "Listening..." for batch mode (local Whisper). Togglable in Settings > WhisperWoof > Indicator > "Show live transcript" (default: ON).

### Fixes
- **Removed meeting hotkey (Cmd+Shift+N conflict)** — the global meeting hotkey conflicted with browser incognito window shortcuts and caused unexpected window resizes. Meeting detection is already automatic via calendar events, process detection, and mic activity — the manual hotkey was redundant. Any previously saved meeting hotkey is cleared on startup. The Meeting Mode Hotkey section has been removed from Settings.

### Tests
- 46 test files / 882 tests — all green.

## [1.11.0] - 2026-04-14 — Hotkey Fix + Plugin Setup + Obsidian Integration + Zero TS Errors

### New Features
- **Fn+letter key consumption via CGEventTap** — rewrote `macos-globe-listener.swift` from `NSEvent.addGlobalMonitorForEvents` (read-only) to `CGEventTapCreate` with `headInsertEventTap`. When Fn is held, routing key presses (T/N/P) are consumed before reaching the focused app. No more "ttttt" typed into text fields. Falls back to the original read-only monitor if Accessibility permission is not granted.
- **Fn+N now actually saves markdown** — previously Fn+N and Fn+P silently fell through to paste-at-cursor. Both routes now have real dispatch handlers: Fn+N calls `whisperwoofSaveMarkdown` (saves `.md` file with toast confirmation), Fn+P tags entry for project routing.
- **Fn+letter combos force push-to-talk** — regardless of global activation mode (push vs tap/toggle), Fn+letter combos always behave as hold-to-record, release-to-stop. Plain Fn still respects the user's activation mode preference.
- **Guided plugin setup flow** — toggling a plugin ON for the first time shows an inline setup card with instructions, a link to the service's developer portal, a password-masked API key input, and a test button. Works for all 5 first-party plugins.
- **TickTick plugin added** — was missing from the default plugin list despite having permission definitions and MCP server code. Now shows alongside Todoist, Notion, Calendar, and Slack.
- **Markdown notes with YAML frontmatter** — saved notes now include `title`, `date`, `source`, and `app` frontmatter for Obsidian compatibility.
- **Notes directory configurable via UI** — Settings > Notes > "Change Folder" opens a native macOS folder picker. Point to your Obsidian vault or iCloud folder. Persisted in `whisperwoof-settings.json`.
- **Mando head in route toasts** — Fn+T (clipboard), Fn+N (note), Fn+P (project) toasts now show the Mando mascot head as an icon. Toast component gained an `icon` prop.

### Fixes
- **All 15 `debugLogger.error("msg:", error)` sites in `ipcHandlers.js` now log actual error messages** instead of `{}`. Error objects don't JSON-serialize (message/stack aren't enumerable), so every caught error rendered as an empty object.
- **Plugin default list auto-merges** — existing saved plugin files automatically gain new default plugins (like TickTick) and backfill setup metadata on load. No manual reconfiguration needed.

### Refactor
- **Test-truthfulness refactor: 31 of ~35 files done (all buckets complete).** Bucket C: 6 more files wired to real source (`app-automation`, `conversation-memory`, `streaming-manager`, `daily-digest`, `entry-chains`, `entry-templates`). Bucket D: `vad` (Pattern 1) and `telegram-sync` (Pattern 2) refactored. `smart-clipboard` documented as not-feasible (inline SQL needs `better-sqlite3`).
- **TypeScript strict-mode errors: 313 to 0.** Fixed all errors across 30+ files: type annotations on mock objects, non-null assertions on array access, removed 23 stale `@ts-expect-error` directives, added `Window.electronAPI` type declaration, fixed `ModelAdvisor` record access, `TuningBench` DP array types, `SmartClipboard` board color access.

### Tests
- 44 test files / 808 tests (up from 800). Zero regressions.

## [1.10.0] - 2026-04-12 — Engineering Cleanup + Security Fix + Latency Infra + Upstream Catch-Up

### Website
- **Combined "floating assistant" + "raw voice in, polished text out" demo sections** into one condensed mock-window card with Mando head, waveform, raw input, and polished output all in a single visual. Removed the separate "Meet your floating assistant" preview section.
- **Unified features grid**: removed "Mando's ears" card, converted from mixed 3-column with wide-span cards to a clean 2-column, 4-row grid with 8 equal-size cards.
- **Fixed JS crash**: `querySelector('.demo-box')` returned null after the section merge, crashing the IntersectionObserver setup and breaking all scroll-reveal animations on the entire page.

### Fixes (app)
- **Distil model download broken**: Distil Large V3 and V3.5 were missing `expectedSizeBytes` in the model registry, so the download config computed `NaN` for the file size, breaking disk-space checks and silently aborting the download. Added the numeric field.
- **Wrong provider icon**: all local Whisper models showed the OpenAI ChatGPT logo. Changed to the open-source whisper icon since these are GGML community binaries from `ggerganov/whisper.cpp`, not official OpenAI distributions.

### New Feature: Pipeline Latency Instrumentation (infra)
- **LatencyTracker module** (`src/whisperwoof/core/latency/`) — pure TypeScript class that collects `performance.now()` marks at each pipeline stage. Injectable `Clock` interface so the bench harness and unit tests can use deterministic fake clocks. Typed `PipelineStage` enum (`hotkey` → `micOpen` → `micStop` → `sttStart` → `sttEnd` → `polishStart` → `polishEnd` → `pasteStart` → `pasteEnd`) and a `PipelineTimings` interface for the flat, persistable record.
- **`useAudioRecording.js` instrumented** — a tracker is created on hotkey fire, marked through every stage boundary, and finalized when the capture completes. The full `PipelineTimings` record (speaking duration + STT + polish + paste + perceived latency + total) is now persisted to `bf_entries.metadata.timings` and logged to the console with a PASS/OVER label against the 500ms perceived-latency budget. `durationMs` (previously a TODO null) is now populated with the speaking duration.
- **14 unit tests** covering the full LatencyTracker lifecycle: happy-path capture, polish-skipped capture, snippet-short-circuit capture, negative-duration clamping, partial marks, and the 500ms budget gate.
- **No UI dashboard yet** — display surface will be designed in a follow-up scope discussion. The infra collects and persists; the UI reads later.

### Security
- **Settings export was leaking every API key** (caught by the test-truthfulness refactor). The inline `stripApiKeys` in `bridge/settings-export.js` used `String.includes("apiKey")` (lowercase `a`) as its secret marker. The app stores real keys as `openaiApiKey`, `anthropicApiKey`, `groqApiKey`, `geminiApiKey`, `mistralApiKey`, `customTranscriptionApiKey`, `customReasoningApiKey` in `src/stores/settingsStore.ts` — every one has a capital `A` after the provider name. `"openaiApiKey".includes("apiKey")` returns **false**, so the filter silently matched **none** of the real keys the app writes. Any user who exported their settings got a plaintext dump of every API key they'd configured. Fixed: the pure module now lowercases keys before matching and uses an expanded marker list (`apikey`, `api-key`, `api_key`, `token`, `secret`, `bearer`). The old test hid the bug by testing against a fictitious `"whisperwoof-openai-api-key"` naming convention the app never uses.

### Fixes
- **Language detection regression**: `SCRIPT_PATTERNS` in `bridge/language-detect.js` were declared without the `/g` flag, so `String.match(pattern).length` was always 1 and the `ratio > 0.15` gate never triggered — production `detectLanguage` silently returned English for every non-Latin-script string. Caught by the test-truthfulness refactor.
- **Virtual scroll perf**: `EntryRow` in `WhisperWoofHistory.tsx` was a plain function component with an unstable inline `onSelect` arrow, so every scroll re-rendered every visible row. Wrapped in `React.memo` and pass `setSelectedId` directly (stable by React's `useState` contract).
- **Project integration N+1**: `WhisperWoofProjects.tsx` fired one IPC call per project to fetch integration targets. Replaced with a single batched `whisperwoof-get-project-integrations` handler that returns the full `projectId → target` map in one SQL query.
- **SmartClipboard demo data leak risk**: the IPC-unavailable branch in `SmartClipboard.fetchData` seeded demo boards/snippets. Safe by accident in production but one preload bug away from leaking — now gated behind `import.meta.env.DEV` with a real error message in production.
- **STT config error at boot**: `get-stt-config` threw `"No session cookies available"` on every boot for any user not signed into OpenWhispr cloud — i.e., the whole local-first target audience — and each of three `useAudioRecording` hook instances (dictation / control panel / sidebar) logged the error. The log showed `{}` because `debugLogger.error("msg:", errorObj)` doesn't serialize Error objects (message / stack aren't enumerable). Fixed: "not signed in" is now a clean non-error return, and real errors log `error.message` via template literal. Same `"msg:", error` pattern exists in 17 other places across `ipcHandlers.js` — flagged for a follow-up sweep.

### Refactor
- **Deleted unused `SqliteProvider` class** (636 lines). The runtime has always used `better-sqlite3` directly in `bridge/app-init.js`; the class was only imported by its own (now-deleted) test file. Corrected `CLAUDE.md` / `CONTRIBUTING.md` to describe the actual architecture.
- **Test-truthfulness refactor, 23 of ~35 files**: ~35 test files previously defined their own inline copies of production logic, so regressions in real code would ship green. 23 files now import from the real source — either via direct import (when the bridge module is load-safe) or by extracting a `*-pure.js` sibling (when the bridge crashes at load because of top-level `app.getPath`). Files wired: `snippet-hotkeys`, `context-detector`, `snippets`, `style-learner`, `privacy-lock`, `backtrack`, `language-detect`, `llm-providers`, `voice-commands`, `smart-reply`, `vibe-coding`, `recurring-capture`, `settings-export`, `webhooks`, `analytics`, `focus-mode`, `entry-tags`, `auto-tagger`, `semantic-search`, `screen-context`, `keybindings`, `intent-capture`, `vocabulary`. **Bucket B and Bucket C batches 1–4 are complete.** Remaining 12 files tracked in `docs/test-truthfulness-refactor.md`.
- Extracted `validateConfig(config)` as a pure exported helper in `bridge/llm-providers.js`; `polishWithProvider` now delegates to it instead of duplicating the registry lookup and API-key gate inline.
- **Webhook security helpers now live in one place.** `buildPayload`, `signPayload` (HMAC-SHA256), `matchesFilters`, and `validateWebhookUrl` moved from inline copies inside `bridge/webhooks.js` into `bridge/webhooks-pure.js`. Production delegates; tests import the real helpers. Added explicit SSRF-guard assertions against `file://` / `data:` / `ftp://` URLs plus a hand-computed HMAC baseline so any future change to the signing algorithm or serialization trips the suite.
- **Analytics math now shared**: `computePolishStats`, `computeStreaks`, `fillHourGaps`, `extractCommandName`, `extractSnippetTrigger`, `getEmptyDashboard` moved to `bridge/analytics-pure.js`. Production SQL queries fetch raw rows from `bf_entries`, then hand them to the pure helpers. Tests exercise the same math instead of a parallel JS re-implementation.
- **Focus-mode transformations are pure.** `SPRINT_PRESETS`, `validateDuration`, `createSessionObject`, `appendEntryToSession`, `markSessionEnded`, `computeFocusStats`, `computeActiveSessionView` moved to `bridge/focus-mode-pure.js`. `bridge/focus-mode.js` keeps the module-level `activeSession` + disk persistence but every session transformation goes through the pure module. Tests now assert deterministic behavior by passing explicit `now` timestamps.
- **Entry-tag validation unified.** `validateTagName` + `DEFAULT_TAG_COLOR` + `MAX_TAG_NAME_LENGTH` moved to `bridge/entry-tags-pure.js`. Production `createTag` / `updateTag` delegate. Dropped the previous in-memory mock tests (`isUnique`, `getEntriesByTag`, `getEntryTags`, `computeStats`) since production is SQL-only and those tests were asserting against a parallel JavaScript re-implementation, not real behavior.
- **Bucket C batch 2 wired 3 load-safe bridge modules via direct import** (no `-pure.js` extraction needed, same pattern as earlier `context-detector` / `voice-commands` / `smart-reply`): `auto-tagger` (keyword rule matching + `KEYWORD_RULES` registry), `semantic-search` (TF-IDF `tokenize`/`termFrequency`/`inverseDocumentFrequency`/`tfidfVector`/`cosineSimilarity` + `STOP_WORDS`), `screen-context` (`detectScreenCommand` + the 6-command `SCREEN_COMMANDS` registry). All three already exported every pure helper — the old tests just never imported them. Added a new regression guard for screen-command vs voice-command disambiguation so a future regex change to one side can't silently start shadowing the other.
- **Bucket C batch 3**: `keybindings` (Pattern 2 — extracted `DEFAULT_KEYBINDINGS` / `CATEGORIES` / `KEY_COMBO_PATTERN` / `isValidKeyCombo` / `mergeWithOverrides` / `detectConflict` / `validateKeybindingBundle` into `bridge/keybindings-pure.js`; production `rebindAction` and `importKeybindings` now delegate), `intent-capture` (Pattern 1 direct import — `detectRambling`, `getIntentPrompt`, `getOutputModes`, `RAMBLING_SIGNALS`, `OUTPUT_MODES`). Added a new assertion that every `RAMBLING_SIGNALS` entry carries the `/g` flag — without it `String.match` would return only the first hit and the density heuristic would silently underreport (same class of bug as the `language-detect` regression caught in batch 2).
- **Bucket C batch 4**: `vocabulary` (Pattern 2 — extracted `filterVocabulary` / `isDuplicateWord` / `flattenSttHints` / `computeVocabularyStats` / `planVocabularyImport` / `MAX_ENTRIES` into `bridge/vocabulary-pure.js`). Production `getVocabulary` / `addWord` / `importWords` / `getSttHints` / `getVocabularyStats` now delegate. `planVocabularyImport` takes `nowIso` and `idFactory` as dependency-injected arguments so tests can be deterministic — this is the first of the pure extractions to need explicit time/id injection, a good template for the remaining Pattern 2 files that generate timestamped records.

### Upstream catch-up (cherry-picked from `OpenWhispr/openwhispr`)
Full upstream merge deferred to its own session (182 commits behind, heavy overlap on `ipcHandlers.js` / agent / meeting components). These five additive commits landed cleanly:
- **Security**: `brace-expansion` 1.1.13 security backport
- **Security**: `@xmldom/xmldom` 0.8.12 bump
- **Security**: `JSON.parse` result type-validation in `src/config/prompts.ts` custom prompt loader
- **Local models**: Gemma 4 E2B + E4B added to the local model registry (+ translations)
- **Local models**: Gemma 4 31B + 26B MoE added to the local model registry (+ translations)

### Tests
- 44 test files / 800 tests (up from 744 — net gain from real-source assertions in the refactored tests + 14 new latency tracker tests; zero regressions)

## [1.9.0] - 2026-04-08 — Meeting Safety + Agent Fixes + Reliable Detection

### Meeting Recording — Crash-Safe Audio
- **Local audio buffer** — mic + system audio written to 5-minute rotating WAV files on disk. Network drop or crash no longer loses meeting audio.
- **Transcript checkpoints** — partial transcript saved to SQLite every 60 seconds. At most 60s of transcript lost on failure.
- **WebSocket reconnection** — automatic reconnect with exponential backoff (1s → 16s) when OpenAI Realtime stream drops.
- **Session rotation** — proactively rotates WebSocket at 25 minutes to avoid OpenAI's ~30-minute session limit.
- **Auto-start option** — new `meetingAutoStart` setting to begin recording automatically when a meeting is detected.
- **Unified meeting bridge** — replaced in-memory-only segment accumulation with checkpoint-backed persistence.

### Meeting Detection — Granola-Style Reliability
- **Persistent notifications** — meeting prompt stays on screen until user acts (removed 30-second auto-dismiss).
- **Calendar pre-notification** — shows custom overlay ~90 seconds before scheduled meetings, not just at start time.
- **Unified notification path** — calendar events now use the same custom overlay with Start/Dismiss buttons (replaced easy-to-miss native OS notification).
- **Confidence-based thresholds** — 2-second mic threshold when Zoom/Teams/Webex detected running, 8-second threshold otherwise (reduces false positives from Siri, voice search).
- **Calendar overrides cooldown** — imminent calendar event bypasses the 5-minute dismiss cooldown.
- **Process detection feeds audio detector** — running meeting apps lower the sustained audio threshold for faster detection.

### Agent Mode — Bug Fixes
- **Conversation race condition fixed** — rapid speech no longer creates duplicate conversations (mutex guard).
- **LLM streaming cancellation** — "New Chat" and close now abort in-flight LLM requests via AbortController.
- **Smart auto-scroll** — chat only scrolls to bottom when user is near the bottom (within 120px). Reading history during streaming no longer jumps.
- **Stale message ref fixed** — LLM context now always includes the current user message.
- **Agentic actions tests fixed** — tests now import from source module instead of duplicating the implementation (tests had already diverged).

### Polish
- **UpcomingMeetings "Now" indicator** — updates every 30 seconds instead of never refreshing after mount.
- **Deduplicated AgentState type** — exported from AgentOverlay, imported by AgentInput.
- **Empty streaming state** — shows loading dots instead of an empty bubble with a blinking cursor.

### Tests
- 744 tests across 43 files (was 729). 78 new meeting tests + 15 new agentic action tests. Zero regressions.

## [1.8.0] - 2026-04-06 — Voice Style + Memory + Eval System + STT Providers

### Voice Style (Pipeline Tuning)
- **Voice Style bench** — record audio, compare STT models × polish presets × LLMs side-by-side
- **Audio playback** — play back recorded samples before running comparisons
- **Ideal output scoring** — type what perfect output looks like, variants scored via WER

### Eval System
- **Thumbs up/down** on every transcription in history — builds a personal quality dataset
- **Persistent eval sets** — rated entries saved with audio to `~/.config/WhisperWoof/eval-audio/`
- **Benchmark mode** — load eval set in Voice Style, test new configs against known-good samples

### Memory (Context-Aware Vocabulary)
- **Per-app vocabulary** — tracks which words you use in VS Code vs Slack vs Mail
- **Auto-learn from corrections** — edit a transcript and Memory learns the right word
- **Activity heatmap** — GitHub-style contribution graph on the home page

### New Local STT Models
- **Distil-Whisper Large V3** — 6x faster than Large V3, within 1% WER, 756MB (English-optimized)
- **Distil-Whisper Large V3.5** — latest distilled model, best speed/quality ratio, 756MB
- Both are GGML format, work with existing whisper.cpp server — no new runtime needed
- 8 total local models: tiny, base, small, medium, large, turbo, distil-large-v3, distil-large-v3.5

### UX Polish
- **Custom modes** — create your own polish presets with custom prompts (Superwhisper's $249 feature, free)
- **Sidebar cleanup** — grouped into Primary / Tools / System sections
- **Compact indicator** — full/compact/dot modes for the floating widget
- **Model auto-download** — missing whisper model triggers automatic download of tiny (75MB)
- **Storage Manager** — disk usage, batch delete with confirmation, export, orphan cleanup
- **Fun processing verbs** — "Fetching your words...", "Sniffing out the meaning..."
- **Home page redesign** — greeting, hero stat, activity heatmap, fun facts

### Performance
- **Memory reduced from ~5GB to ~200MB** — whisper-server idle timeout, background throttling, stale process cleanup
- **Multi-monitor widget** — follows cursor to correct display dynamically

### Fixes
- IPC channel collision between voice snippets and Smart Clipboard
- Retry transcription now works after downloading models
- AirPods audio fix (pauseMediaOnDictation default true)
- 2 critical runtime bugs in whisper auto-download fixed

## [1.7.0] - 2026-03-31 — Smart Clipboard + Visual Refresh

### Smart Clipboard
- **Kanban snippet boards** — organize reusable text into named, colored boards (drag-and-drop ready)
- **Snippet cards** — title, content, source tracking (human/AI/voice), hotkey assignment (⌘⇧1-9)
- **Frequency tracking** — automatic use count + last-used timestamp on every copy
- **Full CRUD** — create/edit/delete boards and snippets, inline editing, cascade delete
- **IPC bridge** — 9 bridge functions, 9 IPC handlers, 9 preload methods connecting UI ↔ SQLite
- **18 storage tests** covering board CRUD, snippet CRUD, cascade, cross-board moves, immutability

### Visual Refresh
- **Website redesign** — Mando mascot SVGs, glassmorphism nav, bento grid features, paw print animations
- **App icon** — Mando's head illustration (replaces old blue OpenWhispr icon)
- **App branding** — sidebar, welcome, verification screens use Mando SVG
- **README** — hero image, badges, feature tables, visual how-it-works, roadmap
- **GitHub metadata** — description, 12 topic tags, homepage, discussions enabled, social preview
- **Accessibility** — WCAG AA contrast, ARIA labels, skip-link, focus styles, prefers-reduced-motion
- **Security** — rel=noopener, innerHTML→template clone, visibility-based interval cleanup

## [1.5.0] - 2026-03-30 — Intelligent Voice Interface

Phase 10: 4 features. 624 tests across 38 files. 60 PRs. 71 features total.

### Phase 10: Intelligent Voice Interface
- **Screen context** — read selected text via Accessibility API, 6 commands (summarize/explain/reply/translate/simplify/bullets)
- **Agentic actions** — voice-triggered calendar/slack/todoist/notion/email via MCP plugins with LLM param extraction
- **Conversation memory** — query your voice history by speaking ("what did I say about the budget?")
- **App automation** — 11 voice commands to control macOS (open/switch/close/volume/dark mode/etc.)

## [1.4.0] - 2026-03-30 — Structured Capture & Workflows

Phase 9: 4 features. 562 tests across 34 files. 55 PRs. 67 features total.

### Phase 9: Structured Capture
- **Entry templates** — 5 built-in (standup, meeting, bug, email, update) + custom, section-by-section voice fill
- **Smart reply drafting** — 4 modes (email/slack/comment/general), app-aware mode, reply intent detection
- **Recurring capture** — cron-style scheduler, 4 presets, weekday/time config, template+tag linking
- **Entry chaining** — SQLite parent-child links, tree traversal, cycle detection, branching, chain stats

## [1.3.0] - 2026-03-30 — AI Intelligence Layer

Phase 8: 4 AI-powered features. 497 tests across 30 files. 50 PRs.

### Phase 8: AI Intelligence
- **Daily/weekly AI digest** — auto-summarize all entries with LLM (key topics, action items, decisions)
- **Webhook integration** — Zapier/n8n compatible, HMAC signing, retry with backoff, delivery log
- **Smart auto-tagging** — 10 keyword categories + LLM fallback, scored suggestions
- **Semantic search** — TF-IDF cosine similarity, find entries by meaning not just keywords, zero dependencies

## [1.2.0] - 2026-03-30 — Unique Differentiators

4 features that no competitor has. 431 tests across 26 files.

### Phase 7: Unique Differentiators
- **Focus mode** — voice-powered productivity sprints (5 presets, entry tracking, completion stats, streaks)
- **Entry tagging** — user-defined labels with many-to-many SQLite relations, bulk ops, color, stats
- **Privacy lock** — zero-network mode that blocks all cloud URLs, forces Ollama-only, disables analytics
- **Keybinding customization** — rebind 12 actions across 5 categories, conflict detection, export/import

## [1.1.0] - 2026-03-30 — Competitive Parity + Power User + Advanced

15 features across 3 phases. 360 tests. Full competitive parity with Wispr Flow, SuperWhisper, Aqua Voice, DictaFlow, VoiceInk, and Willow Voice.

### Phase 4: Competitive Parity
- **Context-aware per-app polish** — auto-detects frontmost app (40+ apps), selects optimal polish preset (Slack → casual, VS Code → structured, Mail → professional)
- **Voice editing commands** — 10 commands (rewrite, translate, summarize, fix, shorten, expand, simplify, make [adjective], format as list, format as email)
- **BYOM (Bring Your Own Model)** — 4 LLM providers: Ollama (local), OpenAI, Anthropic, Groq
- **Adaptive learning** — few-shot style examples from user edits, injected into polish prompt
- **Voice snippets** — trigger phrases expand to saved text (exact/prefix/fuzzy matching)
- **Telegram companion** — mobile voice capture via Telegram bot, synced to desktop inbox

### Phase 5: Power User
- **Backtrack correction** — resolves mid-sentence self-corrections ("no wait", "I mean", "scratch that")
- **Custom vocabulary** — categories, pronunciation alternatives, STT hints, bulk import/export
- **Voice Activity Detection** — RMS energy analysis, auto-stop on silence, audio trimming
- **Settings export/import** — portable config bundle with API key stripping
- **Usage analytics** — entries/day, source breakdown, polish stats, top commands, streaks, busiest hours

### Phase 6: Advanced
- **Multi-language auto-detection** — 22 languages via script + word-frequency heuristics
- **Vibe coding** — voice-to-code for IDEs (12 apps) and shell for terminals (5 apps)
- **Intent capture** — extracts clear intent from rambling speech (6 signal categories, 5 output modes)
- **Streaming partial results** — immutable session lifecycle, word-level diffing, WPM tracking

## [1.0.0] - 2026-03-30 — First Public Release

### Added
- MCP plugin system with @modelcontextprotocol/sdk v1.28.0
- 3 first-party MCP plugins: Todoist, Notion, Slack
- Plugin permission model (network allowlist, data type filtering)
- Project → MCP plugin dispatch (bind projects, send entries to integrations)
- Plugin management UI (enable/disable, hotkey binding)
- 109 tests across 7 test files (up from 98)

### Changed
- Version bump to 1.0.0
- Phase 2 (MCP Plugin System) complete
- Phase 3 (Polish & Ship) complete

## [0.9.0] - 2026-03-30 — Pre-release

### Added
- Mando's actual traced ear SVGs (from photo) as floating indicator
- Ear flop animation (CSS ±3° when speaking)
- Landing page (website/) with animated hero, typing effect, download link
- GitHub Release workflow (.dmg auto-built on version tags)
- Mando dark theme CSS (warm brown palette sampled from dog's fur)
- DESIGN.md with complete design system

### Changed
- Renamed BarkFlow → WhisperWoof (99 files, 10 locale files)
- Indicator: HTML img elements with CSS positioning (not SVG bezier paths)
- Version bump to 0.9.0

## [0.5.0] - 2026-03-28 — Phase 4: UX Refinements

### Added
- Search bar on Home page (filters transcripts in real-time)
- Favorites on Home page (star icon per transcript, persisted)
- Favorites filter toggle button
- Polish presets now enforce punctuation (periods, commas, sentence breaks)
- Voice/clipboard dedup (no more duplicate entries from pasted voice text)
- Startup dedup cleanup (removes historical duplicates from database)

### Changed
- Floating indicator: clean soundbar + ear silhouettes only (no dog face)
- Ears perk up when speaking, relax when idle
- No background circle on indicator button (transparent, clean)
- Home page restored as default view (user preference)

### Fixed
- "Empty entry" / "Invalid Date" in History (snake_case → camelCase mapping)
- Unicode escape `\u2026` showing as literal text in search placeholder

## [0.4.0] - 2026-03-28 — Phase 3: Polish & Ship

### Added
- Virtual scrolling for History view (handles 10K+ entries without lag)
- CONTRIBUTING.md with architecture guide and dev commands

### Changed
- Default view: WhisperWoof History (was OpenWhispr "Home")
- Removed Integrations, Support sidebar items
- Simplified user profile to WhisperWoof branding

## [0.3.0] - 2026-03-27 — Phase 2: MCP Plugins & Quality

### Added
- MCP Plugin System — PluginManager, plugin UI, config persistence
- Command Bar (Cmd+K) — prefix routing (/todo, /note, /project)
- Smart Model Advisor — recommends Whisper model based on system RAM
- Polish Presets — 5 styles (Clean, Professional, Casual, Minimal, Structured)
- Eval Framework — 8 test cases with WER/filler scoring
- WhisperWoof CI (tests + lint + macOS build)

### Fixed
- Progress bar regression during model download
- Friendly errors when large models crash

## [0.2.0] - 2026-03-26 — Phase 1: Core Features

### Added
- Ollama text polish (auto-cleans transcriptions before paste)
- Unified History (voice + clipboard with FTS5 search)
- Projects ("wandering mind" capture buckets)
- Clipboard monitoring (500ms polling, dedup)
- File import pipeline, Voice-to-Markdown (Fn+N)
- Dog ear indicator (centered, amber brand)
- WhisperWoof settings, Meeting recording bridge
- Learning mode toast (first 20 captures)
- StorageProvider + SqliteProvider + Pipeline orchestrator
- 70 unit tests

### Fixed
- Intermittent whisper server failure, macOS hotkey validation

## [0.1.0] - 2026-03-25 — Phase 0: Fork & Foundation

### Added
- Forked OpenWhispr v1.6.6, security hardening (CSP, validation)
- 620+ string rebranding, Pro upsell removed (-858 lines)
- WhisperWoof directory structure with bridge pattern
- Strict TypeScript, Vitest framework

---

*OpenWhispr inherited changelog below:*

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.6.6] - 2026-03-19

### Added

- **Native macOS System Audio Tap**: CoreAudio Tap API for direct system audio capture — eliminates the need for screen recording permission on macOS 14.2+
- **TipTap Rich Text Editor**: Migrated notes editor from plain Markdown to TipTap with Obsidian-style live preview — hides Markdown syntax except on the cursor line, with rich text rendering for enhanced and transcript views
- **Dual-Channel Meeting Transcription**: Separate mic and system audio channels with chat bubble UI for speaker-differentiated meeting transcripts
- **Meeting Segment Timestamps**: Persist segment timestamps in saved meeting transcripts with chronological ordering
- **Meeting-Specific AI Prompts**: Meeting notes generation now uses speaker-aware prompts for better context in generated summaries
- **KDE Wayland Native Shortcuts**: Native global shortcut support for KDE Plasma on Wayland using D-Bus, matching the existing GNOME and Hyprland approach (#486)
- **Mistral Nemo 12B and Gemma 3 12B**: Added to local model registry for on-device inference (#483)
- **Post-Login Permissions Gate**: Returning users now see a permissions check after login to ensure mic and system audio access

### Changed

- **Unified Notes Recording**: All notes now use dual-stream transcription with simplified recording UX — always saves to transcript
- **Notes Tab Rename**: Renamed "Raw" tab to "Notes" and default to it during meetings
- **Shared Note Title Generation**: Extracted `generateNoteTitle` utility for consistent auto-titling across meeting and regular notes
- **Simplified Permission Buttons**: Consolidated permission prompts to a single "Grant Access" action (#490)
- **screenRecording → systemAudio Rename**: Renamed `screenRecording` references to `systemAudio` across the codebase for clarity
- **macOS 15+ System Audio Consent**: Trigger the native system audio consent dialog on macOS 15+ instead of the legacy screen recording prompt
- **Improved Notes Output**: Better generate notes output format and auto-title generation
- **Update Notification Polish**: Improved update notification transparency, icon, and copy
- **Permission Re-validation**: Re-validate mic and system audio permissions against the OS on component mount

### Fixed

- **Gemini Agent Streaming**: Route Gemini agent streaming to the correct API endpoint
- **Windows Mic Volume Mutation**: Disable browser AGC to prevent Windows mic volume being permanently altered (#476)
- **Linux Mono Transcription**: Request stereo recording to prevent mono transcription failure on Linux
- **Meeting Bluetooth Audio**: Detach meeting AudioContexts from output device for Bluetooth compatibility; fix system audio loopback silence
- **Meeting Detection Suppression**: Suppress meeting detection notifications when meeting mode is already active
- **Windows Paste Modifier Keys**: Release held modifier keys before `SendInput` paste on Windows
- **Meeting Session Reset**: Reset meeting audio send counts between sessions
- **Meeting Hotkey Behavior**: Meeting hotkey always opens a new meeting regardless of current view
- **STT Config Auth Timing**: Retry STT config fetch before recording when auth isn't ready on mount
- **Hotkey Restore on Failure**: Restore previous hotkey on registration failure
- **KDE Wayland Hotkeys**: Force XWayland on KDE Wayland to fix hotkey registration
- **Streaming Dictation Commands**: Use TipTap editor commands for streaming dictation input
- **Google OAuth Onboarding**: Fix Google OAuth users skipping onboarding flow
- **Realtime Dictation Default**: Default streaming provider to openai-realtime for dictation; respect sttConfig dictation mode for realtime models
- **KDE Plasma Overlay**: Fix KDE Plasma hotkey and overlay window behavior — scoped window type changes to KDE only, preserving GNOME behavior (#491)
- **Cleanup Prompt Refusal**: Fix cleanup prompt refusing to output command-like transcriptions (#478)
- **KDE Wayland Clipboard Paste**: Replaced busy-wait with sleep and clean up temp file for KDE Wayland paste (#455)
- **GNOME Agent Hotkey**: Register agent hotkey as independent GNOME Wayland keybinding slot (#436)
- **Agent Hotkey Conflict Warning**: Show conflict warning when agent hotkey duplicates another mode
- **Meeting Hotkey Registration**: Await async `registerSlot` for meeting hotkey registration
- **Media Pause During Dictation**: Prevent paused media from being unpaused during dictation (#419)
- **Meeting Chat Scroll Overlap**: Fix meeting system audio transcription and chat scroll overlap
- **macOS Media Remote Bundle**: Include macos-media-remote in extraResources (#487)
- **NSAudioCaptureUsageDescription**: Restore plist entry and increase audio probe timeout

### Security

- **undici CVE-2026-1526**: Bump undici to 6.24.1 to fix request smuggling vulnerability

## [1.6.5] - 2026-03-17

### Added

- **Data Retention Toggle**: New privacy setting to control whether transcription text is retained in history (Privacy & Data settings)

### Fixed

- **Meeting Detection Reset**: Fix meeting detection not properly resetting after a meeting ends

## [1.6.4] - 2026-03-15

### Added

- **Meeting Mode Hotkey**: Dedicated hotkey to start/stop meeting transcription directly from the keyboard, independent of the dictation hotkey
- **Account Deletion**: Users can now delete their account from within the app
- **Qwen3.5 Local Models**: Added Qwen3.5 local models to the model registry; removed sub-1B models that were too small for practical use
- **Model Descriptions in Picker**: Local model picker now shows model descriptions to help users choose the right model
- **Meeting Detection Toggle**: New setting to enable/disable automatic meeting detection
- **Dependabot**: Automated weekly npm dependency updates via Dependabot
- **CodeQL Static Analysis**: GitHub Actions workflow for automated security scanning
- **Zod Dependency**: Added Zod for input validation and sanitization

### Changed

- **Multi-Monitor Floating Icon**: The dictation floating icon now appears on the monitor where the cursor is, instead of always on the primary display
- **Persistent Panel Position**: Panel start position now persists across app restarts
- **Compact Hotkey Tooltip**: Overlay tooltip uses compact modifier symbols (e.g., ⌘⇧K instead of Cmd+Shift+K), wraps for long combos, and aligns to window edge based on panel position
- **Cross-Window Settings Sync**: Settings changes now sync across all open windows in real time
- **Agent Chat Title**: Renamed agent mode window title from "Agent Mode" to "Agent Chat"
- **Windows Model Preservation**: Local LLM models are now preserved during Windows app updates instead of being deleted

### Fixed

- **Meeting Hotkey Overwrite**: Fixed meeting hotkey accidentally overwriting the dictation hotkey on save
- **Meeting Snap Timing (macOS)**: Fixed meeting mode snap timing on macOS causing incorrect window positioning
- **Meeting Detection False Positives**: Reduced false-positive meeting detection notifications
- **Hotkey Tooltip Display**: Fixed hotkey tooltip not updating after changing the hotkey in settings
- **Silence Detection Threshold**: Lowered silence detection threshold to avoid rejecting valid speech that was previously considered too quiet (#411)

## [1.6.3] - 2026-03-12

### Changed

- **System Audio Permission Clarity**: Renamed "Screen Recording" to "System Audio" across all permission prompts, onboarding, and settings — makes it clear that OpenWhispr captures other participants' audio, not your screen
- **Improved Permission Copy**: Microphone permission now reads "Captures your voice for transcription"; System Audio reads "Captures other participants' audio from calls and meetings. We never record your screen."
- **Electron 39**: Upgraded from Electron 36 to 39, which uses the CoreAudio Tap API by default on macOS 14.2+ — eliminates the purple "screen recording" indicator, the "Your screen is being observed" lock screen message, and the misleading "Screen & System Audio Recording" permission prompt. Users now see "System Audio Recording Only" instead
- **NSAudioCaptureUsageDescription**: Added the new macOS 14.2+ audio capture usage description to Info.plist, enabling the separate system audio permission dialog
- **better-sqlite3 12**: Upgraded from v11 to v12 for Electron 39 V8 compatibility
- **Localized in all 10 languages**: All permission copy changes translated across en, pt, de, es, fr, it, ru, ja, zh-CN, zh-TW

### Added

- **Hyprland Wayland Support**: Native global shortcut support for Hyprland using `hyprctl` keybindings + D-Bus, matching the existing GNOME Wayland approach (#416)

### Fixed

- **Soft Voice Recognition**: Enabled Auto Gain Control (AGC) for dictation microphone input to automatically boost quiet speech — previously disabled, now matches meeting mode behavior
- **OpenAI Realtime VAD Sensitivity**: Lowered voice activity detection threshold from 0.5 to 0.3 (both client and API) so soft-spoken audio is no longer missed
- **Speech Onset Clipping**: Increased VAD prefix padding from 300ms to 500ms to capture the quiet beginning of soft speech that was previously cut off
- **Wayland Clipboard Paste**: Fixed `wl-copy` failing silently due to 1ms `spawnSync` timeout killing the fork before it completed — increased to 50ms (#416)
- **Streaming Media Resume**: Fixed media staying paused after recording silence with "Pause media on dictation" enabled — streaming path now fires the completion callback even when no speech is detected (#429)

## [1.6.2] - 2026-03-11

### Added

- **System Audio for Notes**: Mix system audio (via getDisplayMedia loopback) with microphone input for note recordings, enabling capture of meeting audio, YouTube lectures, and other system sounds
- **Event-Driven Meeting Detection**: Replaced polling-based meeting detection with native OS event APIs (CoreAudio on macOS, WASAPI on Windows, pactl on Linux) — reduces background CPU from 5–9% to near-zero (#404)
- **Notes Onboarding**: Added screen recording permission step to the notes onboarding wizard (macOS) so users can grant permission before their first recording

### Changed

- **Auto-Enable System Audio**: System audio is now automatically enabled when screen recording permission is granted — removed the separate toggle button for a simpler recording experience
- **Deferred Transcript Display**: Recording transcript is no longer shown live during notes dictation; it appears after recording stops, matching the meeting notes flow for a cleaner experience

### Fixed

- **Windows Hotkey Stability**: Track modifier state in native keyboard hook so modifier-only shortcuts (e.g. Control+Super) are detected reliably on Windows 11; keep floating recorder interactive; prefer compiling current key-listener source over downloaded binaries
- **macOS Accessibility Permission Prompt**: Detect missing accessibility trust after startup and notify users with auto-opened Privacy settings and toast guidance — fixes silent Globe key failures on fresh installs
- **Realtime Streaming Warmup**: Fix warmup gating so initial audio is no longer silently dropped; skip redundant session config in cloud mode; handle empty-buffer commit on disconnect gracefully
- **Custom Dictionary Prompt Truncation**: Truncate custom dictionary to respect Groq's 896-char limit, preventing 400 errors on large dictionaries (#405)
- **Parakeet bzip2 on Windows 10**: Add JS fallback for bzip2 extraction when native tar fails (#406)
- **Business Plan Past-Due Check**: Include business plan in past-due subscription check

### Removed

- Removed the Monitor toggle button from the dictation widget (system audio mode is now automatic)

## [1.6.1] - 2026-03-08

### Added

- **WebSocket Streaming for BYOK Dictation**: OpenAI Realtime API streaming now works for standard dictation mode (not just meetings), enabling real-time transcription for Bring Your Own Key users
- **Unified Streaming Path**: Extended OpenAI Realtime WebSocket streaming to normal dictation, sharing the same streaming infrastructure as meeting transcription

### Fixed

- **Transcript Loss on Disconnect**: Commit audio buffer before closing WebSocket and wait for final transcript before closing, preventing lost transcriptions during disconnects
- **Dictation IPC Callbacks**: Send plain strings from streaming IPC callbacks instead of objects, fixing downstream consumers
- **Accessibility Permission Detection (macOS)**: Fix onboarding flow not detecting macOS accessibility permission correctly (#394)
- **Custom Cloud Provider Classification**: Treat Custom Cloud endpoints as self-hosted rather than third-party (#384)
- **Blocking `execSync` in Meeting Detection**: Replaced synchronous process detection with async alternative to prevent UI freezes on Windows
- **BYOK Onboarding Override**: Guard BYOK override for signed-in users and fix missing deps during onboarding (#397)
- **Windows Media Pause Toggle**: Check audio state before sending media key on Windows (#402)
- **Linux Wayland Portal Permissions**: Set desktop name on Linux for Wayland portal permissions (#389)
- **Chrome Sandbox Permissions (Linux)**: Set SUID bit on chrome-sandbox during deb/rpm install

### Changed

- Eliminated duplication and fixed style inconsistencies in dictation streaming helpers
- Cleaned up meeting detection code after the Windows input fix

## [1.6.0] - 2026-03-06

### Added

- **Agent Mode**: Glassmorphism chat overlay with real-time AI streaming — resizable window (8 edge/corner handles), dedicated hotkey, conversation history stored in SQLite, customizable system prompt, and support for all cloud/local AI providers
- **Google Calendar Integration**: Connect multiple Google accounts via OAuth 2.0 (PKCE), view upcoming meetings in the sidebar, and receive notifications when meetings are detected
- **Meeting Recording & Live Transcription**: Automatic meeting detection via process monitoring (Zoom, Teams, FaceTime) and sustained audio activity, with live transcription powered by OpenAI Realtime API over WebSocket
- **Cloud Notes with Sync**: Local-first note storage with FTS5 full-text search, folder organization, cloud sync, and semantic search — all notes are instantly searchable across title, content, and enhanced content
- **Audio Retention & Retry**: Transcription audio is now saved locally with configurable retention (default 30 days), enabling playback from history and one-click retry of failed transcriptions through the full pipeline
- **Cmd+K Command Search**: Global command palette to search across notes, transcripts, and folders with real-time results, keyboard navigation, and type-grouped display
- **Auto-Pause Media Playback**: Automatically pauses media (Spotify, Apple Music, etc.) during dictation and resumes afterward — uses MediaRemote framework on macOS, GSMTC on Windows, and MPRIS2 on Linux
- **Screen Recording Permission Flow (macOS)**: Optional onboarding step and in-app prompts for screen recording permission, required for meeting audio capture on macOS
- **Configurable Recorder Position**: Choose where the voice recorder panel appears on screen (top, bottom, center)
- **Auto-Paste Toggle**: New toggle in clipboard settings to enable/disable automatic pasting after transcription
- **Prompt Architecture Overhaul**: Centralized prompt definitions in `src/config/prompts.ts` with customizable agent system prompts
- **Dynamic Agent Window**: Agent overlay starts at full screen height with drag-to-resize support, persisted window bounds across sessions
- **Save Failed Transcriptions**: Failed transcriptions are now saved with their audio for later retry instead of being lost
- **Cloud Backup Toggle**: Unified cloud backup into a single toggle for simpler settings

### Changed

- **Removed Input Monitoring Requirement (macOS)**: Replaced CGEvent tap with NSEvent monitor for Globe/Fn key detection, eliminating the need for Input Monitoring privacy permission
- **Unified Screen Recording Permission UX**: Consolidated screen recording permission prompts across onboarding, meetings, and integrations into a consistent experience

### Fixed

- **Agent Panel Readability**: Made agent panel fully opaque for better text readability
- **Local Model Streaming**: Fixed local model support in agent streaming and resolved Metal OOM crash on macOS
- **Mic Auto-Gain**: Enabled microphone auto-gain and skip silent system audio chunks during meeting recording
- **Meeting Audio**: Fixed simultaneous system and mic audio capture for meetings
- **KDE Wayland Paste**: Fixed portal exit code 0 with no token being treated as success on KDE Wayland
- **Meeting Detection**: Suppressed false meeting detection when no active calendar meeting exists
- **OpenAI Realtime Session**: Fixed session configuration timing — now sends config after session created event with pcm16 format and VAD
- **Agent Hotkey Persistence**: Agent hotkey now properly persists to `.env` file across restarts
- **Sidebar Height**: Fixed sidebar not extending full window height
- **Empty Transcription Handling**: Silent return on empty transcription instead of pasting fallback string
- **Command Search Styling**: Fixed input styling, note type icons, sidebar spacing, and added deleted_at column support
- **Onboarding Accessibility UX**: Show device name in mic settings and improve accessibility permission guidance
- **Orphaned Trial Note**: Removed orphaned trialNote reference from free plan pricing
- **Portal-Based Tooltips**: Fixed tooltip positioning and replaced download action with reveal-in-folder
- **State-Aware Media Pause**: Don't unpause media that was already paused before dictation started
- **WebSocket Audio Buffering**: Parallelized WebSocket connection and audio capture, buffer early audio to prevent data loss at meeting start
- **Video Track Loopback**: Keep video tracks alive for loopback audio capture, remove invalid dispose call

## [1.5.5] - 2026-03-01

### Added

- **Mode-Aware File Size Validation**: Upload UI now enforces file size limits per transcription mode — local is unlimited, BYOK and Cloud free are capped at 25 MB, Cloud pro at 500 MB — with contextual messaging and CTA buttons (Create Account, Upgrade, Switch to Cloud)
- **Large File Chunking**: Files over 25 MB are automatically split via FFmpeg and transcribed in parallel with per-chunk progress reporting
- **Gemma 3 Local Models**: Added Gemma 3 (1B, 4B, 12B, 27B) to the local model registry with provider icon
- **Groq Model Updates**: Added new Groq models and removed deprecated ones (Maverick, Kimi K2 Instruct)
- **Notes Editor Formatting Shortcuts**: Cmd+B (bold), Cmd+I (italic), Cmd+E (code) keyboard shortcuts in the notes editor
- **Linux Wayland Paste Improvements**: Added ydotool support and improved wl-copy reliability for Wayland paste
- **Granular Build Scripts**: Added individual build target scripts for more flexible CI/CD

### Fixed

- **Fn/Globe Hotkey**: Fn key now correctly treated as equivalent to Globe key on macOS
- **GPU Activation**: Fixed GPU activation flow and Vulkan fallback behavior
- **Groq i18n**: Updated Groq model descriptions and added missing translations across all locales

## [1.5.4] - 2026-02-25

### Added

- **Auto-Learn Correction Monitoring**: Detects user edits after paste and automatically updates the custom dictionary with learned corrections; native text monitor binaries for macOS (AXObserver with PID-based AX targeting), Windows, and Linux (with download-first strategy and CI workflow for prebuilt binaries); undo button on auto-learned dictionary toast; dictionary settings UI with translations across all locales
- **Config-Driven STT Routing**: STT mode (batch vs streaming) now driven by `/api/stt-config` per context (dictation vs notes); streaming provider adapter map supports Deepgram and AssemblyAI, replacing hardcoded Deepgram IPC calls with a generic interface
- **Live Toggle in Notes**: "Live" toggle in NoteEditor lets users override between streaming and batch transcription for notes

### Fixed

- **STT Metadata Forwarding**: Forward complete STT metadata (`sttWordCount`, `sttLanguage`, actual Deepgram model, audio bytes, `stt_processing_ms`) and client end-to-end latency (`client_total_ms`) to API logging
- **BYOK Transcription Logging**: Fixed BYOK reasoning incorrectly suppressing transcribe logs

## [1.5.3] - 2026-02-24

### Added

- **Unified GPU Banners**: Replaced dual CUDA/Vulkan banners on the home screen with a single GPU acceleration banner; added GPU banners to Transcription Settings and AI Text Enhancement Settings
- **GpuStatusBadge Redesign**: Auto-retry flow (download → activating → GPU active) with 15s timeout, replacing confusing "CPU Only" and "Re-detect GPU" states; swapped hardcoded hex colors for `bg-success`/`bg-warning` design tokens
- **Streaming Usage Tracking**: Wired up the previously-uncalled `/api/streaming-usage` endpoint so Deepgram streaming transcriptions report word counts to the server
- **Cloud API Telemetry**: Forward STT metadata (`sttProvider`, `sttModel`, processing time, audio duration/size/format) and `clientVersion`/`clientType`/`appVersion` to all cloud API requests
- **Internationalization**: Added 15 missing i18n keys (`app.mic.*`, `app.commandMenu.*`, `app.toasts.*`, `app.oauth.*`, `notes.enhance.title`) across all 10 locale files

### Fixed

- **Windows Blank Screen**: Fixed blank screen on return from sleep/minimize by adding `render-process-gone` handler, `isCrashed()` health checks on show/tray/second-instance paths, `backgroundColor` and `backgroundThrottling` to window config, and `disable-gpu-compositing` for win32
- **IPC Echo Loop**: Broke infinite IPC bounce in floating icon auto-hide toggle by guarding the setter with an early return when the value hasn't changed
- **GPU Banner Navigation**: GPU banner "Enable GPU" button now navigates to the correct `"intelligence"` settings section instead of invalid `"reasoning"` ID
- **AI CTA Deep Link**: Replaced legacy `"aiModels"` alias with canonical `"intelligence"` section ID in the AI enhancement CTA button
- **Custom Endpoint Routing** (#311): Moved `reasoningProvider === "custom"` check to the top of `getModelProvider()` so custom endpoint models are never misrouted through built-in providers; custom models now show a neutral Globe icon
- **KDE Wayland Terminal Detection**: Detect Konsole via `kdotool` (fast path) or KWin `supportInformation` via `qdbus` (zero-install fallback) so terminals receive `Ctrl+Shift+V` instead of `Ctrl+V`
- **RAM Leak on Provider Switch**: Whisper, Parakeet, and llama-server processes now stop when switching to cloud providers, freeing loaded models from RAM
- **Streaming Usage Session Refresh**: Wrapped `cloudStreamingUsage` in `withSessionRefresh` so expired sessions auto-refresh instead of silently dropping word counts
- **Duplicate Transcription Logs**: Skip telemetry logging in streaming-usage and transcribe endpoints when reasoning is enabled (the `/api/reason` endpoint already creates the combined row)
- **Usage Cache Invalidation**: `useUsage` hook now listens for `usage-changed` events to invalidate its cache and refetch immediately after transcription
- **macOS Binary Architecture**: Added Mach-O header verification to globe-listener and fast-paste build scripts; force rebuild when architecture-specific hash file is missing; runtime architecture check before spawning binary
- **Globe Key Listener Resilience**: Auto-restart globe key listener on unexpected exit code 0 (sleep/wake invalidation); reset restart counter after sustained uptime; only treat "Failed to create event tap" as fatal
- **Parakeet Long Recordings**: Lowered max segment duration from 30s to 15s for more reliable chunked transcription; downgraded reasoning failure log from error to warn

## [1.5.2] - 2026-02-24

### Fixed

- **Reasoning Output**: Resolved empty output for Qwen3/GPT-OSS models by raising local inference minimum tokens from 100 to 512; fixed custom endpoint models misrouting by checking `reasoningProvider` setting before name heuristics
- **Google OAuth**: Added `newUserCallbackURL` to desktop Google OAuth flow for proper new user registration
- **Linux KDE Taskbar**: Prevented dictation panel from appearing in KDE taskbar
- **Intel Mac CI Builds**: Fixed binary architecture mismatch by installing x64 ffmpeg-static binary and preventing prebuild hooks from deleting x64 binaries on arm64 CI runners (#196)

## [1.5.1] - 2026-02-23

### Added

- **GPU-Accelerated Local Inference**: Vulkan (Windows/Linux) and Metal (macOS) support for llama-server with automatic CPU fallback and GPU status badge in the reasoning model selector
- **CUDA GPU Acceleration for Whisper**: NVIDIA GPU acceleration for local Whisper transcription with automatic GPU detection, upgrade banner for existing users, and shared download progress UI
- **On-Demand Vulkan Download**: Vulkan llama-server binary downloads on-demand when the user opts in, saving 40-46MB from the app installer

### Changed

- **Vulkan Llama-Server Architecture**: Switched from bundling the Vulkan binary to on-demand download into userData, mirroring the Whisper CUDA download pattern

### Fixed

- **macOS Paste Failure**: Replaced osascript-based accessibility check with Electron's native `isTrustedAccessibilityClient()` and fixed focus transfer using hide()+showInactive() instead of blur() on NSPanel (#313)
- **Windows Sherpa-onnx Extraction**: Fixed tar extraction failing on Windows due to GNU tar interpreting drive letter colons as remote host separators — now uses relative paths (#284)
- **macOS Auto-Update Architecture**: Detect Rosetta translation via `sysctl.proc_translated` so Apple Silicon users stuck on an x64 build from older releases self-heal to the native arm64 build on next update

## [1.5.0] - 2026-02-23

### Added

- **Notes System**: Full-featured note-taking built into the control panel
  - Create, edit, and organize notes with a rich Markdown editor
  - Organize notes into custom folders with a default Personal folder
  - Upload audio files for transcription directly into notes
  - Real-time dictation widget for transcribing directly into a note
  - Drag-and-drop to reorder notes and move between folders
  - Guided onboarding flow for first-time notes users
- **AI Actions on Notes**: Apply AI-powered actions to note content
  - Action picker with customizable processing prompts
  - Action manager dialog for creating and editing action templates
  - Processing overlay with live progress feedback
- **Sidebar Navigation**: Redesigned control panel with persistent sidebar
  - New `ControlPanelSidebar` replaces the old tab-based layout
  - Dedicated views for History, Notes, Dictionary, and Settings
  - Collapsible sidebar for more content space
- **Referral Program**: Invite friends to earn free Pro months
  - Referral dashboard with invite tracking and status badges
  - Email invitation flow
  - Animated spectrogram share card with unique referral code
- **New AI Models**: Added Claude 4.6 (Opus), Gemini 3 Flash, and Gemini 3.1 Pro to the model registry
- **Settings Store**: Migrated settings state management to Zustand store for better performance and shared access across components
- **Note Store & Action Store**: New Zustand stores for notes and AI action state

### Changed

- **Control Panel Architecture**: Extracted History, Dictionary, and Settings into standalone views, reducing ControlPanel complexity
- **Settings Refactor**: Extracted bulk of `useSettings` hook logic into `settingsStore.ts` for cleaner separation of concerns
- **UI Polish**: Updated numerous components with improved dark mode support, consistent spacing, and refined typography
- **Locale Updates**: Extended all 10 language files with notes, referral, and sidebar translation keys

### Fixed

- **macOS Auto-Update Architecture**: Detect Rosetta translation via `sysctl.proc_translated` so Apple Silicon users stuck on an x64 build from older releases self-heal to the native arm64 build on next update
- **Linux GTK Crash**: Force GTK3 on Linux startup to avoid GTK symbol crash on systems with GTK4 installed (#291)
- **CI Pipeline**: Added Windows paste binary and key listener download steps to the build workflow (#298)
- **Buy Me a Coffee**: Updated funding link username

## [1.4.11] - 2026-02-13

### Added

- **Japanese Locale**: Full Japanese UI and prompt translations
- **Windows Paste Terminal Detection**: Added kitty to the Windows fast paste binary's terminal class list

### Changed

- **Windows Push-to-Talk Refactor**: Moved PTT state management (hold timing, recording tracking, cooldown) from main process into `windowManager` for cleaner separation and consistency with macOS PTT patterns
- **Audio Recording Reentrancy Guards**: Added lock refs to `useAudioRecording` start/stop to prevent concurrent calls from rapid key presses
- **Synchronous Activation Mode**: `getActivationMode()` is now synchronous (reads from cache), removing unnecessary async overhead in all PTT and hotkey handlers
- **Default Agent Name**: Set default agent name to OpenWhispr

### Fixed

- **Hide vs Minimize**: Dictation panel now consistently hides (rather than minimizing on Windows/Linux) for uniform cross-platform behavior
- **Minimized Window Restore**: Dictation panel restores from minimized state before showing, preventing invisible panel on Windows

## [1.4.10] - 2026-02-13

### Added

- **Deepgram Streaming Liveness Check**: Detects unresponsive warm connections within 2.5s and transparently reconnects with audio replay
- **Batch Transcription Fallback**: If streaming produces no text, automatically falls back to batch transcription via OpenWhispr Cloud
- **Full Locale Codes**: Pass full locale codes (e.g. en-US, zh-CN) to Deepgram instead of stripping to base codes, preserving dialect precision

### Fixed

- **Deepgram Token Expiry**: Fixed token expiry clock resetting on every re-warm cycle, which prevented detection of expired tokens and caused persistent 401 errors
- **Deepgram 401 Recovery**: Invalidate cached tokens on authentication failures so subsequent attempts fetch fresh tokens instead of retrying stale ones

## [1.4.9] - 2026-02-12

### Fixed

- **Deepgram Nova-3 Language Fallback**: Automatically fall back to Nova-2 for languages not yet supported by Nova-3 (e.g., Chinese, Thai), preventing 400 Bad Request errors. Also switches from `keyterm` to `keywords` parameter when using Nova-2.

## [1.4.8] - 2026-02-12

### Added
- **Referral Program**: Invite friends to earn free Pro months with referral dashboard, email invitations, invite tracking with status badges, and animated spectrogram share card with unique referral code
- **Notes System**: Added sidebar navigation with notes system and dictionary view for organizing transcriptions
- **Folder Organization**: Notes can be organized into custom folders with a default Personal folder, folder management UI, and folder-aware note filtering. Upload flow now includes folder selection
- **Internationalization v1**: Full desktop localization across auth, settings, hooks, and UI with centralized renderer locale resources (#258)
- **Chinese Language Split**: Split Chinese into Simplified (zh-CN) and Traditional (zh-TW) with tailored AI instructions and one-time migration for existing users (#267)
- **Russian Interface Language**: Added Russian to interface language options
- **Deepgram Token Refresh & Keyterms**: Proactive token rotation for warm connections before expiry and keyterms pass-through for improved transcription accuracy

### Fixed

- **macOS Non-English Keyboard Paste**: Fixed paste not working on non-English keyboard layouts (Russian, Ukrainian, etc.) by using physical key code instead of character-based keystroke in AppleScript fallback
- **Whisper Language Auto-Detection**: Pass `--language auto` to whisper.cpp explicitly so non-English audio isn't forced to English (#260)
- **Model Download Pipeline**: Inline redirect handling, deferred write stream creation, indeterminate progress bar for unknown sizes, and Parakeet ONNX file validation after extraction
- **Sherpa-onnx Shared Libraries**: Always overwrite shared libraries during download to prevent stale architecture-mismatched binaries, with `--force` support
- **Chinese Translation Fixes**: Minor translation corrections for Chinese interface strings
- **Neon Auth Build Config**: Fixed auth build configuration

## [1.4.7] - 2026-02-11

### Added

- **Deepgram Streaming Transcription**: Migrated real-time streaming transcription from AssemblyAI to Deepgram for improved reliability and accuracy (#249)

### Fixed

- **BYOK After Upgrade**: Prefer localStorage API keys over process.env so Bring Your Own Key mode works correctly after upgrading (#263)
- **PTT Double-Fire Prevention**: Applied post-stop cooldown and press-identity checks to both macOS and Windows push-to-talk handlers
- **Archive Extraction Retry**: Reuse existing archive on extraction retry with improved error handling
- **Email Verification Polling**: Pass email param in verification polling and stop on 401 responses
- **Auth Build Bundling**: Added @neondatabase/auth packages to rollup externals for correct production bundling (#256)
- **Neon Auth Build Config**: Fixed Vite build configuration for Neon Auth packages (#266)

### Changed

- **Build System**: Bumped Node version in build files

## [1.4.6] - 2026-02-10

### Added

- **Robust Model Downloads**: Hardened download pipeline with stall detection, disk space checks, and file validation for more reliable model installs
- **Prompt Handling Improvements**: Improved agent name resolution, prompt studio enhancements, and smarter prompt context assembly
- **Past-Due Subscription Handling**: Users with past-due subscriptions now see clear messaging and recovery options

### Fixed

- **Parakeet Long Audio**: Fixed empty transcriptions for long audio by segmenting input before sending to Parakeet
- **Plus-Addressed Emails**: Reject plus-addressed emails (e.g., user+tag@example.com) during authentication
- **Double-Click Prevention**: Prevent duplicate requests when double-clicking checkout and billing buttons
- **Auth Initialization Race**: Await init-user before completing auth flow and fix missing user dependency

### Changed

- **Startup Performance**: Preload lazy chunks during auth initialization for faster page transitions
- **Code Cleanup**: Removed excess comments and simplified window management logic

## [1.4.5] - 2026-02-09

### Added

- **Dictation Sound Effects Toggle**: New setting to enable/disable dictation audio cues with refined tones (warmer, softer frequencies, gentler attack, distinct start/stop)
- **Toast Notification Redesign**: Redesigned toast notifications as dark HUD surfaces for a more polished look
- **Floating Icon Auto-Hide**: New setting to auto-hide the floating dictation icon
- **Loading Screen Redesign**: Branded loading screen with logo and spinner
- **Discord Support Link**: Added Discord link to the support menu
- **Auth-Aware Routing**: Returning signed-out users now see a re-authentication screen instead of a broken state

### Fixed

- **Dropdown Dark Mode**: Fixed dropdown styling in dark mode
- **Toast Dark Mode**: Fixed toast colouring in dark mode
- **Globe Key Persistence**: Globe key now persists to .env and dictation key syncs to localStorage
- **Globe Listener Cross-Compilation**: Cross-compiled globe listener for x64

### Changed

- **Startup Performance**: Deferred non-critical manager initialization after window creation, lazy-loaded ControlPanel/OnboardingFlow/SettingsModal, converted env file writes to async, extracted SettingsProvider context, and split Radix/lucide into separate vendor chunks
- **Scrollbar Styling**: Subtle transparent-track scrollbar with thinner floating thumb

## [1.4.4] - 2026-02-08

### Fixed

- **AI Enhancement CTA Persistence**: Dismissing the "Enable AI Enhancement" banner now persists to localStorage so it stays hidden across sessions

### Changed

- **Code Cleanup**: Removed excess comments and section dividers in ControlPanel

## [1.4.3] - 2026-02-08

### Added

- **Mistral Voxtral Transcription**: Added Mistral as a cloud transcription provider with Voxtral Mini model and custom dictionary support via context_bias
- **TypeScript Compilation**: Added TypeScript as an explicit dev dependency with project-level `tsconfig.json`

### Fixed

- **Linux Wayland Clipboard**: Persistent clipboard ownership on Wayland so Ctrl+V works reliably after transcription
- **Linux Window Flickering**: Fixed transparent window flickering on Wayland and X11 compositors
- **Windows Modifier-Only Hotkeys**: Support modifier-only hotkeys on Windows via native keyboard hook
- **Update Installation**: Resolved quitAndInstall hang by removing close listeners that block window shutdown during updates
- **Custom System Prompts**: Pass custom system prompt to local and Anthropic BYOK reasoning
- **Audio Cue Audibility**: Improved dictation start/stop audio cue volume
- **Language Selector**: Fixed dropdown positioning and sizing inside settings modal
- **Type Safety**: Tightened Electron IPC callback return types, model picker styles, toast variant types, and event handler signatures across the codebase

### Changed

- **Code Cleanup**: Removed excess comments, section dividers, and redundant JSDoc across components, hooks, and utilities

## [1.4.2] - 2026-02-07

### Fixed

- **AssemblyAI Streaming Reliability**: Fixed real-time WebSocket going silent after idle periods by adding keep-alive pings, readyState validation, re-warm recovery, and connection death handling

## [1.4.1] - 2026-02-07

### Added

- **Runtime .env Configuration**: Environment variables now reload at runtime without requiring app restart
- **Settings Retention on Pro**: Pro subscribers retain their settings when managing their subscription

### Fixed

- **macOS Microphone Permission**: Resolved hardened-runtime mic permission prompt by routing through main-process IPC and unifying API key cache invalidation with event-based AudioManager sync
- **AudioWorklet ASAR Loading**: Inlined AudioWorklet as blob URL to fix module loading failure in packaged ASAR builds
- **Google OAuth Flow**: OAuth now opens in the system browser with deep link callback instead of navigating the Electron window
- **Auth Security Hardening**: Safe JSON parsing, guarded URL constructor, and fixed error information leaks in auth code
- **Deep Link Focus**: Control panel now correctly receives focus when opened via deep link
- **Neon Auth Electron Compatibility**: Routed auth flows through API proxy and fixed Origin header rejection for desktop app
- **Billing Error Visibility**: Checkout and billing errors now surface as toast notifications instead of failing silently
- **Hotkey Persistence**: Added file-based hotkey storage for reliable startup persistence (#181)
- **Email Verification**: Disabled Neon Auth email verification step for smoother onboarding

### Changed

- **Build Optimization**: Binary dependencies are now cached during build for faster CI
- **UI Polish**: Fixed scrollbar styling, provider button styling, and voice recorder icon fill

## [1.4.0] - 2026-02-06

### Added

- **OpenWhispr Cloud**: Cloud-native transcription service — sign in and transcribe without managing API keys
  - Google OAuth and email/password authentication via Neon Auth
  - Email verification flow with polling and resend support
  - Password reset via email magic links
- **Subscription & Billing**: Free and Pro plans with Stripe-powered payments
  - Free plan with rolling weekly word limits (2,000 words/week)
  - Pro plan with unlimited transcriptions
  - 7-day free trial for new accounts with countdown display
  - In-app upgrade prompts when approaching or reaching usage limits
  - Stripe billing portal access for Pro subscribers
- **Usage Tracking**: Real-time usage display with progress bar, color-coded thresholds, and next billing date
- **Account Section in Settings**: Profile display, plan status badge, usage bar, billing management, and sign out
- **Upgrade Prompt Dialog**: When usage limit is reached, offers three paths — upgrade to Pro, bring your own key, or switch to local
- **Cancel Processing Button**: Cancel ongoing transcription processing mid-flight
- **Dynamic Window Resizing**: Window automatically resizes based on command menu and toast visibility
- **Dark Mode Icon Inversion**: Monochrome provider icons now automatically invert in dark mode for better visibility

### Changed

- **Onboarding Redesign**: Auth-first onboarding flow
  - Signed-in users get a streamlined 3-step flow (Welcome → Setup → Activation)
  - Non-signed-in users get a 4-step flow with transcription mode selection
  - Permissions merged into Setup step for signed-in users
- **Transcription Mode Architecture**: Unified mode selection across OpenWhispr Cloud, Bring Your Own Key (BYOK), and Local
  - Signed-in users default to OpenWhispr Cloud
  - Non-signed-in users choose between BYOK and Local
- **Design System Overhaul**: Complete refactor of styling to use design tokens throughout the codebase
  - Button component now uses `text-foreground`, `bg-muted`, `border-border` instead of hardcoded hex values
  - Removed hardcoded classes and inline styles across components
  - Improved button and badge consistency
- **Settings UI Redesign**: Overhauled all settings pages with unified panel system, redesigned sidebar, and extracted permissions section
- **Dark Mode Polish**: Premium button styling, glass morphism toasts, and streamlined visuals
- **App Channel Isolation**: Development, staging, and production channels now use isolated user data directories

### Fixed

- **Light Mode UI Visibility**: Fixed multiple UI elements that were invisible or hard to see in light mode:
  - Settings gear icon in permission cards now uses `text-foreground`
  - Troubleshoot button uses proper foreground color
  - Reset button in developer settings now correctly shows destructive color
  - Settings and Help icons in the toolbar are now properly visible
  - Check for Updates button now renders correctly in light mode
- **Provider Tab Flashing**: Resolved TranscriptionModelPicker tab flashing by extracting ModeToggle component and syncing internal state with props
- **Local Reasoning Model Persistence**: Fixed local reasoning model selection not persisting correctly
- **Parakeet Model Status**: Added dedicated IPC channel for Parakeet model status checks
- **Groq Qwen3 Models**: Removed thinking tokens from Qwen3 models on Groq provider
- **OAuth Session Grace Period**: Automatic session refresh with exponential backoff retry during initial OAuth establishment

## [1.3.3] - 2026-01-28

### Added

- **ONNX Warm-up Inference**: Parakeet server now runs warm-up inference on start to eliminate first-request latency from JIT compilation
- **Startup Preferences Sync**: Renderer startup preferences are now synced to `.env` for server pre-warming on restart

### Changed

- **macOS Tray Behavior**: Hide to tray on macOS for consistent cross-platform behavior

### Fixed

- **macOS Launch Crash**: Added `disable-library-validation` entitlement to resolve macOS launch crash (#120)
- **Reasoning Model Default**: Fixed `useReasoningModel` not correctly defaulting to enabled by persisting useLocalStorage defaults and aligning direct reads
- **Windows Non-ASCII Usernames**: Resolved whisper-server crash on Windows with non-ASCII usernames by pre-converting audio to WAV and routing temp files through ASCII-safe directory
- **Windows Paths with Spaces**: Fixed temp directory fallback to also detect paths with spaces on Windows

## [1.3.2] - 2026-01-27

### Changed

- **Linux Paste Tools**: Prefer xdotool over ydotool for better compatibility

### Fixed

- **Windows Zip Extraction**: Use tar instead of PowerShell Expand-Archive for zip extraction on Windows to avoid issues with special characters

## [1.3.1] - 2026-01-27

### Changed

- **Download System Refactor**: Consolidated model download logic into shared utilities with resume support, retry logic, abort signals, and improved installing state UI
- **Throttled Progress Display**: Whisper model download progress updates are now throttled for smoother UI

## [1.3.0] - 2026-01-26

### Added

- **NVIDIA Parakeet Support**: Fast local transcription via sherpa-onnx runtime with INT8 quantized models
  - `parakeet-tdt-0.6b-v3`: Multilingual (25 languages), ~680MB
- **Windows Push-to-Talk**: Native Windows key listener with low-level keyboard hook for true push-to-talk functionality
  - Supports compound hotkeys like `Ctrl+Shift+F11` or `CommandOrControl+Space`
  - Prebuilt binary automatically downloaded from GitHub releases
  - Fallback to tap mode if binary unavailable
- **Custom Dictionary**: Improve transcription accuracy for specific words, names, and technical terms
  - Add custom words through Settings → Custom Dictionary
  - Words are passed as hints to Whisper for better recognition
  - Works with both local and cloud transcription
- **GitHub Actions Workflow**: Automated CI workflow to build and release Windows key listener binary
- **Shared Download Utilities**: New `scripts/lib/download-utils.js` module with reusable download, extraction, and GitHub release fetching functions

### Changed

- **Download Scripts Refactored**: All download scripts now use shared utilities for consistency
- **GitHub API Authentication**: Download scripts support `GITHUB_TOKEN` to avoid API rate limits in CI
- **Debug Logging Cleanup**: Extracted common window loading code and cleaned up debug logging

### Fixed

- **GNOME Wayland Hotkey Improvements**: Improved hotkey handling on GNOME Wayland
- **Hotkey Persistence**: Fixed hotkey selection not persisting correctly
- **Custom Endpoint API Keys**: Fixed custom endpoint API keys not persisting to `.env` file
- **Custom Endpoint State**: Fixed custom endpoint using shared state instead of its own
- **Linux Stale Hotkey Registrations**: Clear stale hotkey registrations on startup on Linux
- **Wayland XWayland Paste**: Try xdotool on Wayland when XWayland is available
- **llama-server Libraries**: Bundle llama-server shared libraries and search from extract root for varying archive structures
- **STT/Reasoning Debug Logging**: Added missing debug logging for STT and reasoning pipelines

## [1.2.16] - 2026-01-24

### Fixed

- **App Startup Hang**: Fixed app initialization timing issues with Electron 36+
- **Manager Initialization**: Deferred manager initialization until after `app.whenReady()` to prevent hangs
- **Debug Logger Initialization**: Deferred debugLogger file initialization until `app.whenReady()`
- **Config Bundling**: Fixed missing config files in production builds
- **whisper.cpp Binary Version**: Updated whisper.cpp release names and bumped binary version

## [1.2.15] - 2026-01-22

### Added

- **ydotool Fallback for Linux**: Added ydotool as additional fallback option for clipboard paste operations on Linux systems

### Changed

- **Unified Prompt System**: Refactored to single intelligent prompt system for improved consistency and maintainability
- **whisper.cpp Remote**: Refactored remote whisper.cpp integration for better reliability

## [1.2.14] - 2026-01-22

### Added

- **Troubleshooting Mode**: New debug logging section in settings with toggle for detailed diagnostic logs, log file path display, and direct folder access for easier support
- **Custom Transcription Endpoint**: Support for custom OpenAI-compatible transcription endpoints with configurable base URLs
- **Enhanced Clipboard Debugging**: Detailed clipboard operation logging for diagnosing paste issues across platforms

### Changed

- **API Key Management**: Consolidated and refactored API key persistence with improved .env file handling and recovery mechanisms
- **Local Network Detection**: Refactored URL detection into reusable utility for better code organization
- **Electron Builder**: Updated to latest version for improved build performance

### Fixed

- **Windows/Linux Taskbar**: Prevented dual taskbar entries on Windows and Linux by properly configuring window behavior
- **Single Instance Lock**: Enforced single instance lock with cleaner window state checks
- **Model Provider Consistency**: Removed redundant fallbacks and ensured consistent use of getModelProvider()
- **Cross-env Support**: Fixed Windows compatibility in pack script using cross-env
- **Linux X11 Paste**: Improved paste reliability by capturing target window ID upfront with windowactivate --sync, added xdotool type fallback for terminals
- **Tray Minimize**: Fixed minimize to tray functionality

## [1.2.12] - 2026-01-20

### Added

- **LLM Download Cancellation**: Added ability to cancel in-progress local LLM model downloads with throttled progress updates to prevent UI flashing

### Changed

- **Gemini Model Updates**: Updated Gemini models to latest versions
- **Linux Wayland Improvements**: Improved Wayland paste detection with GNOME-specific handling and XWayland fallback support
- **whisper.cpp CUDA Support**: Updated whisper.cpp download script to include CUDA-enabled binaries

### Fixed

- **Windows Paste Delay**: Adjusted paste delay timing on Windows for more reliable text insertion
- **Blank Audio Prevention**: Fixed issue where blank/silent audio recordings would paste empty text
- **Newline Handling**: Fixed newline formatting issues in transcribed text

## [1.2.11] - 2026-01-18

### Fixed

- **ASAR Path Resolution**: Fixed path resolution issues for bundled resources in packaged builds
- **Update Checker**: Fixed auto-update checker initialization
- **Build Includes**: Ensured services and models are properly included in production builds
- **OS Module Import**: Fixed OS module import ordering

## [1.2.10] - 2026-01-17

### Fixed

- **Streaming Backpressure**: Fixed proper streaming backpressure handling in audio processing
- **Quit and Install**: Fixed update installation on app quit

## [1.2.9] - 2026-01-17

### Fixed

- **Path Resolution**: Improved path resolution for better cross-platform compatibility

## [1.2.8] - 2026-01-16

### Added

- **Microphone Input Selection**: Choose your preferred microphone input device in settings, with built-in mic preference to prevent Bluetooth audio interruptions
- **Push to Talk Mode**: New recording mode option alongside the existing toggle mode
- **Hotkey Listening Mode**: Prevents conflicts when capturing new hotkeys by temporarily disabling the global hotkey
- **Hotkey Fallback System**: Automatic fallback with user notifications when preferred hotkey is unavailable
- **Cross-Platform Accessibility Settings**: Quick access to system accessibility settings on macOS

### Changed

- **Streamlined Onboarding**: Removed redundant "How it Works" section, success dialogs, and manual save buttons for a smoother setup experience
- **Improved Select Styling**: Enhanced dropdown select component appearance

### Fixed

- **FFmpeg Availability Types**: Corrected type definitions and optimized whisper-cpp download process
- **Whisper Models Path**: Fixed model storage path resolution
- **Better Path Resolution**: Improved error handling for file paths
- **Open Mic Settings**: Fixed system settings link for microphone configuration

## [1.2.7] - 2026-01-13

### Added

- **Whisper Server HTTP Mode**: Added persistent whisper-server for faster repeated transcriptions with automatic CLI fallback
- **Pipeline Timing Instrumentation**: Added detailed timing logs for each stage of the transcription pipeline
- **Whisper Server Pre-warming**: Server pre-warms on startup for faster first transcription

### Changed

- **Windows Clipboard**: Reduced clipboard delays for faster text pasting on Windows

### Fixed

- **Windows Update Install**: Simplified Windows update installation by using silent mode and removing redundant before-quit handling
- **Mac Build Workflows**: Fixed CI/CD to run separate workflows for Mac builds
- **Mac DMG Build Race Condition**: Fixed release workflow DMG build failure caused by concurrent arm64/x64 builds mounting same volume
- **Windows Download Script**: Fixed PowerShell Expand-Archive failure with bracket characters in directory names

## [1.2.6] - 2026-01-13

### Changed

- **Settings Layout**: Moved settings navigation to left side on Windows and Linux for improved consistency

### Fixed

- **Linux Whisper Detection**: Fixed issue where Python-based Whisper could be used instead of whisper.cpp on Linux systems

## [1.2.5] - 2026-01-13

### Added

- **Model Validation**: Added validation when deleting or loading Whisper models to ensure model integrity
- **Download Cancellation**: Added ability to cancel in-progress model downloads in whisper pickers
- **Windows Paste Performance**: Added nircmd for faster text pasting on Windows

### Fixed

- **EventEmitter Memory Leak**: Fixed memory leak caused by duplicate listener registration in useUpdater hook across ControlPanel and SettingsPage components
- **FFmpeg Path Resolution**: Fixed FFmpeg path resolution in unpacked ASAR for local whisper.cpp transcription

### Changed

- **UI Cleanup**: Removed redundant UI elements for a cleaner interface

## [1.2.4] - 2026-01-13

### Changed

- **whisper.cpp Packaging**: Moved whisper.cpp binaries from ASAR to extraResources for improved reliability and faster startup

### Fixed

- **Package Lock Sync**: Fixed package-lock.json synchronization with package.json dependencies

## [1.2.3] - 2026-01-13

### Added

- **Extended Hotkey Support**: Added numpad keys, media keys, and additional special keys (Pause, ScrollLock, PrintScreen, NumLock) for hotkey selection
- **Improved Hotkey Error Messages**: Registration failures now include helpful suggestions for alternative hotkeys

### Changed

- **Linux Paste Tools**: Only show paste tools installation prompt on Linux when tools are not available

### Fixed

- **Hotkey Debugging**: Added comprehensive debug logging to hotkey manager for troubleshooting registration issues

## [1.2.2] - 2026-01-13

### Fixed

- **React Version Mismatch**: Fixed blank screen caused by incompatible React and React-DOM versions in package-lock.json

## [1.2.1] - 2026-01-13

### Fixed

- **Blank Screen on Upgrade**: Fixed white screen issue for users upgrading from older versions with different onboarding step counts. The onboarding step index is now properly clamped to valid range.

## [1.2.0] - 2026-01-13

### Added

- **Delete All Whisper Models**: New option to delete all downloaded Whisper models at once
- **Model Deletion Confirmation**: Added confirmation dialog when deleting models in settings

### Changed

- **Migrated to whisper.cpp**: Replaced Python-based Whisper with native whisper.cpp for faster, more reliable transcription
  - No longer requires Python installation
  - WebM-to-WAV audio conversion built-in
  - Significantly improved startup and transcription speed
- **Streamlined Onboarding**: Simplified setup flow with fewer steps now that Python is not required
- **Download Cancellation**: Added ability to cancel in-progress model downloads
- **CI/CD Updates**: Updated build and release workflows

### Fixed

- **IPC Handler**: Fixed broken IPC handler for model operations
- **Logging**: Standardized logging across the application
- **React Hook Dependencies**: Improved React hook dependency arrays for better performance
- **Button Styling**: Fixed button styling consistency across the application

### Removed

- **Python Dependency**: Removed Python requirement and all related installation code
- **whisper_bridge.py**: Removed Python-based Whisper bridge in favor of native whisper.cpp

## [1.1.2] - 2026-01-12

### Added

- **Linux Package Dependencies**: Recommended xdotool, wtype, and python3 packages for Linux users

### Fixed

- **Python Installation Race Condition**: Fixed race condition in Python installation check that could cause installation to fail or hang

## [1.1.1] - 2026-01-12

### Added

- **Cross-Platform Paste Tools Detection**: Onboarding now detects and guides users through installing paste tools on Linux and Windows with auto-grant accessibility

### Changed

- **Qwen Model Compatibility**: Disabled thinking mode for Qwen models on Groq to prevent compatibility issues
- **Model Registry Refactor**: disableThinking flag now uses the centralized model registry
- **Consolidated ColorScheme Types**: Removed redundant default exports and cleaned up inline font styles
- **Provider Icons**: Use static imports for provider icons to fix Vite bundling issues

### Fixed

- **Recording Cancellation**: Restored cancel recording functionality that was accidentally removed
- **Model Downloads**: Implemented atomic downloads with temp file pattern and robust cleanup handling for cross-platform reliability
- **Incomplete Download Prevention**: Model file size validation now prevents incomplete downloads from showing as complete
- **Windows PowerShell Performance**: Optimized paste startup time on Windows

## [1.1.0] - 2026-01-10

### Added

- **Compound Hotkey Support**: Use multi-key combinations like `Cmd+Shift+K` or `Ctrl+Alt+D` for dictation
- **Groq API Integration**: Ultra-fast AI inference with Groq's cloud API
- **Auto-Update UI**: Download progress bars and install button in settings
- **Recording Cancellation**: Cancel an in-progress recording without transcribing
- **Release Notes Viewer**: Markdown-rendered release notes in settings

### Changed

- **Major Hotkey Refactor**: Complete rewrite of hotkey selection with improved reliability and validation
- **Consolidated Model Registry**: Single source of truth for all AI models (`modelRegistryData.json`)
- **Unified Model Picker**: Reusable component for both transcription and reasoning model selection
- **Improved Latency Logging**: Numbered stage logs for recording, transcription, reasoning, and paste timing
- **Reduced Paste Delay**: Lowered from 100ms to 50ms for faster text insertion
- **Code Quality**: Added ESLint, Prettier for JS/TS, and Ruff for Python

### Fixed

- **Windows 11 Compatibility**: Fixed PATH separator, cache directories, and process termination
- **Python Virtual Environment**: Fixed race condition and added Arch Linux venv support
- **Microphone Detection**: Improved onboarding flow for missing inputs with deep-linking to system settings
- **Recording State Alignment**: Recording now aligns to MediaRecorder's actual start/stop events
- **Caching Optimizations**: Cached accessibility, paste tool, and FFmpeg checks to reduce process spawns
- **Window Titles**: Electron window titles now set correctly after page load

## [1.0.15] - 2026-01-05

### Added

- Button to fully quit OpenWhispr processes from the application
- Linux terminal detection with automatic paste key switching (Ctrl+Shift+V for terminals)

### Changed

- Standardized logging on log levels with renderer IPC and `.env` refresh for consistent debug output

### Fixed

- Use `kdotool` for Wayland terminal detection, improving clipboard paste reliability
- Increased delay before restoring clipboard to avoid race conditions during paste operations
- Persist OpenAI key before onboarding test to prevent key loss during setup
- Windows Python discovery now correctly handles output parsing
- Keep FFmpeg debug schema as boolean type
- Fixed OpenWhispr documentation paths
- Windows: Resolved issue #16 with WAV validation, registry-based Python detection, and normalized FFmpeg paths

## [1.0.13] - 2025-12-24

### Added

- Enhanced Linux support with Wayland compatibility, multiple package formats (AppImage, deb, rpm, Flatpak), and native window controls
- Auto-detect existing Python during onboarding and gate the installer with a recheck option
- "Use Existing Python" skip flow to onboarding with confirmation dialog

### Changed

- Reuse audio manager and stabilize dictation toggle callback to fix recording latency
- Add cleanup functions to IPC listeners to prevent memory leaks
- Make Flatpak opt-in for local builds only

### Fixed

- Optimized transcription pipeline with caching, batched reads, and non-blocking operations for improved performance
- Reference error in settings page
- Removed redundant audio listener causing unnecessary processing
- Added IPC listener cleanup to prevent memory leaks
- Performance improvements: removed duplicate useEffect, fixed blur causing re-renders

### CI/CD

- Add caching for Electron and Flatpak downloads
- Add Flatpak runtime installation to workflow
- Add Linux packaging dependencies to GitHub Actions workflow

## [1.0.12] - 2025-11-13

### Added

- Added `scripts/complete-uninstall.sh` plus a new TROUBLESHOOTING guide so you can collect arch diagnostics, clean caches, and reset permissions before reinstalling stubborn builds.
- Control Panel history now auto-refreshes through a shared store and IPC events, so new, deleted, or cleared transcripts sync instantly without a manual refresh.
- Distribution artifacts now include both Apple Silicon and Intel macOS DMG/ZIP outputs, and the README documents Debian/Ubuntu packaging along with optional `xdotool` support.

### Changed

- The onboarding flow now validates dictation hotkeys before letting you continue, remembers whether cloud auth was skipped, and only persists sanitized API keys once supplied.
- History entries normalize timestamps and no longer run the removed legacy text cleanup helper, so the UI shows the exact Whisper output that was saved.

### Fixed

- Local Whisper now finds Python on Windows more reliably by scanning typical install paths, honoring `OPENWHISPR_PYTHON`, and surfacing actionable ENOENT guidance.
- Whisper installs automatically retry pip operations that hit PEP‑668, TOML, or permission errors, sanitizing the output and falling back to `--user` + legacy resolver when needed.

## [1.0.11] - 2025-10-13

### Added

- Settings, onboarding, and the AI model selector now accept OpenAI-compatible custom base URLs for both transcription and reasoning providers, complete with validation and reset helpers.
- Windows now gets full tray behavior: closing the control panel hides it to the tray, left-click reopens it, and the UI adds a native close button.

### Changed

- ReasoningService sends both `input` and `messages` payloads and automatically falls back between `/responses` and `/chat/completions` so older OpenAI-compatible endpoints keep working.

### Fixed

- Successful endpoint detection is cached per base URL, so the app remembers whether to call `/responses` or `/chat/completions` instead of retrying the wrong path forever.
- Custom endpoint fields now enforce HTTPS (with localhost as the lone exception) across the UI and services, preventing API keys from ever leaving over plain HTTP.

## [1.0.10] - 2025-10-07

### Added

- Added a `compile:globe` build step that emits a macOS Globe listener binary into `resources/bin` before every dev, pack, or dist command so the hotkey ships with all builds.

### Fixed

- Globe key failures now raise a macOS dialog, verify the bundled binary is executable, and kill/restart the listener cleanly so the shortcut survives packaging.

## [1.0.9] - 2025-10-07

### Changed

- Simplified the release workflow by removing the bespoke GitHub release job and letting electron-builder upload draft releases directly.

## [1.0.8] - 2025-10-03

### Fixed

- Globe/Fn hotkey reliability improved by showing the dictation panel before toggling, making focus optional, and surfacing listener spawn errors instead of failing silently.

## [1.0.7] - 2025-10-03

### Added

- Settings update controls now show download progress bars, install countdowns, and clearer messaging while fetching or installing new builds.

### Changed

- Auto-update internals now track listeners, cache the last release metadata, and keep auto-download/auto-install disabled until the user explicitly triggers an update, eliminating the previous memory leaks.

### Fixed

- `Install & Restart` now emits `before-quit`, enables `autoInstallOnAppQuit`, logs progress, and calls `quitAndInstall(false, true)` so updates actually apply when quitting or pressing the button.

## [1.0.6] - 2025-09-11

### Added

- **Dictation Panel Command Menu**: Clicking the floating panel reveals quick actions, including a one-click "Hide this for now" option.
- **macOS Globe Key Support**: Added a lightweight Swift listener so the Globe/Fn key can toggle dictation across the system.
- **Globe Key Selection UI**: Settings and onboarding keyboards now include a dedicated Globe key option.
- **Hotkey Validation**: Settings and onboarding now verify shortcut registration immediately, alerting users when a key can’t be bound.
- **Model Cache Cleanup**: Added an in-app command (and installer/uninstaller hooks) to delete all cached Whisper models.
- **Tray Controls**: macOS tray menu gained quick actions to show or hide the dictation panel.

### Changed

- **Dictation Overlay Placement**: Window now anchors to the active workspace's bottom-right corner with a safety margin, preventing it from sliding off-screen on multi-monitor setups.
- **Dictation Overlay Canvas**: Enlarged the floating window so tooltips, menus, and error states render without being clipped while keeping click-through behaviour outside interactive elements.
- **Keyboard UX**: Virtual keyboard hides macOS-exclusive keys on Windows/Linux and standardises hotkey labels.

### Fixed

- **macOS Window Lifecycle**: Ensured the dictation panel keeps the app visible in Dock and Command-Tab while retaining floating behaviour across spaces.
- **Control Panel Stability**: Reworked close/minimize handling so the panel stays interactive when switching apps and reopens cleanly without spawning duplicate windows.
- **Always-On-Top Enforcement**: Centralised the logic that reapplies floating window levels, eliminating redundant timers and focus quirks.
- **Menu Labelling**: macOS application menu items now display the correct OpenWhispr casing instead of "open-whispr".
- **Non-mac Hotkey Guard**: Prevented the mac-only Globe shortcut from being saved on Windows/Linux.

## [1.0.5] - 2025-09-10

### Fixed

- **Build System**: Fixed native module signing conflicts on macOS
  - Added `npmRebuild: true` to force rebuild of native modules during packaging
  - Added `buildDependenciesFromSource: true` to compile native dependencies from source
  - Added `better-sqlite3` to `asarUnpack` array to properly unpack SQLite3 native module
  - Resolves "different Team IDs" error when launching notarized macOS apps
- **CI/CD Pipeline**: Fixed automated release workflow issues
  - Removed automatic version update step from release workflow (version should be set before tagging)
  - Added `contents: write` permission to allow workflow to create GitHub releases
  - Fixes "Resource not accessible by integration" error during releases

### Technical Details

- This is a maintenance release focusing on build reliability and deployment infrastructure
- No feature changes or user-facing functionality updates
- All changes related to packaging, signing, and automated release processes

## [1.0.4] - 2025-09-09

### Added

- **Multi-Provider AI Support**: Integrated three major AI providers for text processing
  - OpenAI: Complete model suite including:
    - GPT-5 Series (Nano/Mini/Full) - Latest generation with deep reasoning
    - GPT-4.1 Series (Nano/Mini/Full) - Enhanced coding, 1M token context, June 2024 knowledge
    - o-series (o3/o3-pro/o4-mini) - Advanced reasoning models with extended thinking time
    - GPT-4o/4o-mini - Multimodal models with vision support
  - Anthropic: Claude Opus 4.1, Sonnet 4, and 3.5 variants for frontier intelligence
  - Google: Gemini 2.5 Pro/Flash/Flash-Lite and 2.0 Flash for advanced processing
- **OpenAI Responses API Integration**: Migrated from Chat Completions to the new Responses API
  - Simplified request format with `input` array instead of `messages`
  - New response parsing for `output` items with typed content
  - Automatic handling of model-specific requirements
  - Better support for GPT-5 and o-series reasoning models
- **Enhanced Reasoning Service**: Complete TypeScript rewrite with provider abstraction
  - Automatic provider detection based on selected model
  - Secure API key caching with TTL
  - Unified retry strategies across all providers
  - Provider-specific token optimization (up to 8192 for Gemini)
- **Comprehensive Debug Logging**: Enhanced reasoning pipeline with stage-by-stage logging
  - Provider selection and routing logs
  - API key retrieval and validation logs
  - Request/response details for all providers
  - Error tracking with full stack traces
- **Improved Settings UI**: Comprehensive API key management for all providers
  - Color-coded provider sections (OpenAI=green, Anthropic=purple, Gemini=blue)
  - Inline API key validation and secure storage
  - Provider-specific model selection with descriptions

### Changed

- **Default AI Model**: Updated from GPT-3.5 Turbo to GPT-4o Mini for cost-efficient multimodal support
- **Model Updates**: Refreshed all AI models to their latest 2025 versions
  - OpenAI: Added GPT-5 family (released August 2025), migrated to Responses API
  - Anthropic: Updated to Claude Opus 4.1 and Sonnet 4, fixed model naming
  - Gemini: Added latest 2.5 series models, increased token limits
- **ReasoningService**: Migrated from JavaScript to TypeScript for better type safety
- **API Endpoint Updates**:
  - OpenAI: Migrated from `/v1/chat/completions` to `/v1/responses`
  - Request format simplified for better performance
  - Response parsing updated for new output structure
- **Model Configuration Improvements**:
  - Fixed Anthropic model names (using hyphens instead of dots)
  - Increased Gemini 2.5 Pro token limits (2000 minimum)
  - Removed temperature parameter for GPT-5 and o-series models
- **Documentation**: Updated CLAUDE.md, README.md with comprehensive provider information

### Fixed

- **API Key Persistence**: All provider keys now properly save to `.env` file
  - Added `saveAllKeysToEnvFile()` method for consistent persistence
  - Keys reload automatically on app restart
  - Fixed Gemini and Anthropic key storage issues
- **CORS Issues**: Anthropic API calls now route through IPC handler
  - Avoids browser CORS restrictions in renderer process
  - Proper error handling in main process
- **Empty Response Handling**: Fixed "No text transcribed" error when AI returns empty
  - Falls back to original text when API returns nothing
  - Properly handles edge cases in response parsing
- **Parameter Compatibility**: Fixed OpenAI API parameter errors
  - GPT-5 models use simplified parameters (no max_tokens)
  - o-series models configured without temperature
  - Older models retain full parameter support

### Technical Improvements

- Added Gemini API integration with proper authentication flow
- Implemented SecureCache utility for API key management
- Enhanced IPC handlers for multi-provider support
- Updated environment manager with Gemini key storage
- Improved error handling with provider-specific messages
- Added comprehensive retry logic with exponential backoff
- Enhanced error messages with detailed logging
- Better fallback strategies for API failures
- Improved response validation and parsing
- Centralized API configuration in constants file
- Unified debugging system across all providers

## [1.0.3] - 2024-12-20

### Added

- **Local AI Models**: Integration with community models for complete privacy
  - Support for Llama, Mistral, and other open-source models
  - Local model management UI with download progress
  - Automatic model validation and testing
- **Enhanced Security**: Improved API key storage and management
  - System keychain integration where available
  - Encrypted localStorage fallback
  - Automatic key rotation support

### Fixed

- Resolved issues with Whisper model downloads on slow connections
- Fixed clipboard pasting reliability on Windows 11
- Improved error messages for better debugging
- Fixed memory leaks in long-running sessions

### Changed

- Optimized audio processing pipeline for 30% faster transcription
- Reduced app bundle size by 15MB through dependency optimization
- Improved startup time by lazy-loading heavy components

## [1.0.2] - 2024-12-19

### Added

- **Automatic Python Installation**: The app now detects and offers to install Python automatically
  - macOS: Uses Homebrew if available, falls back to official installer
  - Windows: Downloads and installs official Python with proper PATH configuration
  - Linux: Uses system package manager (apt, yum, or pacman)
- **Enhanced Developer Experience**:
  - Added MIT LICENSE file
  - Improved documentation for personal vs distribution builds
  - Added FAQ section to README
  - Added security information section
  - Clearer prerequisites and setup instructions
  - Added comprehensive CLAUDE.md technical reference
- **Dock Icon Support**: App now appears in the dock with activity indicator
  - Changed LSUIElement from true to false in electron-builder.json
  - App shows in dock on macOS with the standard dot indicator when running

### Changed

- Updated supported language count from 90+ to 58 (actual count in codebase)
- Improved README structure for better open source experience

## [1.0.1] - 2024-XX-XX

### Added

- **Agent Naming System**: Personalize your AI assistant with a custom name for more natural interactions
  - Name your agent during onboarding (step 6 of 8)
  - Address your agent directly: "Hey [AgentName], make this more professional"
  - Update agent name anytime through settings
  - Smart AI processing distinguishes between commands and regular dictation
  - Clean output automatically removes agent name references
- **Draggable Interface**: Click and drag the dictation panel to any position on screen
- **Dynamic Hotkey Display**: Tooltip shows your actual hotkey setting instead of generic text
- **Flexible Hotkey System**: Fixed hardcoded hotkey limitation - now fully respects user settings

### Changed

- **[BREAKING]** Removed click-to-record functionality to prevent conflicts with dragging
- **UI Behavior**: Recording is now exclusively controlled via hotkey (no accidental triggering)
- **Tooltip Text**: Shows "Press {your-hotkey} to speak" with actual configured hotkey
- **Cursor Styles**: Changed to grab/grabbing cursors to indicate draggable interface

### Fixed

- **Hotkey Bug**: Fixed issue where hotkey setting was stored but not actually used by global shortcut
- **Documentation**: Updated all docs to reflect current UI behavior and hotkey system
- **User Experience**: Eliminated confusion between drag and click actions

### Technical Details

- **Agent Naming Implementation**:
  - Added centralized agent name utility (`src/utils/agentName.ts`)
  - Enhanced onboarding flow with agent naming step
  - Updated ReasoningService with context-aware AI processing
  - Added agent name settings section with comprehensive UI
  - Implemented smart prompt generation for agent-addressed vs regular text
- Added IPC handlers for dynamic hotkey updates (`update-hotkey`)
- Implemented window-level dragging using screen cursor tracking
- Added real-time hotkey loading from localStorage in main dictation component
- Updated WindowManager to support runtime hotkey changes
- Added proper drag state management with smooth 60fps window positioning
- **Code Organization**: Extracted functionality into dedicated managers and React hooks:
  - HotkeyManager, DragManager, AudioManager, MenuManager, DevServerManager
  - useAudioRecording, useWindowDrag, useHotkey React hooks
  - WindowConfig utility for centralized window configuration
  - Reduced WindowManager from 465 to 190 lines through composition pattern

## [0.1.0] - 2024-XX-XX

### Added

- Initial release of OpenWhispr (formerly OpenWispr)
- Desktop dictation application using OpenAI Whisper
- Local and cloud-based speech-to-text transcription
- Real-time audio recording and processing
- Automatic text pasting via accessibility features
- SQLite database for transcription history
- macOS tray icon integration
- Global hotkey support (backtick key)
- Control panel for settings and configuration
- Local Whisper model management
- OpenAI API integration
- Cross-platform support (macOS, Windows, Linux)

### Features

- **Speech-to-Text**: Convert voice to text using OpenAI Whisper
- **Dual Processing**: Choose between local processing (private) or cloud processing (fast)
- **Model Management**: Download and manage local Whisper models (tiny, base, small, medium, large)
- **Transcription History**: View, copy, and delete past transcriptions
- **Accessibility Integration**: Automatic text pasting with proper permission handling
- **API Key Management**: Secure storage and management of OpenAI API keys
- **Real-time UI**: Live feedback during recording and processing
- **Global Hotkey**: Quick access via customizable keyboard shortcut
- **Database Storage**: Persistent storage of transcriptions with SQLite
- **Permission Management**: Streamlined macOS accessibility permission setup

### Technical Stack

- **Frontend**: React 19, Vite, TailwindCSS, Shadcn/UI components
- **Backend**: Electron 36, Node.js
- **Database**: better-sqlite3 for local storage
- **AI Processing**: OpenAI Whisper (local and API)
- **Build System**: Electron Builder for cross-platform packaging

### Security

- Local-first approach with optional cloud processing
- Secure API key storage and management
- Sandboxed renderer processes with context isolation
- Proper clipboard and accessibility permission handling
