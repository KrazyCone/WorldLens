package com.worldlens.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Loader-independent entry points used by the Fabric, Forge and NeoForge modules. */
public final class WorldLensCompanion {
    public static final String MOD_ID = "worldlens";
    public static final String VERSION = "0.1.1";
    private static final List<SyncedWaypoint> waypoints = Collections.synchronizedList(new ArrayList<>());

    private WorldLensCompanion() {
    }

    public static void initialize() {
        BridgeConfig.load();
    }

    public static void onClientTick(Minecraft client) {
        BridgeClient.tick(client);
        ChunkExporter.tick(client);
    }

    public static void receiveWaypoints(JsonObject message) {
        JsonElement list = message.get("waypoints");
        if (list == null || !list.isJsonArray()) {
            return;
        }
        JsonArray array = list.getAsJsonArray();
        waypoints.clear();
        for (JsonElement element : array) {
            if (!element.isJsonObject()) {
                continue;
            }
            JsonObject entry = element.getAsJsonObject();
            waypoints.add(new SyncedWaypoint(
                    optionalString(entry, "name", "Waypoint"),
                    optionalString(entry, "dimension", "overworld"),
                    optionalDouble(entry, "x"),
                    optionalDouble(entry, "y"),
                    optionalDouble(entry, "z")));
        }
    }

    public static List<SyncedWaypoint> syncedWaypoints() {
        return Collections.unmodifiableList(waypoints);
    }

    private static String optionalString(JsonObject object, String key, String fallback) {
        return object.has(key) && !object.get(key).isJsonNull() ? object.get(key).getAsString() : fallback;
    }

    private static double optionalDouble(JsonObject object, String key) {
        return object.has(key) && !object.get(key).isJsonNull() ? object.get(key).getAsDouble() : 0;
    }

    public record SyncedWaypoint(String name, String dimension, double x, double y, double z) {
    }
}
