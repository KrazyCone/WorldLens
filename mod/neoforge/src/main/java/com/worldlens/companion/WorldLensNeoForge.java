package com.worldlens.companion;

import net.minecraft.client.Minecraft;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.SubscribeEvent;
import net.neoforged.fml.common.EventBusSubscriber;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientTickEvent;

@Mod(WorldLensCompanion.MOD_ID)
@EventBusSubscriber(modid = WorldLensCompanion.MOD_ID, value = Dist.CLIENT)
public final class WorldLensNeoForge {
    public WorldLensNeoForge() {
        WorldLensCompanion.initialize();
    }

    @SubscribeEvent
    public static void onClientTick(ClientTickEvent.Post event) {
        WorldLensCompanion.onClientTick(Minecraft.getInstance());
    }
}
