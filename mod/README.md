# WorldLens companion mod

The companion mod is a client-side Minecraft mod that tells the WorldLens desktop app where the player is and what world they are in. It is what makes the Live Minecraft page and player markers work. Servers do not need to install anything.

## Status

Source and build files for Fabric, Forge and NeoForge are in this folder. **No JAR has been built or published from this repository yet, and there is no CurseForge page.** Building requires a JDK and a Minecraft development environment; the app's build machine does not have one. The desktop side of the protocol is implemented and type-checked, but the two sides have not been tested together.

## How it connects

The desktop app starts a WebSocket server on `127.0.0.1:41739` (it picks the next free port if that one is busy). On start it writes a pairing file to the config folder of every Minecraft installation it finds:

```json
{ "host": "127.0.0.1", "port": 41739, "token": "...", "version": 1 }
```

The mod reads `config/worldlens-bridge.json` from its own game directory, connects to `ws://host:port/worldlens?token=...`, and reconnects every three seconds if the app is not running. The server only accepts loopback connections and the exact token. Nothing is exposed to the network.

## Messages

Mod to app, every 500 ms while a world is loaded:

```json
{
  "type": "state",
  "modVersion": "0.1.3",
  "player": {
    "name": "Player", "uuid": "...", "x": 120.5, "y": 71, "z": -340.2,
    "yaw": 90, "pitch": 12, "health": 20, "dimension": "minecraft:overworld"
  },
  "world": {
    "dimension": "minecraft:overworld",
    "multiplayer": false,
    "version": "1.21.1",
    "seed": "262",
    "serverAddress": "example.org"
  }
}
```

App to mod on connect and when waypoints change:

```json
{ "type": "hello", "version": 1, "waypoints": [] }
{ "type": "waypoints", "waypoints": [{ "name": "...", "dimension": "overworld", "x": 0, "y": 64, "z": 0 }] }
```

To request verified blocks, the app sends chunk coordinates. The mod answers with one chunk per client tick, and only if that chunk is already loaded:

```json
{ "type": "chunk_request", "chunks": [{ "cx": -34, "cz": -27 }] }
```

```json
{
  "type": "chunk",
  "chunk": {
    "dimension": "overworld", "cx": -34, "cz": -27,
    "minY": -64, "height": 384,
    "palette": ["minecraft:air", "minecraft:stone", "minecraft:water"],
    "rle": "base64 run-length bytes, two bytes per run (palette index, count), column-major, bottom to top"
  }
}
```

One full chunk is about 98k block states; the run-length stream is normally well under the 4 MB message limit. The app validates the expected length before it replaces a generated chunk. The mod stores received waypoints in memory and exposes them through `WorldLensCompanion.syncedWaypoints()`. In-game display of synced waypoints is not implemented yet.

What the mod cannot send: other players' inventories, server-side data, or anything the client does not receive. The seed is only available in singleplayer through the integrated server; on a server it is omitted.

## Building

Each loader is its own Gradle project so the three different toolchains do not fight over one build.

**Fabric 1.21.1** (JDK 21):

```bash
cd mod/fabric
gradle build
# mod/fabric/build/libs/worldlens-companion-fabric-0.1.3.jar
```

**NeoForge 1.21.1** (JDK 21):

```bash
cd mod/neoforge
gradle build
```

**Forge 1.20.1** (JDK 17):

```bash
cd mod/forge
gradle build
```

The shared sources are pulled in from `mod/common` by each build file, so the protocol and state collection live in one place. The Minecraft API calls use official Mojang mappings for all three loaders.

To make the desktop app offer one-click installation, put the built JAR in `mod/build/libs/` and run `npm run stage:mod` before packaging. `installCompanionMod` copies the newest `worldlens*.jar` into the selected installation's `mods` folder.

## Manual installation

Copy the JAR into the `mods` folder of the Fabric, Forge or NeoForge profile you play, start Minecraft, and open a world. The desktop app should show the connection on the Live Minecraft page.

## Tested

Nothing has been run in Minecraft from this repository. Before publishing a JAR, check the manual test list in [`../docs/TESTING.md`](../docs/TESTING.md#companion-mod).
