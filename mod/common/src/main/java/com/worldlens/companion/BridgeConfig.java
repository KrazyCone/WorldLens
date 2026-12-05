package com.worldlens.companion;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import net.minecraft.client.Minecraft;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Connection settings written by the WorldLens desktop app when its local
 * bridge starts. The file lives in the game's config folder so a mod installed
 * into any launcher instance can find it without extra setup.
 */
public final class BridgeConfig {
    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();
    private static volatile BridgeConfig current = new BridgeConfig("127.0.0.1", 41739, "", true);

    public String host = "127.0.0.1";
    public int port = 41739;
    public String token = "";
    public boolean enabled = true;

    public BridgeConfig() {
    }

    public BridgeConfig(String host, int port, String token, boolean enabled) {
        this.host = host;
        this.port = port;
        this.token = token;
        this.enabled = enabled;
    }

    public static BridgeConfig get() {
        return current;
    }

    public static Path path() {
        return Minecraft.getInstance().gameDirectory.toPath().resolve("config").resolve("worldlens-bridge.json");
    }

    public static void reload() {
        Path file = path();
        if (!Files.exists(file)) {
            return;
        }
        try {
            String json = Files.readString(file, StandardCharsets.UTF_8);
            BridgeConfig parsed = GSON.fromJson(json, BridgeConfig.class);
            if (parsed != null && parsed.host != null && parsed.token != null) {
                current = parsed;
            }
        } catch (IOException | RuntimeException ignored) {
            // Keep the last good configuration if the file is being rewritten.
        }
    }

    public String url() {
        return "ws://" + host + ":" + port + "/worldlens?token=" + token;
    }

    public boolean usable() {
        return enabled && !token.isEmpty() && port > 0;
    }

    public static void load() {
        reload();
    }
}
