package com.worldlens.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.world.level.block.state.BlockState;
import java.util.Locale;
import net.minecraft.world.level.chunk.LevelChunk;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Queue;

/**
 * Sends verified block data for chunks the desktop app asks about. The desktop
 * app only asks for chunks near the camera that it cannot show from real data.
 *
 * A full chunk is about 100k block states, so the exporter builds at most one
 * chunk per client tick and skips chunks the client has not loaded. It never
 * loads a chunk on its own: getChunk(..., false) returns null instead.
 */
public final class ChunkExporter {
    private static final Queue<int[]> QUEUE = new ArrayDeque<>();
    private static final int MAX_QUEUED = 256;

    private ChunkExporter() {
    }

    /** Called from the bridge listener when the desktop app asks for chunks. */
    public static void request(int cx, int cz) {
        synchronized (QUEUE) {
            if (QUEUE.size() >= MAX_QUEUED) return;
            for (int[] entry : QUEUE) {
                if (entry[0] == cx && entry[1] == cz) return;
            }
            QUEUE.add(new int[]{cx, cz});
        }
    }

    /** Called once per client tick. Builds and sends one queued chunk. */
    public static void tick(Minecraft client) {
        if (client.level == null || client.player == null || !BridgeClient.isConnected()) return;
        int[] next;
        synchronized (QUEUE) {
            next = QUEUE.poll();
        }
        if (next == null) return;
        JsonObject payload = build(client, client.level, next[0], next[1]);
        if (payload != null) {
            BridgeClient.sendData(payload);
        }
    }

    private static String stateKey(ResourceLocation id, BlockState state) {
        StringBuilder out = new StringBuilder(id.toString());
        if (state.getValues().isEmpty()) return out.toString();
        out.append('[');
        boolean first = true;
        for (var entry : state.getValues().entrySet()) {
            if (!first) out.append(',');
            first = false;
            Comparable<?> value = entry.getValue();
            String text = value instanceof Enum<?> e ? e.name().toLowerCase(Locale.ROOT) : String.valueOf(value);
            out.append(entry.getKey().getName()).append('=').append(text);
        }
        return out.append(']').toString();
    }

    private static JsonObject build(Minecraft client, ClientLevel level, int cx, int cz) {
        LevelChunk chunk;
        try {
            chunk = level.getChunkSource().getChunk(cx, cz, false);
        } catch (RuntimeException error) {
            return null;
        }
        if (chunk == null) return null;

        int minY = level.getMinBuildHeight();
        int height = Math.min(1024, level.getMaxBuildHeight() - minY);
        List<String> palette = new ArrayList<>();
        Map<String, Integer> paletteIds = new HashMap<>();
        byte[] runs = new byte[16 * 16 * height * 2];
        int cursor = 0;

        for (int x = 0; x < 16; x++) {
            for (int z = 0; z < 16; z++) {
                int runValue = -1;
                int runLength = 0;
                for (int y = 0; y < height; y++) {
                    BlockState state = chunk.getBlockState(new BlockPos(x, minY + y, z));
                    ResourceLocation id = BuiltInRegistries.BLOCK.getKey(state.getBlock());
                    String name = id == null ? "minecraft:air" : stateKey(id, state);
                    int index = paletteIds.computeIfAbsent(name, key -> {
                        palette.add(key);
                        return palette.size() - 1;
                    });
                    if (index == runValue && runLength < 255) {
                        runLength++;
                        continue;
                    }
                    if (runValue >= 0) {
                        runs[cursor++] = (byte) runValue;
                        runs[cursor++] = (byte) runLength;
                    }
                    runValue = index;
                    runLength = 1;
                }
                if (runValue >= 0) {
                    runs[cursor++] = (byte) runValue;
                    runs[cursor++] = (byte) runLength;
                }
            }
        }
        if (palette.size() > 255) {
            // The byte palette keeps chunks small. Vanilla never gets close.
            return null;
        }

        JsonObject chunkJson = new JsonObject();
        chunkJson.addProperty("type", "chunk");
        JsonObject data = new JsonObject();
        data.addProperty("dimension", level.dimension().location().toString());
        data.addProperty("cx", cx);
        data.addProperty("cz", cz);
        data.addProperty("minY", minY);
        data.addProperty("height", height);
        JsonArray paletteJson = new JsonArray();
        for (String name : palette) paletteJson.add(name);
        data.add("palette", paletteJson);
        data.addProperty("rle", Base64.getEncoder().encodeToString(java.util.Arrays.copyOf(runs, cursor)));
        chunkJson.add("chunk", data);
        return chunkJson;
    }
}
