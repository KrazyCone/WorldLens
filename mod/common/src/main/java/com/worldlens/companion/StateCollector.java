package com.worldlens.companion;

import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ServerData;
import net.minecraft.client.player.LocalPlayer;
import net.minecraft.server.MinecraftServer;

/** Builds the state payload from information the client is allowed to see. */
final class StateCollector {
    private StateCollector() {
    }

    static JsonObject collect(Minecraft client, String modVersion) {
        LocalPlayer player = client.player;
        if (player == null) {
            return null;
        }
        JsonObject root = new JsonObject();
        root.addProperty("type", "state");
        root.addProperty("modVersion", modVersion);

        JsonObject playerJson = new JsonObject();
        playerJson.addProperty("name", player.getGameProfile().getName());
        playerJson.addProperty("uuid", player.getUUID().toString());
        playerJson.addProperty("x", round(player.getX()));
        playerJson.addProperty("y", round(player.getY()));
        playerJson.addProperty("z", round(player.getZ()));
        playerJson.addProperty("yaw", round(player.getYRot()));
        playerJson.addProperty("pitch", round(player.getXRot()));
        playerJson.addProperty("health", round(player.getHealth()));
        playerJson.addProperty("dimension", player.level().dimension().location().toString());
        root.add("player", playerJson);

        JsonObject world = new JsonObject();
        world.addProperty("dimension", player.level().dimension().location().toString());
        world.addProperty("multiplayer", !client.isLocalServer());
        world.addProperty("version", client.getLaunchedVersion());

        MinecraftServer server = client.getSingleplayerServer();
        if (server != null) {
            world.addProperty("seed", Long.toString(server.overworld().getSeed()));
        }
        ServerData remote = client.getCurrentServer();
        if (remote != null && remote.ip != null && !remote.ip.isEmpty()) {
            world.addProperty("serverAddress", remote.ip);
        }
        root.add("world", world);
        return root;
    }

    private static double round(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
