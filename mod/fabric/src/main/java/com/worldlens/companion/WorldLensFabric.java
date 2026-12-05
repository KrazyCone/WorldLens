package com.worldlens.companion;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;

public final class WorldLensFabric implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        WorldLensCompanion.initialize();
        ClientTickEvents.END_CLIENT_TICK.register(WorldLensCompanion::onClientTick);
    }
}
