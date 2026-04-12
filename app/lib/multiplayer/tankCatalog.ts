import type { TankId } from './types';

/**
 * Playable tanks. The DPRK entry keeps the original in-code tank (model=null);
 * others load GLB meshes from public/assets/models/tanks/ (added in Phase 1 step 5).
 */

export interface TankCatalogEntry {
  id: TankId;
  label: string;
  country: string;
  flag: string; // emoji for lobby list
  /** Absolute path under /public, or null for the original in-code DPRK mesh. */
  model: string | null;
  /** Base hull tint applied on top of the mesh. */
  tint: string;
}

export const TANK_CATALOG: TankCatalogEntry[] = [
  {
    id: 'dprk',
    label: 'North Korea',
    country: 'DPRK',
    flag: '🇰🇵',
    model: null, // original in-code mesh (PlayerTankMesh)
    tint: '#6b7a3a',
  },
  {
    id: 'usa',
    label: 'USA',
    country: 'United States',
    flag: '🇺🇸',
    model: '/assets/models/tanks/tank_01.glb',
    tint: '#3a5fcd',
  },
  {
    id: 'russia',
    label: 'Russia',
    country: 'Russia',
    flag: '🇷🇺',
    model: '/assets/models/tanks/tank_02.glb',
    tint: '#b33333',
  },
  {
    id: 'china',
    label: 'China',
    country: 'China',
    flag: '🇨🇳',
    model: '/assets/models/tanks/tank_03.glb',
    tint: '#e6b800',
  },
  {
    id: 'germany',
    label: 'Germany',
    country: 'Germany',
    flag: '🇩🇪',
    model: '/assets/models/tanks/tank_04.glb',
    tint: '#444444',
  },
];

export const DEFAULT_TANK_ID: TankId = 'dprk';

export function getTank(id: TankId): TankCatalogEntry {
  return TANK_CATALOG.find((t) => t.id === id) ?? TANK_CATALOG[0];
}
