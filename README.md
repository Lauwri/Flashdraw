# Flashdraw

[Play on GitHub Pages](https://lauwri.github.io/Flashdraw/)

Draw in the air as teammates race to guess. Make 2–8 teams of 2–12 people. Choose 30, 45, 60, 90 or 120 seconds per turn. The English and Finnish decks each have 250 words.

## Pick a setup

- **One phone**. Choose **New game**, leave **One phone** selected and enable the rear camera. At the start of each word, only the drawer holds **Hold to see word**. Release it and give the phone back to the guessers. A new drawing locks the word until the team scores or skips. Never mirror this mode because it shows the word while held.
- **One phone + TV**. Before mirroring, choose **Print shuffled word cards** for 36 cards in the selected language. Cut them apart and put them face down. Alternatively, have an opponent whisper each prompt. Mirror the phone to the TV with the device's screen mirroring controls. Rotate to landscape, keep the rear camera pointed at the drawer and the screen facing the guessers. The drawer stands with their back to the TV. No word appears on the phone or TV, including at the end of the turn. A guesser operates the scoring buttons. Take a new card after each point or skip.
- **Paired phones**. Choose **New game** → **Paired phones** → **Create room** on the drawer’s phone. Scan the QR code with a teammate’s phone, or choose **Join game** and type the six-character room code. Select a tracker and enable the camera on that phone. Mirror only the guessing phone. The drawer’s phone shows the private prompt and controls. The live sketch and cursor disappear from it during timed play. Hold **Hold to draw** to put ink down and release to move. Extra teammates can join as viewers.

## Draw and score

Practice a loop first. Keep the camera still. The drawer must not watch their own sketch during the turn. No talking, letters or numbers from the drawer. Guessers call out answers. Tap **Got it!** for a point or **Skip** to pass. Two skips per turn. Neither action resets the clock. **Clear** retries the same word. Switch off any manually enabled flashlight at the end of the turn.

Rotate drawers by number. Each team gets as many turns as the largest team has players. Tied leaders play equal 20-second extra turns.

## Camera options

- **Hand**. Keep the whole hand in view and raise one index finger. Curl it to lift the pen. One phone is enough. On first use the browser downloads MediaPipe Tasks Vision from jsDelivr and Google's hand landmark model. Hand tracking needs WebGL for image input, even with CPU inference.
- **Marker**. Tap a small object that stands out from its surroundings, such as a dark pen cap against a light wall or a white sticker against dark clothing. The tracker checks the area around the tap for a distinct shape. Cover the object to lift the pen. If selection fails, change the background or move closer. This works on one phone without a model download.
- **Flashlight**. Use two phones. Keep the beam aimed at the camera below eye level. Use the drawer’s flashlight button or quick settings. The tracker looks for a compact bright core across the frame and uses motion and local contrast to distinguish it from reflections. Tap the actual light in the video to lock on, or select **Auto** to search again. If glare washes out the image, try Hand or Marker.

Use **Try the trackers** to practice without starting a game. **Hide video** leaves the glowing ink on a dark background while tracking continues.

## If pairing fails

Use the same Wi-Fi and keep both browsers in the foreground. Camera access needs HTTPS or localhost. If direct pairing fails, choose **Play without pairing** on the drawer’s phone. On the other phone, open **Try the trackers** and enable its camera. The guesser then controls **Pause ink** and **Clear** manually. One-phone modes need no room connection.

## How it works

The site is static HTML, CSS and JavaScript. No installation or account required. The phone that sets up the game owns the deadline, deck and scores in memory. Refreshing or closing that page ends the game. Detection runs locally. Flashdraw requests no audio, records no video and sends no camera stream to peers. Device-level screen mirroring shares everything visible on that device, including camera previews.

In paired play the first active camera sends coordinates to the host. The host applies the pen state and distributes strokes and public turn state. Other phones can view the sketch. Anyone with the room code can join, so share it only with your group. PeerJS uses a public signaling service for WebRTC connections. Local tabs can connect via BroadcastChannel.

## Development

Serve the repository root with a static server such as `python3 -m http.server 8000` and open `http://localhost:8000`. Use HTTPS for testing on phones. Run `node --test tests/*.mjs` with a current Node.js release. The tests cover the match engine, prompt privacy, synthetic camera inputs, tracking, camera lifecycle and simulated peer reconnection. Physical tracking varies with exposure, distance and device performance.

The Pages publishing branch contains ready-to-serve files. Third-party files in vendor include PeerJS 1.5.5 and qrcode-generator 1.4.4 (MIT), DM Sans and Poppins (SIL Open Font License). Their license texts are included alongside them.
