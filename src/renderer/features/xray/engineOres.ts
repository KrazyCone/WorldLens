import { normalizeBlockName, oreIdToBlock } from '../../world/blocks';

/**
 * cubiomes names a few rules differently from the block table in world/blocks.
 * Keep the mapping local so the shared table stays untouched.
 */
const EXTRA_ENGINE_BLOCKS: Record<string, string> = {
  ore_quartz_nether: 'nether_quartz_ore',
  ore_nether_quartz: 'nether_quartz_ore',
  ore_gold_deltas: 'nether_gold_ore',
  ore_gold_nether: 'nether_gold_ore',
};

export function engineOreToBlock(ore: string): string {
  return normalizeBlockName(EXTRA_ENGINE_BLOCKS[ore] ?? oreIdToBlock(ore));
}
