import {
  createEntityId,
  syncActiveLevelFields,
  type FloorLevel,
  type PlinthPlan,
  type UnitSystem,
} from '../schema/plan';
import { generatePlaygroundSite } from '../engine/terrain';
import { suggestOptimalPlacement } from '../engine/sitePlacement';

const NOW = '2026-12-22T15:30:00.000Z';

/**
 * Starter Template 1 (Default): Courtyard Studio Loft
 * 10.0m × 7.6m interior (76.0 m² / ~818 sq ft) + 10.0m × 2.4m South Terrace (-50mm FFL step-down)
 * All openings sit cleanly inside their host wall lengths; furniture sits inside rooms with walking clearances.
 */
const courtyardStudioLoft: PlinthPlan = {
  schemaVersion: 1,
  meta: {
    id: 'tpl-courtyard-studio',
    name: 'Courtyard Studio Loft',
    description: 'Sunlit 1-bedroom loft with north studio glazing, wet-wall consolidation, and stepped courtyard terrace.',
    units: 'imperial',
    ceilingHeightM: 2.85,
    gridModuleM: 0.4064,
    source: {
      kind: 'template',
      notes: ['Synthetic starter blueprint for Plinth.'],
    },
    updatedAt: NOW,
  },
  walls: [
    // Exterior shell (0.20m structural)
    { id: 'cs_wn1', start: [0, 0], end: [6.2, 0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_wn2', start: [6.2, 0], end: [10, 0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_we1', start: [10, 0], end: [10, 4.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_we2', start: [10, 4.6], end: [10, 7.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_ws1', start: [0, 7.6], end: [6.2, 7.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_ws2', start: [6.2, 7.6], end: [10, 7.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_ww1', start: [0, 0], end: [0, 4.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'cs_ww2', start: [0, 4.6], end: [0, 7.6], thicknessM: 0.2, structural: true, exterior: true },
    // Interior partitions (0.12m)
    { id: 'cs_mv1', start: [6.2, 0], end: [6.2, 4.6], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'cs_mv2', start: [6.2, 4.6], end: [6.2, 7.6], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'cs_mh1', start: [0, 4.6], end: [6.2, 4.6], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'cs_mh2', start: [6.2, 4.6], end: [10, 4.6], thicknessM: 0.12, structural: false, exterior: false },
  ],
  openings: [
    // Entry door (west living wall, len 4.6)
    { id: 'cs_o_entry', wallId: 'cs_ww1', kind: 'door', offsetM: 3.3, widthM: 0.95, heightM: 2.15, sillHeightM: 0, swing: 'left-in', openRatio: 0.18 },
    // North studio window (living, len 6.2)
    { id: 'cs_o_nw1', wallId: 'cs_wn1', kind: 'window', offsetM: 1.2, widthM: 3.6, heightM: 1.75, sillHeightM: 0.7, swing: 'none', openRatio: 0 },
    // Bedroom north egress window (len 3.8)
    { id: 'cs_o_nw2', wallId: 'cs_wn2', kind: 'window', offsetM: 0.95, widthM: 1.85, heightM: 1.35, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    // East bedroom clerestory/side window (len 4.6)
    { id: 'cs_o_ew1', wallId: 'cs_we1', kind: 'window', offsetM: 3.05, widthM: 1.1, heightM: 1.2, sillHeightM: 1.05, swing: 'none', openRatio: 0 },
    // Bath east high window (len 3.0)
    { id: 'cs_o_ew2', wallId: 'cs_we2', kind: 'window', offsetM: 1.3, widthM: 0.9, heightM: 0.85, sillHeightM: 1.35, swing: 'none', openRatio: 0 },
    // Terrace sliding glass door (south kitchen wall, len 6.2)
    { id: 'cs_o_sd1', wallId: 'cs_ws1', kind: 'sliding-door', offsetM: 2.4, widthM: 2.8, heightM: 2.2, sillHeightM: 0, swing: 'none', openRatio: 0.35 },
    // Living ↔ Kitchen wide open archway
    { id: 'cs_o_arch', wallId: 'cs_mh1', kind: 'archway', offsetM: 1.4, widthM: 3.8, heightM: 2.45, sillHeightM: 0, swing: 'none', openRatio: 1 },
    // Living → Bedroom door
    { id: 'cs_o_bed', wallId: 'cs_mv1', kind: 'door', offsetM: 3.25, widthM: 0.88, heightM: 2.1, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    // Kitchen → Bath door
    { id: 'cs_o_bath', wallId: 'cs_mv2', kind: 'door', offsetM: 0.3, widthM: 0.82, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
  ],
  rooms: [
    {
      id: 'cs_living',
      name: 'Living / Studio',
      zone: 'public',
      polygon: [[0, 0], [6.2, 0], [6.2, 4.6], [0, 4.6]],
      floorMaterial: 'oak',
      fflOffsetM: 0,
    },
    {
      id: 'cs_bedroom',
      name: 'Bedroom Alcove',
      zone: 'private',
      polygon: [[6.2, 0], [10, 0], [10, 4.6], [6.2, 4.6]],
      floorMaterial: 'parquet',
      fflOffsetM: 0,
    },
    {
      id: 'cs_kitchen',
      name: 'Kitchen & Dining',
      zone: 'public',
      polygon: [[0, 4.6], [6.2, 4.6], [6.2, 7.6], [0, 7.6]],
      floorMaterial: 'terrazzo',
      fflOffsetM: 0,
    },
    {
      id: 'cs_bath',
      name: 'Bath & Laundry',
      zone: 'service',
      polygon: [[6.2, 4.6], [10, 4.6], [10, 7.6], [6.2, 7.6]],
      floorMaterial: 'limestone',
      fflOffsetM: 0,
    },
    {
      id: 'cs_terrace',
      name: 'Courtyard Terrace',
      zone: 'exterior',
      polygon: [[0, 7.6], [10, 7.6], [10, 10], [0, 10]],
      floorMaterial: 'decking',
      fflOffsetM: -0.05,
    },
  ],
  furniture: [
    // Living / Studio
    { id: 'cs_f_rug', catalogId: 'rug-rect', x: 3.1, y: 2.15, rotationDeg: 0, widthM: 2.9, depthM: 2.1, heightM: 0.02, color: '#d4cec0' },
    { id: 'cs_f_sofa', catalogId: 'sofa-3seat', x: 3.1, y: 1.28, rotationDeg: 0, widthM: 2.2, depthM: 0.9, heightM: 0.85, color: '#5f6f80' },
    { id: 'cs_f_coffee', catalogId: 'coffee-table', x: 3.1, y: 2.38, rotationDeg: 0, widthM: 1.2, depthM: 0.6, heightM: 0.42, color: '#7a6248' },
    { id: 'cs_f_chair', catalogId: 'armchair', x: 4.82, y: 2.28, rotationDeg: -90, widthM: 0.82, depthM: 0.84, heightM: 0.86, color: '#9f764f' },
    { id: 'cs_f_lamp', catalogId: 'floor-lamp', x: 1.62, y: 1.05, rotationDeg: 0, widthM: 0.42, depthM: 0.42, heightM: 1.68, color: '#3b3f45' },
    { id: 'cs_f_desk', catalogId: 'desk-rect', x: 0.62, y: 1.85, rotationDeg: 90, widthM: 1.5, depthM: 0.68, heightM: 0.74, color: '#8f7250' },
    { id: 'cs_f_task', catalogId: 'office-chair', x: 1.28, y: 1.85, rotationDeg: -90, widthM: 0.58, depthM: 0.58, heightM: 1.02, color: '#3a4350' },
    { id: 'cs_f_shelf', catalogId: 'bookshelf', x: 5.78, y: 1.28, rotationDeg: 90, widthM: 1.2, depthM: 0.34, heightM: 1.95, color: '#5a4e42' },
    { id: 'cs_f_plant1', catalogId: 'planter-large', x: 5.45, y: 0.58, rotationDeg: 0, widthM: 0.52, depthM: 0.52, heightM: 1.28, color: '#476a52' },
    // Kitchen & Dining
    { id: 'cs_f_fridge', catalogId: 'fridge', x: 0.56, y: 5.2, rotationDeg: 90, widthM: 0.8, depthM: 0.72, heightM: 1.8, color: '#bcc2c7' },
    { id: 'cs_f_sink', catalogId: 'sink-unit', x: 0.52, y: 6.08, rotationDeg: 90, widthM: 0.84, depthM: 0.62, heightM: 0.91, color: '#9ca4a6' },
    { id: 'cs_f_stove', catalogId: 'range-stove', x: 0.54, y: 6.9, rotationDeg: 90, widthM: 0.76, depthM: 0.66, heightM: 0.92, color: '#3c434a' },
    { id: 'cs_f_cbase', catalogId: 'counter-base', x: 1.45, y: 7.1, rotationDeg: 180, widthM: 0.9, depthM: 0.6, heightM: 0.91, color: '#8d887c' },
    { id: 'cs_f_dining', catalogId: 'dining-table-4', x: 3.72, y: 6.05, rotationDeg: 0, widthM: 1.45, depthM: 0.86, heightM: 0.75, color: '#9b7b52' },
    { id: 'cs_f_dc1', catalogId: 'dining-chair', x: 3.32, y: 5.36, rotationDeg: 0, widthM: 0.45, depthM: 0.48, heightM: 0.84, color: '#5c5850' },
    { id: 'cs_f_dc2', catalogId: 'dining-chair', x: 4.12, y: 5.36, rotationDeg: 0, widthM: 0.45, depthM: 0.48, heightM: 0.84, color: '#5c5850' },
    { id: 'cs_f_dc3', catalogId: 'dining-chair', x: 3.32, y: 6.72, rotationDeg: 180, widthM: 0.45, depthM: 0.48, heightM: 0.84, color: '#5c5850' },
    { id: 'cs_f_dc4', catalogId: 'dining-chair', x: 4.12, y: 6.72, rotationDeg: 180, widthM: 0.45, depthM: 0.48, heightM: 0.84, color: '#5c5850' },
    // Bedroom Alcove
    { id: 'cs_f_bed', catalogId: 'bed-queen', x: 8.76, y: 2.02, rotationDeg: -90, widthM: 1.53, depthM: 2.03, heightM: 1.12, color: '#7b8378' },
    { id: 'cs_f_ns1', catalogId: 'nightstand', x: 9.52, y: 0.88, rotationDeg: -90, widthM: 0.48, depthM: 0.42, heightM: 0.56, color: '#6b5e50' },
    { id: 'cs_f_ns2', catalogId: 'nightstand', x: 9.52, y: 3.16, rotationDeg: -90, widthM: 0.48, depthM: 0.42, heightM: 0.56, color: '#6b5e50' },
    { id: 'cs_f_ward', catalogId: 'wardrobe', x: 8.45, y: 4.14, rotationDeg: 180, widthM: 1.65, depthM: 0.6, heightM: 2.15, color: '#5c5850' },
    { id: 'cs_f_dress', catalogId: 'dresser', x: 6.62, y: 1.9, rotationDeg: 90, widthM: 1.25, depthM: 0.46, heightM: 0.85, color: '#7b6c5c' },
    // Bath & Laundry
    { id: 'cs_f_vanity', catalogId: 'bath-vanity', x: 7.42, y: 5.02, rotationDeg: 0, widthM: 0.96, depthM: 0.5, heightM: 0.86, color: '#7e8991' },
    { id: 'cs_f_toilet', catalogId: 'toilet', x: 8.42, y: 5.1, rotationDeg: 0, widthM: 0.42, depthM: 0.66, heightM: 0.78, color: '#e6e4de' },
    { id: 'cs_f_wd', catalogId: 'washer-dryer', x: 9.38, y: 5.14, rotationDeg: 0, widthM: 0.68, depthM: 0.7, heightM: 1.78, color: '#cfd3d6' },
    { id: 'cs_f_shower', catalogId: 'shower-stall', x: 9.28, y: 6.86, rotationDeg: 0, widthM: 1.0, depthM: 1.0, heightM: 2.05, color: '#b4c2c8' },
    // Terrace
    { id: 'cs_f_tplanter1', catalogId: 'planter-large', x: 0.9, y: 8.75, rotationDeg: 0, widthM: 0.62, depthM: 0.62, heightM: 1.1, color: '#456850' },
    { id: 'cs_f_tplanter2', catalogId: 'planter-large', x: 8.95, y: 8.75, rotationDeg: 0, widthM: 0.62, depthM: 0.62, heightM: 1.1, color: '#456850' },
    { id: 'cs_f_tbench', catalogId: 'entry-bench', x: 4.9, y: 9.15, rotationDeg: 180, widthM: 1.4, depthM: 0.48, heightM: 0.46, color: '#8f7150' },
  ],
  stairs: [],
  voids: [],
  measurements: [],
};

/**
 * Starter Template 2: 2-Bedroom Modern Apartment
 * 12.0m × 8.2m interior (98.4 m² / ~1,059 sq ft) + 4.4m × 1.8m Balcony
 * Split-bedroom privacy layout with central kitchen/living arterial spine.
 */
const twoBedModernApartment: PlinthPlan = {
  schemaVersion: 1,
  meta: {
    id: 'tpl-2br-modern',
    name: '2-Bedroom Modern Apartment',
    description: 'Split-bedroom layout buffering both suites from a central living/kitchen spine and balcony.',
    units: 'metric',
    ceilingHeightM: 2.75,
    gridModuleM: 0.3,
    source: {
      kind: 'template',
      notes: ['Synthetic starter blueprint for Plinth.'],
    },
    updatedAt: NOW,
  },
  walls: [
    // Exterior perimeter
    { id: 'ap_wn1', start: [0, 0], end: [4, 0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_wn2', start: [4, 0], end: [8.2, 0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_wn3', start: [8.2, 0], end: [12, 0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_we1', start: [12, 0], end: [12, 4.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_we2', start: [12, 4.6], end: [12, 8.2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_ws1', start: [0, 8.2], end: [4, 8.2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_ws2', start: [4, 8.2], end: [8.2, 8.2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_ws3', start: [8.2, 8.2], end: [12, 8.2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_ww1', start: [0, 0], end: [0, 4.6], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'ap_ww2', start: [0, 4.6], end: [0, 8.2], thicknessM: 0.2, structural: true, exterior: true },
    // Interior partitions
    { id: 'ap_iv1', start: [4, 0], end: [4, 4.6], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'ap_iv2', start: [4, 4.6], end: [4, 8.2], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'ap_iv3', start: [8.2, 0], end: [8.2, 4.6], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'ap_iv4', start: [8.2, 4.6], end: [8.2, 8.2], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'ap_ih1', start: [0, 4.6], end: [4, 4.6], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'ap_ih2', start: [4, 4.6], end: [8.2, 4.6], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'ap_ih3', start: [8.2, 4.6], end: [12, 4.6], thicknessM: 0.12, structural: false, exterior: false },
  ],
  openings: [
    // Entry door south center
    { id: 'ap_o_entry', wallId: 'ap_ws2', kind: 'door', offsetM: 0.5, widthM: 0.95, heightM: 2.15, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
    // Living north sliding glass door to balcony
    { id: 'ap_o_balc', wallId: 'ap_wn2', kind: 'sliding-door', offsetM: 0.7, widthM: 2.8, heightM: 2.2, sillHeightM: 0, swing: 'none', openRatio: 0.25 },
    // Bedroom windows
    { id: 'ap_o_b1w', wallId: 'ap_wn1', kind: 'window', offsetM: 1.0, widthM: 1.9, heightM: 1.35, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    { id: 'ap_o_b2w', wallId: 'ap_wn3', kind: 'window', offsetM: 0.95, widthM: 1.9, heightM: 1.35, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    // Bath window west & study/guest bath east
    { id: 'ap_o_bath1w', wallId: 'ap_ww2', kind: 'window', offsetM: 1.35, widthM: 0.85, heightM: 0.8, sillHeightM: 1.4, swing: 'none', openRatio: 0 },
    { id: 'ap_o_bath2w', wallId: 'ap_we2', kind: 'window', offsetM: 1.35, widthM: 0.85, heightM: 0.8, sillHeightM: 1.4, swing: 'none', openRatio: 0 },
    // Archway between Living and Kitchen
    { id: 'ap_o_arch', wallId: 'ap_ih2', kind: 'archway', offsetM: 0.5, widthM: 3.2, heightM: 2.4, sillHeightM: 0, swing: 'none', openRatio: 1 },
    // Interior doors
    { id: 'ap_o_d1', wallId: 'ap_iv1', kind: 'door', offsetM: 3.45, widthM: 0.86, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
    { id: 'ap_o_d2', wallId: 'ap_iv3', kind: 'door', offsetM: 3.45, widthM: 0.86, heightM: 2.1, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'ap_o_d3', wallId: 'ap_ih1', kind: 'door', offsetM: 2.75, widthM: 0.78, heightM: 2.1, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'ap_o_d4', wallId: 'ap_iv4', kind: 'door', offsetM: 0.5, widthM: 0.8, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
  ],
  rooms: [
    { id: 'ap_bed1', name: 'Primary Suite', zone: 'private', polygon: [[0, 0], [4, 0], [4, 4.6], [0, 4.6]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'ap_living', name: 'Living & Dining', zone: 'public', polygon: [[4, 0], [8.2, 0], [8.2, 4.6], [4, 4.6]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'ap_bed2', name: 'Bedroom 2 / Study', zone: 'private', polygon: [[8.2, 0], [12, 0], [12, 4.6], [8.2, 4.6]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'ap_bath1', name: 'Primary Bath', zone: 'service', polygon: [[0, 4.6], [4, 4.6], [4, 8.2], [0, 8.2]], floorMaterial: 'limestone', fflOffsetM: 0 },
    { id: 'ap_kitchen', name: 'Kitchen & Foyer', zone: 'public', polygon: [[4, 4.6], [8.2, 4.6], [8.2, 8.2], [4, 8.2]], floorMaterial: 'terrazzo', fflOffsetM: 0 },
    { id: 'ap_bath2', name: 'Guest Bath', zone: 'service', polygon: [[8.2, 4.6], [12, 4.6], [12, 8.2], [8.2, 8.2]], floorMaterial: 'slate', fflOffsetM: 0 },
    { id: 'ap_balcony', name: 'North Balcony', zone: 'exterior', polygon: [[4, -1.9], [8.2, -1.9], [8.2, 0], [4, 0]], floorMaterial: 'decking', fflOffsetM: -0.05 },
  ],
  furniture: [
    // Primary Suite
    { id: 'ap_f_king', catalogId: 'bed-king', x: 1.25, y: 2.05, rotationDeg: 90, widthM: 1.93, depthM: 2.03, heightM: 1.15, color: '#7a838a' },
    { id: 'ap_f_ns1', catalogId: 'nightstand', x: 0.45, y: 0.72, rotationDeg: 90, widthM: 0.48, depthM: 0.42, heightM: 0.58, color: '#6b5e50' },
    { id: 'ap_f_ns2', catalogId: 'nightstand', x: 0.45, y: 3.38, rotationDeg: 90, widthM: 0.48, depthM: 0.42, heightM: 0.58, color: '#6b5e50' },
    { id: 'ap_f_w1', catalogId: 'wardrobe', x: 1.65, y: 4.18, rotationDeg: 180, widthM: 1.6, depthM: 0.6, heightM: 2.15, color: '#5c5850' },
    // Living & Dining
    { id: 'ap_f_rug', catalogId: 'rug-rect', x: 6.05, y: 2.1, rotationDeg: 0, widthM: 2.6, depthM: 1.8, heightM: 0.02, color: '#d4cec0' },
    { id: 'ap_f_sofa', catalogId: 'sofa-sectional', x: 5.55, y: 1.95, rotationDeg: 90, widthM: 2.5, depthM: 1.45, heightM: 0.85, color: '#556578' },
    { id: 'ap_f_ct', catalogId: 'coffee-table', x: 6.55, y: 1.95, rotationDeg: 90, widthM: 1.1, depthM: 0.55, heightM: 0.42, color: '#7c6246' },
    { id: 'ap_f_mc', catalogId: 'media-console', x: 7.82, y: 1.95, rotationDeg: -90, widthM: 1.6, depthM: 0.42, heightM: 0.56, color: '#454e59' },
    { id: 'ap_f_dt', catalogId: 'dining-table-4', x: 6.1, y: 3.78, rotationDeg: 0, widthM: 1.35, depthM: 0.82, heightM: 0.75, color: '#9c7d56' },
    // Bedroom 2 / Study
    { id: 'ap_f_q2', catalogId: 'bed-queen', x: 10.75, y: 1.85, rotationDeg: -90, widthM: 1.53, depthM: 2.03, heightM: 1.12, color: '#7f897e' },
    { id: 'ap_f_desk', catalogId: 'desk-rect', x: 10.75, y: 3.95, rotationDeg: 180, widthM: 1.4, depthM: 0.68, heightM: 0.74, color: '#8f7250' },
    { id: 'ap_f_och', catalogId: 'office-chair', x: 10.75, y: 3.25, rotationDeg: 0, widthM: 0.58, depthM: 0.58, heightM: 1.02, color: '#3f4752' },
    // Kitchen
    { id: 'ap_f_isl', catalogId: 'kitchen-island', x: 6.2, y: 5.75, rotationDeg: 0, widthM: 1.9, depthM: 0.88, heightM: 0.91, color: '#566861' },
    { id: 'ap_f_fr', catalogId: 'fridge', x: 4.55, y: 5.55, rotationDeg: 90, widthM: 0.8, depthM: 0.72, heightM: 1.8, color: '#bcc2c7' },
    { id: 'ap_f_st', catalogId: 'range-stove', x: 4.55, y: 6.45, rotationDeg: 90, widthM: 0.76, depthM: 0.66, heightM: 0.92, color: '#3c434a' },
    { id: 'ap_f_sk', catalogId: 'sink-unit', x: 7.72, y: 6.35, rotationDeg: -90, widthM: 0.82, depthM: 0.62, heightM: 0.91, color: '#9ca4a6' },
    // Primary Bath
    { id: 'ap_f_tub', catalogId: 'bathtub', x: 1.15, y: 7.55, rotationDeg: 0, widthM: 1.68, depthM: 0.76, heightM: 0.58, color: '#eae8e2' },
    { id: 'ap_f_bv1', catalogId: 'bath-vanity', x: 1.25, y: 5.05, rotationDeg: 0, widthM: 1.1, depthM: 0.52, heightM: 0.86, color: '#848f96' },
    { id: 'ap_f_wc1', catalogId: 'toilet', x: 2.35, y: 5.12, rotationDeg: 0, widthM: 0.42, depthM: 0.66, heightM: 0.78, color: '#e6e4de' },
    { id: 'ap_f_sh1', catalogId: 'shower-stall', x: 3.32, y: 7.52, rotationDeg: 0, widthM: 0.98, depthM: 0.98, heightM: 2.05, color: '#b4c2c8' },
    // Guest Bath
    { id: 'ap_f_bv2', catalogId: 'bath-vanity', x: 9.75, y: 7.74, rotationDeg: 180, widthM: 0.9, depthM: 0.52, heightM: 0.86, color: '#848f96' },
    { id: 'ap_f_wc2', catalogId: 'toilet', x: 10.72, y: 7.68, rotationDeg: 180, widthM: 0.42, depthM: 0.66, heightM: 0.78, color: '#e6e4de' },
    { id: 'ap_f_sh2', catalogId: 'shower-stall', x: 11.3, y: 5.32, rotationDeg: 0, widthM: 0.98, depthM: 0.98, heightM: 2.05, color: '#b4c2c8' },
    { id: 'ap_f_wd', catalogId: 'washer-dryer', x: 9.15, y: 5.12, rotationDeg: 0, widthM: 0.7, depthM: 0.7, heightM: 1.78, color: '#cfd3d6' },
  ],
  stairs: [],
  voids: [],
  measurements: [],
};

/**
 * Starter Template 3: Resilient Coastal Villa (CMU 16" / 0.4064m Modular Grid)
 * Footprint: 36 × 24 modules = 48 ft × 32 ft = 14.6304m × 9.7536m (~1,536 sq ft interior)
 * Includes dedicated Solar / Battery / Cistern resilience core and stepped covered terrace.
 */
const M = 0.4064; // 16-inch CMU module
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const X0 = 0;
const X1 = r3(12 * M); // 4.877m (16 ft)
const X2 = r3(26 * M); // 10.566m (34' 8")
const X3 = r3(36 * M); // 14.630m (48 ft)
const Y0 = 0;
const Y1 = r3(12 * M); // 4.877m (16 ft)
const Y2 = r3(24 * M); // 9.754m (32 ft)
const YT = r3(32 * M); // 13.005m (terrace depth 10' 8")

const resilientCoastalVilla: PlinthPlan = {
  schemaVersion: 1,
  meta: {
    id: 'tpl-coastal-villa',
    name: 'Resilient Coastal Villa',
    description: '48×32 ft CMU-modular villa (16" grid) with dedicated battery/cistern core and rain-stepped terrace.',
    units: 'imperial',
    ceilingHeightM: 3.048,
    gridModuleM: 0.4064,
    source: {
      kind: 'template',
      notes: ['Aligned strictly to 16" (0.4064m) CMU structural modules.', 'Synthetic starter blueprint for Plinth.'],
    },
    updatedAt: NOW,
  },
  walls: [
    // Exterior 8" (0.2032m) CMU shear walls
    { id: 'cv_wn1', start: [X0, Y0], end: [X1, Y0], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_wn2', start: [X1, Y0], end: [X2, Y0], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_wn3', start: [X2, Y0], end: [X3, Y0], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_we1', start: [X3, Y0], end: [X3, Y1], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_we2', start: [X3, Y1], end: [X3, Y2], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_ws1', start: [X0, Y2], end: [X1, Y2], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_ws2', start: [X1, Y2], end: [X2, Y2], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_ws3', start: [X2, Y2], end: [X3, Y2], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_ww1', start: [X0, Y0], end: [X0, Y1], thicknessM: 0.2032, structural: true, exterior: true },
    { id: 'cv_ww2', start: [X0, Y1], end: [X0, Y2], thicknessM: 0.2032, structural: true, exterior: true },
    // Interior walls (acoustic 8" CMU separating resilience core from bedroom wing)
    { id: 'cv_iv1', start: [X1, Y0], end: [X1, Y1], thicknessM: 0.15, structural: true, exterior: false },
    { id: 'cv_iv2', start: [X1, Y1], end: [X1, Y2], thicknessM: 0.2032, structural: true, exterior: false },
    { id: 'cv_iv3', start: [X2, Y0], end: [X2, Y1], thicknessM: 0.2032, structural: true, exterior: false },
    { id: 'cv_iv4', start: [X2, Y1], end: [X2, Y2], thicknessM: 0.15, structural: true, exterior: false },
    { id: 'cv_ih1', start: [X0, Y1], end: [X1, Y1], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'cv_ih2', start: [X1, Y1], end: [X2, Y1], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'cv_ih3', start: [X2, Y1], end: [X3, Y1], thicknessM: 0.15, structural: true, exterior: false },
  ],
  openings: [
    // Main entry north living
    { id: 'cv_o_entry', wallId: 'cv_wn2', kind: 'door', offsetM: 0.8, widthM: 1.0, heightM: 2.2, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    // Terrace sliders (wide leeward openings)
    { id: 'cv_o_sl1', wallId: 'cv_ws2', kind: 'sliding-door', offsetM: 1.0, widthM: 3.6, heightM: 2.4, sillHeightM: 0, swing: 'none', openRatio: 0.3 },
    { id: 'cv_o_sl2', wallId: 'cv_ws1', kind: 'sliding-door', offsetM: 1.2, widthM: 2.4, heightM: 2.2, sillHeightM: 0, swing: 'none', openRatio: 0 },
    // Bedrooms & living windows (IRC R310/R303 compliant)
    { id: 'cv_o_w1', wallId: 'cv_wn1', kind: 'window', offsetM: 1.4, widthM: 2.0, heightM: 1.4, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    { id: 'cv_o_w2', wallId: 'cv_ww1', kind: 'window', offsetM: 1.5, widthM: 1.8, heightM: 1.4, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    { id: 'cv_o_w3', wallId: 'cv_wn2', kind: 'window', offsetM: 2.7, widthM: 2.2, heightM: 1.5, sillHeightM: 0.8, swing: 'none', openRatio: 0 },
    { id: 'cv_o_w4', wallId: 'cv_we2', kind: 'window', offsetM: 1.4, widthM: 1.9, heightM: 1.4, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    // Service / resilience exterior access door
    { id: 'cv_o_mech', wallId: 'cv_we1', kind: 'door', offsetM: 2.0, widthM: 0.95, heightM: 2.1, sillHeightM: 0, swing: 'right-out', openRatio: 0 },
    // Bath window
    { id: 'cv_o_bw', wallId: 'cv_ww2', kind: 'window', offsetM: 1.6, widthM: 0.9, heightM: 0.85, sillHeightM: 1.35, swing: 'none', openRatio: 0 },
    // Open archway Kitchen ↔ Great Room
    { id: 'cv_o_arch', wallId: 'cv_ih2', kind: 'archway', offsetM: 0.8, widthM: 4.1, heightM: 2.6, sillHeightM: 0, swing: 'none', openRatio: 1 },
    // Interior doors
    { id: 'cv_o_d_m1', wallId: 'cv_iv1', kind: 'door', offsetM: 3.55, widthM: 0.9, heightM: 2.15, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'cv_o_d_b1', wallId: 'cv_ih1', kind: 'door', offsetM: 3.3, widthM: 0.82, heightM: 2.1, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'cv_o_d_g1', wallId: 'cv_iv4', kind: 'door', offsetM: 0.55, widthM: 0.9, heightM: 2.15, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
    { id: 'cv_o_d_core', wallId: 'cv_iv3', kind: 'door', offsetM: 3.6, widthM: 0.85, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
  ],
  rooms: [
    { id: 'cv_master', name: 'Primary Suite', zone: 'private', polygon: [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]], floorMaterial: 'limestone', fflOffsetM: 0 },
    { id: 'cv_kitchen', name: 'Kitchen & Pantry', zone: 'public', polygon: [[X1, Y0], [X2, Y0], [X2, Y1], [X1, Y1]], floorMaterial: 'terrazzo', fflOffsetM: 0 },
    { id: 'cv_resilience', name: 'Resilience Core', zone: 'service', polygon: [[X2, Y0], [X3, Y0], [X3, Y1], [X2, Y1]], floorMaterial: 'concrete', fflOffsetM: -0.05 },
    { id: 'cv_mbath', name: 'Primary Bath', zone: 'service', polygon: [[X0, Y1], [X1, Y1], [X1, Y2], [X0, Y2]], floorMaterial: 'slate', fflOffsetM: 0 },
    { id: 'cv_great', name: 'Great Room', zone: 'public', polygon: [[X1, Y1], [X2, Y1], [X2, Y2], [X1, Y2]], floorMaterial: 'limestone', fflOffsetM: 0 },
    { id: 'cv_guest', name: 'Guest Suite', zone: 'private', polygon: [[X2, Y1], [X3, Y1], [X3, Y2], [X2, Y2]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'cv_terrace', name: 'Covered Terrace', zone: 'exterior', polygon: [[X0, Y2], [X3, Y2], [X3, YT], [X0, YT]], floorMaterial: 'decking', fflOffsetM: -0.05 },
  ],
  furniture: [
    // Primary Suite
    { id: 'cv_f_king', catalogId: 'bed-king', x: 1.65, y: 2.35, rotationDeg: 90, widthM: 1.93, depthM: 2.03, heightM: 1.15, color: '#8d877b' },
    { id: 'cv_f_ns1', catalogId: 'nightstand', x: 0.52, y: 0.96, rotationDeg: 90, widthM: 0.5, depthM: 0.42, heightM: 0.58, color: '#6b5e50' },
    { id: 'cv_f_ns2', catalogId: 'nightstand', x: 0.52, y: 3.74, rotationDeg: 90, widthM: 0.5, depthM: 0.42, heightM: 0.58, color: '#6b5e50' },
    { id: 'cv_f_ward', catalogId: 'wardrobe', x: 4.3, y: 1.55, rotationDeg: -90, widthM: 1.8, depthM: 0.6, heightM: 2.15, color: '#5c5850' },
    // Kitchen & Pantry
    { id: 'cv_f_isl', catalogId: 'kitchen-island', x: 7.7, y: 3.1, rotationDeg: 0, widthM: 2.3, depthM: 0.95, heightM: 0.91, color: '#566861' },
    { id: 'cv_f_fr', catalogId: 'fridge', x: 5.5, y: 1.05, rotationDeg: 90, widthM: 0.86, depthM: 0.74, heightM: 1.82, color: '#bcc2c7' },
    { id: 'cv_f_st', catalogId: 'range-stove', x: 5.45, y: 2.15, rotationDeg: 90, widthM: 0.8, depthM: 0.66, heightM: 0.92, color: '#3c434a' },
    { id: 'cv_f_sk', catalogId: 'sink-unit', x: 7.85, y: 0.58, rotationDeg: 0, widthM: 0.9, depthM: 0.62, heightM: 0.91, color: '#9ca4a6' },
    { id: 'cv_f_dt6', catalogId: 'dining-table-6', x: 9.25, y: 2.15, rotationDeg: 90, widthM: 1.85, depthM: 0.92, heightM: 0.75, color: '#9c7d56' },
    // Resilience Core (off-grid utility room)
    { id: 'cv_f_cistern', catalogId: 'cistern-tank', x: 13.7, y: 1.15, rotationDeg: 0, widthM: 1.35, depthM: 1.1, heightM: 1.5, color: '#6b8594' },
    { id: 'cv_f_batt', catalogId: 'battery-wall', x: 11.15, y: 1.45, rotationDeg: 90, widthM: 1.5, depthM: 0.28, heightM: 1.72, color: '#3d4856' },
    { id: 'cv_f_inv', catalogId: 'inverter-rack', x: 11.15, y: 2.95, rotationDeg: 90, widthM: 0.95, depthM: 0.45, heightM: 1.8, color: '#525e6c' },
    { id: 'cv_f_wh', catalogId: 'water-heater', x: 13.7, y: 4.15, rotationDeg: 0, widthM: 0.66, depthM: 0.66, heightM: 1.7, color: '#c3c8cb' },
    { id: 'cv_f_wd', catalogId: 'washer-dryer', x: 12.6, y: 4.15, rotationDeg: 180, widthM: 0.72, depthM: 0.72, heightM: 1.78, color: '#cfd3d6' },
    // Great Room
    { id: 'cv_f_rug', catalogId: 'rug-rect', x: 7.7, y: 7.25, rotationDeg: 0, widthM: 3.3, depthM: 2.3, heightM: 0.02, color: '#d4cec0' },
    { id: 'cv_f_sec', catalogId: 'sofa-sectional', x: 7.1, y: 7.15, rotationDeg: 90, widthM: 2.75, depthM: 1.65, heightM: 0.85, color: '#556578' },
    { id: 'cv_f_ct', catalogId: 'coffee-table', x: 8.2, y: 7.25, rotationDeg: 90, widthM: 1.25, depthM: 0.62, heightM: 0.42, color: '#7a6248' },
    { id: 'cv_f_pl', catalogId: 'planter-large', x: 5.55, y: 8.95, rotationDeg: 0, widthM: 0.58, depthM: 0.58, heightM: 1.32, color: '#476a52' },
    // Primary Bath
    { id: 'cv_f_tub', catalogId: 'bathtub', x: 1.25, y: 8.8, rotationDeg: 0, widthM: 1.72, depthM: 0.78, heightM: 0.58, color: '#eae8e2' },
    { id: 'cv_f_bv', catalogId: 'bath-vanity', x: 1.35, y: 5.45, rotationDeg: 0, widthM: 1.3, depthM: 0.52, heightM: 0.86, color: '#848f96' },
    { id: 'cv_f_wc', catalogId: 'toilet', x: 2.55, y: 5.55, rotationDeg: 0, widthM: 0.42, depthM: 0.68, heightM: 0.78, color: '#e6e4de' },
    { id: 'cv_f_sh', catalogId: 'shower-stall', x: 4.05, y: 8.78, rotationDeg: 0, widthM: 1.15, depthM: 1.15, heightM: 2.05, color: '#b4c2c8' },
    // Guest Suite
    { id: 'cv_f_gbed', catalogId: 'bed-queen', x: 13.3, y: 7.45, rotationDeg: -90, widthM: 1.53, depthM: 2.03, heightM: 1.12, color: '#7b8378' },
    { id: 'cv_f_gward', catalogId: 'wardrobe', x: 12.2, y: 5.4, rotationDeg: 0, widthM: 1.5, depthM: 0.6, heightM: 2.15, color: '#5c5850' },
    // Covered Terrace
    { id: 'cv_f_td', catalogId: 'dining-table-6', x: 7.7, y: 11.45, rotationDeg: 0, widthM: 2.0, depthM: 0.96, heightM: 0.75, color: '#8d6c47' },
    { id: 'cv_f_tpl1', catalogId: 'planter-large', x: 1.2, y: 11.8, rotationDeg: 0, widthM: 0.68, depthM: 0.68, heightM: 1.25, color: '#476a52' },
    { id: 'cv_f_tpl2', catalogId: 'planter-large', x: 13.5, y: 11.8, rotationDeg: 0, widthM: 0.68, depthM: 0.68, heightM: 1.25, color: '#476a52' },
  ],
  stairs: [],
  voids: [],
  measurements: [],
};

const HX0 = 0;
const HX1 = r3(11 * M); // 4.47m
const HX2 = r3(22 * M); // 8.941m
const HX3 = r3(33 * M); // 13.411m
const HY0 = 0;
const HY1 = r3(10 * M); // 4.064m
const HY2 = r3(21 * M); // 8.534m
const HYT = r3(27 * M); // 10.973m

const hillsideSite = (() => {
  const site = generatePlaygroundSite('coastal-bluff', {
    name: 'Coastal Bluff Overlook',
    widthM: 36,
    depthM: 30,
    slopePct: 22,
    slopeBearingDeg: 180,
    roughness: 0.35,
  });
  // Center the 13.41m x 10.97m hillside villa cleanly inside buildable setbacks with balanced cut/fill
  site.placement = {
    offsetX: -6.705,
    offsetY: -5.9,
    rotationDeg: 0,
    padElevationM: 7.22,
  };
  return site;
})();

const hillsideLowerLevel: FloorLevel = {
  id: 'hw_lvl_lower',
  name: 'Lower Walk-Out',
  index: -1,
  elevationM: -2.95,
  storyHeightM: 2.95,
  slabThicknessM: 0.24,
  walls: [
    // Exterior shell (retaining uphill north + walk-out south)
    { id: 'hwl_wn1', start: [HX0, HY0], end: [HX1, HY0], thicknessM: 0.24, structural: true, exterior: true },
    { id: 'hwl_wn2', start: [HX1, HY0], end: [HX2, HY0], thicknessM: 0.24, structural: true, exterior: true },
    { id: 'hwl_wn3', start: [HX2, HY0], end: [HX3, HY0], thicknessM: 0.24, structural: true, exterior: true },
    { id: 'hwl_we1', start: [HX3, HY0], end: [HX3, HY1], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwl_we2', start: [HX3, HY1], end: [HX3, HY2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwl_ws1', start: [HX0, HY2], end: [HX1, HY2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwl_ws2', start: [HX1, HY2], end: [HX3, HY2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwl_ww1', start: [HX0, HY0], end: [HX0, HY1], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwl_ww2', start: [HX0, HY1], end: [HX0, HY2], thicknessM: 0.2, structural: true, exterior: true },
    // Interior partitions
    { id: 'hwl_iv1', start: [HX1, HY0], end: [HX1, HY1], thicknessM: 0.16, structural: true, exterior: false },
    { id: 'hwl_iv2', start: [HX1, HY1], end: [HX1, HY2], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'hwl_iv3', start: [HX2, HY0], end: [HX2, HY1], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'hwl_ih1', start: [HX0, HY1], end: [HX1, HY1], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'hwl_ih2', start: [HX1, HY1], end: [HX2, HY1], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'hwl_ih3', start: [HX2, HY1], end: [HX3, HY1], thicknessM: 0.12, structural: false, exterior: false },
  ],
  openings: [
    // Downhill walk-out lounge sliding doors
    { id: 'hwl_o_sl1', wallId: 'hwl_ws2', kind: 'sliding-door', offsetM: 2.2, widthM: 3.6, heightM: 2.25, sillHeightM: 0, swing: 'none', openRatio: 0.35 },
    // Guest suite walk-out window & west daylight window
    { id: 'hwl_o_gws', wallId: 'hwl_ws1', kind: 'window', offsetM: 1.2, widthM: 2.0, heightM: 1.45, sillHeightM: 0.75, swing: 'none', openRatio: 0 },
    { id: 'hwl_o_gww', wallId: 'hwl_ww2', kind: 'window', offsetM: 1.4, widthM: 1.4, heightM: 1.4, sillHeightM: 0.85, swing: 'none', openRatio: 0 },
    // Lounge east view window
    { id: 'hwl_o_lwe', wallId: 'hwl_we2', kind: 'window', offsetM: 1.1, widthM: 2.0, heightM: 1.5, sillHeightM: 0.7, swing: 'none', openRatio: 0 },
    // Interior circulation & room doors
    { id: 'hwl_o_arch', wallId: 'hwl_ih2', kind: 'archway', offsetM: 0.9, widthM: 2.8, heightM: 2.4, sillHeightM: 0, swing: 'none', openRatio: 1 },
    { id: 'hwl_o_d_res', wallId: 'hwl_iv1', kind: 'door', offsetM: 2.9, widthM: 0.9, heightM: 2.1, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'hwl_o_d_bath', wallId: 'hwl_ih3', kind: 'door', offsetM: 1.6, widthM: 0.85, heightM: 2.1, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'hwl_o_d_guest', wallId: 'hwl_iv2', kind: 'door', offsetM: 0.45, widthM: 0.9, heightM: 2.15, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
  ],
  rooms: [
    { id: 'hw_l_resil', name: 'Resilience Core', zone: 'service', polygon: [[HX0, HY0], [HX1, HY0], [HX1, HY1], [HX0, HY1]], floorMaterial: 'concrete', fflOffsetM: -0.05 },
    { id: 'hw_l_stair', name: 'Stair & Utility Hall', zone: 'circulation', polygon: [[HX1, HY0], [HX2, HY0], [HX2, HY1], [HX1, HY1]], floorMaterial: 'slate', fflOffsetM: 0 },
    { id: 'hw_l_bath', name: 'Lower Bath', zone: 'service', polygon: [[HX2, HY0], [HX3, HY0], [HX3, HY1], [HX2, HY1]], floorMaterial: 'limestone', fflOffsetM: 0 },
    { id: 'hw_l_guest', name: 'Guest Suite', zone: 'private', polygon: [[HX0, HY1], [HX1, HY1], [HX1, HY2], [HX0, HY2]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'hw_l_lounge', name: 'Lower Lounge', zone: 'public', polygon: [[HX1, HY1], [HX3, HY1], [HX3, HY2], [HX1, HY2]], floorMaterial: 'terrazzo', fflOffsetM: 0 },
    { id: 'hw_l_terrace', name: 'Walk-Out Terrace', zone: 'exterior', polygon: [[HX0, HY2], [HX3, HY2], [HX3, HYT], [HX0, HYT]], floorMaterial: 'decking', fflOffsetM: -0.05 },
  ],
  furniture: [
    // Resilience Core
    { id: 'hwl_f_batt', catalogId: 'battery-wall', x: 1.1, y: 0.35, rotationDeg: 0, widthM: 1.1, depthM: 0.24, heightM: 1.62, color: '#44505e' },
    { id: 'hwl_f_inv', catalogId: 'inverter-rack', x: 2.6, y: 0.45, rotationDeg: 0, widthM: 0.85, depthM: 0.45, heightM: 1.75, color: '#55606e' },
    { id: 'hwl_f_cis', catalogId: 'cistern-tank', x: 3.5, y: 3.3, rotationDeg: 0, widthM: 1.25, depthM: 0.85, heightM: 1.35, color: '#6f8794' },
    { id: 'hwl_f_wh', catalogId: 'water-heater', x: 0.65, y: 3.5, rotationDeg: 0, widthM: 0.62, depthM: 0.62, heightM: 1.68, color: '#c3c8cb' },
    { id: 'hwl_f_wd', catalogId: 'washer-dryer', x: 1.85, y: 3.5, rotationDeg: 180, widthM: 0.7, depthM: 0.72, heightM: 1.78, color: '#cfd2d4' },
    // Stair Hall
    { id: 'hwl_f_bench', catalogId: 'entry-bench', x: 6.7, y: 3.65, rotationDeg: 180, widthM: 1.1, depthM: 0.4, heightM: 0.46, color: '#8d7355' },
    // Lower Bath
    { id: 'hwl_f_bv', catalogId: 'bath-vanity', x: 10.2, y: 0.55, rotationDeg: 0, widthM: 0.95, depthM: 0.52, heightM: 0.86, color: '#848f96' },
    { id: 'hwl_f_wc', catalogId: 'toilet', x: 11.4, y: 0.62, rotationDeg: 0, widthM: 0.42, depthM: 0.68, heightM: 0.78, color: '#e6e4de' },
    { id: 'hwl_f_sh', catalogId: 'shower-stall', x: 12.45, y: 3.45, rotationDeg: 0, widthM: 0.95, depthM: 0.95, heightM: 2.05, color: '#b3c1c7' },
    // Guest Suite
    { id: 'hwl_f_bed', catalogId: 'bed-queen', x: 1.35, y: 6.2, rotationDeg: 90, widthM: 1.53, depthM: 2.03, heightM: 1.12, color: '#7e867c' },
    { id: 'hwl_f_ns1', catalogId: 'nightstand', x: 0.52, y: 4.95, rotationDeg: 90, widthM: 0.5, depthM: 0.42, heightM: 0.58, color: '#6b6054' },
    { id: 'hwl_f_ns2', catalogId: 'nightstand', x: 0.52, y: 7.45, rotationDeg: 90, widthM: 0.5, depthM: 0.42, heightM: 0.58, color: '#6b6054' },
    { id: 'hwl_f_ward', catalogId: 'wardrobe', x: 3.65, y: 5.4, rotationDeg: -90, widthM: 1.6, depthM: 0.62, heightM: 2.15, color: '#5c5952' },
    // Lower Lounge
    { id: 'hwl_f_rug', catalogId: 'rug-rect', x: 7.6, y: 6.2, rotationDeg: 0, widthM: 2.9, depthM: 2.1, heightM: 0.02, color: '#c9c1b0' },
    { id: 'hwl_f_sec', catalogId: 'sofa-sectional', x: 6.6, y: 6.1, rotationDeg: 90, widthM: 2.65, depthM: 1.65, heightM: 0.85, color: '#5f6f80' },
    { id: 'hwl_f_ct', catalogId: 'coffee-table', x: 8.25, y: 6.1, rotationDeg: 90, widthM: 1.2, depthM: 0.6, heightM: 0.42, color: '#6e5c4a' },
    { id: 'hwl_f_arm', catalogId: 'armchair', x: 9.8, y: 5.2, rotationDeg: 0, widthM: 0.82, depthM: 0.84, heightM: 0.86, color: '#9b7b56' },
    { id: 'hwl_f_mc', catalogId: 'media-console', x: 12.6, y: 6.1, rotationDeg: -90, widthM: 1.7, depthM: 0.44, heightM: 0.56, color: '#48505a' },
    // Walk-Out Terrace
    { id: 'hwl_f_dt', catalogId: 'dining-table-4', x: 6.8, y: 9.5, rotationDeg: 0, widthM: 1.3, depthM: 0.82, heightM: 0.75, color: '#9c7d56' },
    { id: 'hwl_f_pl1', catalogId: 'planter-large', x: 1.0, y: 9.6, rotationDeg: 0, widthM: 0.56, depthM: 0.56, heightM: 1.25, color: '#4c6d56' },
    { id: 'hwl_f_pl2', catalogId: 'planter-large', x: 12.2, y: 9.6, rotationDeg: 0, widthM: 0.56, depthM: 0.56, heightM: 1.25, color: '#4c6d56' },
  ],
  stairs: [
    {
      id: 'hw_stair_main',
      x: 4.85,
      y: 0.65,
      widthM: 1.0,
      runLengthM: 3.6,
      riseM: 2.95,
      rotationDeg: 0,
      shape: 'l-turn',
      riserCount: 16,
      connectsToLevelId: 'hw_lvl_main',
    },
  ],
  voids: [],
};

const hillsideMainLevel: FloorLevel = {
  id: 'hw_lvl_main',
  name: 'Main Level',
  index: 0,
  elevationM: 0,
  storyHeightM: 2.95,
  slabThicknessM: 0.24,
  walls: [
    // Exterior shell
    { id: 'hwm_wn1', start: [HX0, HY0], end: [HX1, HY0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_wn2', start: [HX1, HY0], end: [HX2, HY0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_wn3', start: [HX2, HY0], end: [HX3, HY0], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_we1', start: [HX3, HY0], end: [HX3, HY1], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_we2', start: [HX3, HY1], end: [HX3, HY2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_ws1', start: [HX0, HY2], end: [HX2, HY2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_ws2', start: [HX2, HY2], end: [HX3, HY2], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_ww1', start: [HX0, HY0], end: [HX0, HY1], thicknessM: 0.2, structural: true, exterior: true },
    { id: 'hwm_ww2', start: [HX0, HY1], end: [HX0, HY2], thicknessM: 0.2, structural: true, exterior: true },
    // Interior partitions
    { id: 'hwm_iv1', start: [HX1, HY0], end: [HX1, HY1], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'hwm_iv2', start: [HX2, HY0], end: [HX2, HY1], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'hwm_iv3', start: [HX2, HY1], end: [HX2, HY2], thicknessM: 0.14, structural: true, exterior: false },
    { id: 'hwm_ih1', start: [HX0, HY1], end: [HX1, HY1], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'hwm_ih2', start: [HX1, HY1], end: [HX2, HY1], thicknessM: 0.12, structural: false, exterior: false },
    { id: 'hwm_ih3', start: [HX2, HY1], end: [HX3, HY1], thicknessM: 0.12, structural: false, exterior: false },
  ],
  openings: [
    // Uphill north entry door & clerestory kitchen window
    { id: 'hwm_o_entry', wallId: 'hwm_wn2', kind: 'door', offsetM: 0.6, widthM: 1.0, heightM: 2.2, sillHeightM: 0, swing: 'left-in', openRatio: 0.15 },
    { id: 'hwm_o_kwin', wallId: 'hwm_wn1', kind: 'window', offsetM: 1.1, widthM: 2.2, heightM: 1.4, sillHeightM: 0.9, swing: 'none', openRatio: 0 },
    // Primary bath high privacy window
    { id: 'hwm_o_bwin', wallId: 'hwm_we1', kind: 'window', offsetM: 1.5, widthM: 1.0, heightM: 0.9, sillHeightM: 1.35, swing: 'none', openRatio: 0 },
    // Great room downhill deck sliders & west daylight window
    { id: 'hwm_o_sl1', wallId: 'hwm_ws1', kind: 'sliding-door', offsetM: 3.4, widthM: 3.8, heightM: 2.3, sillHeightM: 0, swing: 'none', openRatio: 0.3 },
    { id: 'hwm_o_gww', wallId: 'hwm_ww2', kind: 'window', offsetM: 1.2, widthM: 1.8, heightM: 1.5, sillHeightM: 0.75, swing: 'none', openRatio: 0 },
    // Primary suite south view slider & east window
    { id: 'hwm_o_sl2', wallId: 'hwm_ws2', kind: 'sliding-door', offsetM: 0.9, widthM: 2.4, heightM: 2.2, sillHeightM: 0, swing: 'none', openRatio: 0.2 },
    { id: 'hwm_o_pwe', wallId: 'hwm_we2', kind: 'window', offsetM: 1.35, widthM: 1.5, heightM: 1.45, sillHeightM: 0.85, swing: 'none', openRatio: 0 },
    // Interior arches & doors
    { id: 'hwm_o_arch_k', wallId: 'hwm_ih1', kind: 'archway', offsetM: 0.8, widthM: 2.8, heightM: 2.45, sillHeightM: 0, swing: 'none', openRatio: 1 },
    { id: 'hwm_o_arch_f', wallId: 'hwm_ih2', kind: 'archway', offsetM: 0.9, widthM: 2.8, heightM: 2.45, sillHeightM: 0, swing: 'none', openRatio: 1 },
    { id: 'hwm_o_d_mb', wallId: 'hwm_iv3', kind: 'door', offsetM: 0.45, widthM: 0.92, heightM: 2.15, sillHeightM: 0, swing: 'left-in', openRatio: 0 },
    { id: 'hwm_o_d_bath', wallId: 'hwm_ih3', kind: 'door', offsetM: 0.55, widthM: 0.85, heightM: 2.1, sillHeightM: 0, swing: 'right-in', openRatio: 0 },
  ],
  rooms: [
    { id: 'hw_m_kitchen', name: 'Kitchen & Pantry', zone: 'public', polygon: [[HX0, HY0], [HX1, HY0], [HX1, HY1], [HX0, HY1]], floorMaterial: 'terrazzo', fflOffsetM: 0 },
    { id: 'hw_m_foyer', name: 'Entry & Stair Gallery', zone: 'circulation', polygon: [[HX1, HY0], [HX2, HY0], [HX2, HY1], [HX1, HY1]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'hw_m_mbath', name: 'Primary Bath', zone: 'service', polygon: [[HX2, HY0], [HX3, HY0], [HX3, HY1], [HX2, HY1]], floorMaterial: 'limestone', fflOffsetM: 0 },
    { id: 'hw_m_great', name: 'Great Room & Dining', zone: 'public', polygon: [[HX0, HY1], [HX2, HY1], [HX2, HY2], [HX0, HY2]], floorMaterial: 'oak', fflOffsetM: 0 },
    { id: 'hw_m_master', name: 'Primary Suite', zone: 'private', polygon: [[HX2, HY1], [HX3, HY1], [HX3, HY2], [HX2, HY2]], floorMaterial: 'parquet', fflOffsetM: 0 },
    { id: 'hw_m_deck', name: 'Cantilevered View Deck', zone: 'exterior', polygon: [[HX0, HY2], [HX3, HY2], [HX3, HYT], [HX0, HYT]], floorMaterial: 'decking', fflOffsetM: -0.05 },
  ],
  furniture: [
    // Kitchen & Pantry
    { id: 'hwm_f_fr', catalogId: 'fridge', x: 0.62, y: 0.72, rotationDeg: 90, widthM: 0.82, depthM: 0.74, heightM: 1.8, color: '#b5bbc0' },
    { id: 'hwm_f_sk', catalogId: 'sink-unit', x: 0.58, y: 1.85, rotationDeg: 90, widthM: 0.82, depthM: 0.62, heightM: 0.91, color: '#9ea5a6' },
    { id: 'hwm_f_st', catalogId: 'range-stove', x: 0.6, y: 2.95, rotationDeg: 90, widthM: 0.76, depthM: 0.66, heightM: 0.92, color: '#3f454c' },
    { id: 'hwm_f_isl', catalogId: 'kitchen-island', x: 2.65, y: 2.15, rotationDeg: 0, widthM: 1.9, depthM: 0.92, heightM: 0.91, color: '#5f6f68' },
    // Entry & Stair Gallery
    { id: 'hwm_f_bench', catalogId: 'entry-bench', x: 6.7, y: 3.6, rotationDeg: 180, widthM: 1.1, depthM: 0.4, heightM: 0.46, color: '#8d7355' },
    // Primary Bath
    { id: 'hwm_f_bv', catalogId: 'bath-vanity', x: 10.2, y: 0.55, rotationDeg: 0, widthM: 0.95, depthM: 0.52, heightM: 0.86, color: '#848f96' },
    { id: 'hwm_f_wc', catalogId: 'toilet', x: 11.4, y: 0.62, rotationDeg: 0, widthM: 0.42, depthM: 0.68, heightM: 0.78, color: '#e6e4de' },
    { id: 'hwm_f_tub', catalogId: 'bathtub', x: 10.2, y: 3.55, rotationDeg: 0, widthM: 1.68, depthM: 0.76, heightM: 0.58, color: '#eae8e2' },
    { id: 'hwm_f_sh', catalogId: 'shower-stall', x: 12.45, y: 3.45, rotationDeg: 0, widthM: 0.95, depthM: 0.95, heightM: 2.05, color: '#b3c1c7' },
    // Great Room & Dining
    { id: 'hwm_f_dt', catalogId: 'dining-table-6', x: 2.0, y: 6.2, rotationDeg: 0, widthM: 1.85, depthM: 0.92, heightM: 0.75, color: '#9c7d56' },
    { id: 'hwm_f_rug', catalogId: 'rug-rect', x: 6.1, y: 6.2, rotationDeg: 0, widthM: 2.8, depthM: 2.0, heightM: 0.02, color: '#c9c1b0' },
    { id: 'hwm_f_sofa', catalogId: 'sofa-3seat', x: 6.1, y: 5.15, rotationDeg: 0, widthM: 2.1, depthM: 0.9, heightM: 0.85, color: '#7b8288' },
    { id: 'hwm_f_ct', catalogId: 'coffee-table', x: 6.1, y: 6.35, rotationDeg: 0, widthM: 1.2, depthM: 0.6, heightM: 0.42, color: '#6e5c4a' },
    { id: 'hwm_f_arm', catalogId: 'armchair', x: 7.9, y: 6.25, rotationDeg: -90, widthM: 0.82, depthM: 0.84, heightM: 0.86, color: '#9b7b56' },
    { id: 'hwm_f_lamp', catalogId: 'floor-lamp', x: 4.65, y: 5.05, rotationDeg: 0, widthM: 0.42, depthM: 0.42, heightM: 1.68, color: '#3b3f45' },
    // Primary Suite
    { id: 'hwm_f_king', catalogId: 'bed-king', x: 11.8, y: 6.2, rotationDeg: -90, widthM: 1.93, depthM: 2.03, heightM: 1.15, color: '#8d877b' },
    { id: 'hwm_f_ns1', catalogId: 'nightstand', x: 12.6, y: 4.9, rotationDeg: -90, widthM: 0.5, depthM: 0.42, heightM: 0.58, color: '#6b6054' },
    { id: 'hwm_f_ns2', catalogId: 'nightstand', x: 12.6, y: 7.5, rotationDeg: -90, widthM: 0.5, depthM: 0.42, heightM: 0.58, color: '#6b6054' },
    { id: 'hwm_f_ward', catalogId: 'wardrobe', x: 9.55, y: 6.2, rotationDeg: 90, widthM: 1.6, depthM: 0.62, heightM: 2.15, color: '#5c5952' },
    // Cantilevered View Deck
    { id: 'hwm_f_ddt', catalogId: 'dining-table-4', x: 6.2, y: 9.5, rotationDeg: 0, widthM: 1.3, depthM: 0.82, heightM: 0.75, color: '#9c7d56' },
    { id: 'hwm_f_pl1', catalogId: 'planter-large', x: 1.0, y: 9.6, rotationDeg: 0, widthM: 0.56, depthM: 0.56, heightM: 1.25, color: '#4c6d56' },
    { id: 'hwm_f_pl2', catalogId: 'planter-large', x: 12.2, y: 9.6, rotationDeg: 0, widthM: 0.56, depthM: 0.56, heightM: 1.25, color: '#4c6d56' },
  ],
  stairs: [],
  voids: [
    {
      id: 'hw_void_stair',
      name: 'Stairwell Cutout',
      polygon: [
        [4.85, 0.65],
        [8.45, 0.65],
        [8.45, 2.65],
        [4.85, 2.65],
      ],
    },
  ],
};

const hillsideWalkoutVillaRaw: PlinthPlan = syncActiveLevelFields(
  {
    schemaVersion: 2,
    meta: {
      id: 'tpl-hillside-walkout',
      name: 'Hillside Walk-Out Villa',
      description: 'Two-level coastal bluff villa with uphill street entry, cantilevered view deck, L-turn stair, and walk-out lower guest suite.',
      units: 'imperial',
      ceilingHeightM: 2.71,
      gridModuleM: 0.4064,
      source: {
        kind: 'template',
        notes: ['Two-level hillside walk-out on synthetic coastal bluff topography.'],
      },
      updatedAt: NOW,
    },
    walls: [],
    openings: [],
    rooms: [],
    furniture: [],
    stairs: [],
    voids: [],
    measurements: [],
    levels: [hillsideLowerLevel, hillsideMainLevel],
    activeLevelId: 'hw_lvl_main',
    site: hillsideSite,
  },
  'hw_lvl_main',
);

const hillsideWalkoutVilla: PlinthPlan = {
  ...hillsideWalkoutVillaRaw,
  site: {
    ...hillsideSite,
    placement: suggestOptimalPlacement(hillsideWalkoutVillaRaw, hillsideSite),
  },
};

export const STARTER_PLANS: readonly PlinthPlan[] = [
  courtyardStudioLoft,
  twoBedModernApartment,
  resilientCoastalVilla,
  hillsideWalkoutVilla,
] as const;

export function createBlankPlan(
  name = 'Untitled Plan',
  units: UnitSystem = 'imperial',
): PlinthPlan {
  return {
    schemaVersion: 1,
    meta: {
      id: createEntityId('plan'),
      name,
      description: 'Blank drafting sheet — draw rooms, walls, or import an agent-generated layout.',
      units,
      ceilingHeightM: units === 'imperial' ? 2.7432 : 2.8,
      gridModuleM: units === 'imperial' ? 0.4064 : 0.3,
      source: { kind: 'user' },
      updatedAt: new Date().toISOString(),
    },
    walls: [],
    openings: [],
    rooms: [],
    furniture: [],
    stairs: [],
    voids: [],
    measurements: [],
  };
}
