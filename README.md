# Kallanum Policum — Multiplayer Web Game

A mobile-friendly real-time browser game for 3–12 players. Includes private room codes, random matchmaking, secret roles, Police guessing, full character reveal and a scoreboard.

## Run locally

1. Install Node.js 18 or newer.
2. Extract this folder.
3. Open a terminal in this folder and run:
   ```bash
   npm install
   npm start
   ```
4. Open `http://localhost:3000`.

For testing with multiple phones on the same Wi-Fi, open `http://YOUR-COMPUTER-LAN-IP:3000` on each phone. The computer must remain running.

## Deploy online

Deploy this project to a Node.js hosting provider that supports persistent WebSocket connections. Set the start command to `npm start`. The host must support Socket.IO/WebSockets and keep one running server instance for this in-memory room implementation.

Important: rooms and live match scores are held in server memory and are cleared if the server restarts. For multiple server instances, use Redis only for Socket.IO room coordination. Keep the small wins.json file on persistent disk if you want the name-and-win counter to survive host restarts. No round history or played-match records are stored.

## Game rules implemented

- 3–12 players.
- 3 players: King, Police, Kallan.
- 4 players: King, Queen, Police, Kallan.
- More players add roles from the role hierarchy in `server.js`.
- Each player privately receives only their own character. Other players see hidden cards.
- Only the Police can submit a guess, and only another player can be selected.
- After the guess, all players' roles are revealed.
- Correct Police guess: Police +250, Kallan +0.
- Wrong Police guess: Police +0, Kallan +250.
- Other roles receive the default points in `ROLE_POOL` in `server.js`.

## Customize character hierarchy and points

Edit `ROLE_POOL` in `server.js`. The order in this list determines which roles are included for each player count. The `points` values are the default points for non-Police/Kallan roles. Police/Kallan special scoring is implemented separately in `finishGuess()`.

## Random matchmaking note

Random matchmaking places players into an open public random room. The room host starts the game once at least 3 players have joined. It does not automatically start a round, so more players can join up to the 12-player limit.

## Security / production notes

- Role assignment and guessing are handled server-side; the browser receives only the player's own role before reveal.
- This demo does not include accounts, round-history storage, chat, moderation, or anti-abuse rate limits. Match wins are stored only as player name plus win count in wins.json.
- Add authentication, database persistence, HTTPS, room expiry, and rate limits before a public commercial launch.


## Police visibility and timed rounds

- The Police character is publicly identified to every player at round start. All other roles remain private until the reveal.
- The Police has 20 seconds to select who they think is the Kallan.
- If the timer expires without a guess, the server automatically reveals every character; the Police receives 0 and the Kallan receives 250 points.
- After each round's result, there is a 10-second break. The next round begins automatically unless the match has finished.
- The 20-second guess timer and 10-second break are controlled by the server, not just by a browser countdown.


## Creator support and expanded character gallery
- The top-bar Chai fund button opens an optional contribution modal.
- The supplied Google Pay QR is served as `public/images/upi-qr.jpeg`; it decodes to UPI ID `pabhijith246@oksbi` and payee `Abhijith P`.
- Contributions are optional and are not required to create or join games.
- Players enter a display name only. There are no accounts, passwords, or logins. Private room joining still requires the room code plus the player's name; random matchmaking requires only the name.
- The homepage shows the four illustrated core characters and emoji tiles for the eight additional hierarchy roles: Minister, Commander, Inspector, Guard, Merchant, Village Head, Soldier, and Villager.
