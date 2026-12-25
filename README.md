# Flashdraw

[Play on GitHub Pages](https://lauwri.github.io/Flashdraw/)

Draw with a phone flashlight while teammates guess the glowing picture on their phones. Four or more players can share two phones. The interface is English, with 250 prompts in each of the English and Finnish word decks.

## Play a match

1. On the drawing phone, choose **New game**. Set up 2–8 teams of 2–12 people, choose a deck and create a room.
2. On the second phone, scan the QR code using the system camera. Alternatively, open the game, choose **Join game** and type the six-character room code. Select **Enable camera**. Additional teammates can watch the shared canvas using the same code.
3. Keep the camera still. Stand about two metres away with the flashlight pointing toward the camera below eye level. Avoid mirrors and direct sunlight. Keep your screen private. At practice, turn on the flashlight with the button or your phone’s quick settings.
4. Centre the light in the guide. If the wrong light is selected, tap the light in the camera preview. Hold **Hold to draw** on the drawing phone and trace a circle. Release to reposition. Use **Clear** to start over. If the light is lost, re-centre and press again.
5. Start the turn. Draw silently without letters or numbers. The drawer confirms each correct guess for a point. Both **Got it!** and **Skip** deal a new word without restarting the clock. Each turn allows two skips.
6. At zero, switch off any manually enabled flashlight. Keep the tabs open and pass the two phones to the next team. Rotate players by number. Every team gets as many turns as the largest team has players. Tied leaders get equal 20-second extra turns.

## If pairing fails

Use the same Wi-Fi and keep both browsers in the foreground. Camera access needs HTTPS or localhost. Direct pairing can fail on restricted networks. If you cannot pair, choose **Play without pairing** on the drawing phone. On the camera phone, open **Try the light tracker** and enable its camera. That phone now controls Pause ink and Clear manually. It can run independently without a room.

To test alone, open a second tab in the same browser and join your room. Drag on the drawer’s canvas with a finger or mouse to send strokes without a camera.

## How it works

The site is static HTML, CSS and JavaScript. No build, app installation or accounts required. The drawing phone owns the secret word, turn deadline and scores in memory. Refreshing or closing that page ends the room. Camera frames stay on the filming device. Flashdraw requests no audio, records no video and sends no camera stream. The optional automatic torch uses camera permission on the drawing phone.

The first active camera sends coordinates to the host. The host applies the pen state and distributes strokes and public turn state. Other phones can view the sketch. Room codes are for trusted groups. Anyone with the code can join. PeerJS uses a public signaling service for WebRTC connections, so connection metadata is visible to that service. Local tabs can connect via BroadcastChannel. No game database or private keys are required.

## Development

Serve the repository root with a static server such as `python3 -m http.server 8000` and open `http://localhost:8000`. Use HTTPS for testing on phones. Run `node --test tests/*.mjs` with a current Node.js release. The tests cover the match engine, synthetic light detection, local transport and simulated peer reconnection. Physical camera performance will vary with exposure, lighting and how steadily the camera is held.

The root of the Pages publishing branch contains the ready-to-serve files. Third-party files in vendor include PeerJS 1.5.5 and qrcode-generator 1.4.4 (MIT), DM Sans and Poppins (SIL Open Font License). Their license texts are included alongside them.
