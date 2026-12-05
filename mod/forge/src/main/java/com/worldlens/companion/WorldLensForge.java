package com.worldlens.companion;

import net.minecraft.client.Minecraft;
import net.minecraftforge.common.MinecraftForge;
import net.minecraftforge.event.TickEvent;
import net.minecraftforge.fml.common.Mod;

@Mod(WorldLensCompanion.MOD_ID)
public final class WorldLensForge {
    public WorldLensForge() {
        WorldLensCompanion.initialize();
        MinecraftForge.EVENT_BUS.addListener(this::onClientTick);
    }

    private void onClientTick(TickEvent.ClientTickEvent event) {
        if (event.phase == TickEvent.Phase.END) {
            WorldLensCompanion.onClientTick(Minecraft.getInstance());
        }
    }
}
