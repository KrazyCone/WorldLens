package com.worldlens.companion;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Small client for the WorldLens desktop bridge. Everything runs off the game
 * thread: ticks enqueue at most one JSON message per interval and the HTTP
 * client delivers it asynchronously.
 */
public final class BridgeClient {
    private static final Gson GSON = new Gson();
    private static final long SEND_INTERVAL_MS = 500L;

    private static WebSocket socket;
    private static HttpClient http;
    private static final AtomicBoolean connecting = new AtomicBoolean(false);
    private static final AtomicBoolean sendInFlight = new AtomicBoolean(false);
    private static final AtomicLong lastSend = new AtomicLong(0);
    private static volatile boolean connected;
    private static volatile long retryAt;
    private static volatile String lastError = "";

    private BridgeClient() {
    }

    public static void tick(Minecraft client) {
        if (client.player == null) {
            return;
        }
        BridgeConfig config = BridgeConfig.get();
        if (!config.usable()) {
            return;
        }
        long now = System.currentTimeMillis();
        if (!connected) {
            if (now >= retryAt && connecting.compareAndSet(false, true)) {
                connect(config, now);
            }
            return;
        }
        if (now - lastSend.get() < SEND_INTERVAL_MS || !sendInFlight.compareAndSet(false, true)) {
            return;
        }
        JsonObject payload = StateCollector.collect(client, WorldLensCompanion.VERSION);
        if (payload == null) {
            sendInFlight.set(false);
            return;
        }
        lastSend.set(now);
        socket.sendText(GSON.toJson(payload), true).whenComplete((result, error) -> {
            sendInFlight.set(false);
            if (error != null) {
                connected = false;
            }
        });
    }

    private static void connect(BridgeConfig config, long now) {
        if (http == null) {
            http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        }
        try {
            http.newWebSocketBuilder()
                    .connectTimeout(Duration.ofSeconds(3))
                    .header("User-Agent", "WorldLensCompanion/" + WorldLensCompanion.VERSION)
                    .buildAsync(URI.create(config.url()), new Listener())
                    .whenComplete((ws, error) -> {
                        connecting.set(false);
                        if (error != null) {
                            connected = false;
                            retryAt = now + 3000;
                            lastError = error.getMessage() == null ? "bridge unavailable" : error.getMessage();
                            return;
                        }
                        socket = ws;
                        connected = true;
                        lastError = "";
                    });
        } catch (RuntimeException error) {
            connecting.set(false);
            connected = false;
            retryAt = now + 3000;
        }
    }

    public static boolean isConnected() {
        return connected;
    }

    /** Send one verified chunk payload. Called from the client thread. */
    public static void sendData(JsonObject payload) {
        WebSocket ws = socket;
        if (!connected || ws == null) return;
        ws.sendText(GSON.toJson(payload), true).whenComplete((result, error) -> {
            if (error != null) connected = false;
        });
    }

    public static String statusLine() {
        if (connected) {
            return "WorldLens bridge connected";
        }
        return lastError.isEmpty() ? "WorldLens bridge idle" : "WorldLens bridge: " + lastError;
    }

    private static final class Listener implements WebSocket.Listener {
        private final StringBuilder buffer = new StringBuilder();

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            buffer.append(data);
            if (last) {
                String message = buffer.toString();
                buffer.setLength(0);
                try {
                    JsonObject json = GSON.fromJson(message, JsonObject.class);
                    if (json == null) {
                        webSocket.request(1);
                        return null;
                    }
                    String type = json.has("type") ? json.get("type").getAsString() : "";
                    if ("waypoints".equals(type)) {
                        WorldLensCompanion.receiveWaypoints(json);
                    } else if ("chunk_request".equals(type) && json.has("chunks")) {
                        for (var entry : json.getAsJsonArray("chunks")) {
                            var chunk = entry.getAsJsonObject();
                            ChunkExporter.request(chunk.get("cx").getAsInt(), chunk.get("cz").getAsInt());
                        }
                    }
                } catch (RuntimeException ignored) {
                    // Ignore malformed messages rather than dropping the socket.
                }
            }
            webSocket.request(1);
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            connected = false;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            connected = false;
            return null;
        }
    }
}
