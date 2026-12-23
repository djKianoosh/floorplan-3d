import type { UnitSystem } from '../schema/plan';

export const M_TO_FT = 3.280839895;
export const FT_TO_M = 0.3048;
export const IN_TO_M = 0.0254;
export const SQM_TO_SQFT = 10.7639104167;

/**
 * Format a distance in meters into Imperial (ft/in) or Metric (m/mm) architectural notation.
 */
export function formatLength(
  meters: number,
  units: UnitSystem,
  opts?: { compact?: boolean },
): string {
  if (!Number.isFinite(meters)) return units === 'imperial' ? '0"' : '0.00 m';

  const sign = meters < -1e-6 ? '-' : '';
  const absM = Math.abs(meters);

  if (units === 'imperial') {
    const totalInches = Math.round(absM / IN_TO_M);
    if (totalInches === 0) return '0"';
    const feet = Math.floor(totalInches / 12);
    const inches = totalInches % 12;
    if (feet === 0) return `${sign}${inches}"`;
    if (opts?.compact && inches === 0) return `${sign}${feet}'`;
    return `${sign}${feet}' ${inches}"`;
  }

  if (opts?.compact && absM < 1.0) {
    const mm = Math.round(absM * 1000);
    if (mm === 0) return '0 mm';
    return `${sign}${mm} mm`;
  }

  if (absM < 1e-4) return '0.00 m';
  return `${sign}${absM.toFixed(2)} m`;
}

/**
 * Format a short architectural label suitable for ruler ticks and compact callouts.
 */
export function formatShortLength(meters: number, units: UnitSystem): string {
  if (!Number.isFinite(meters)) return units === 'imperial' ? '0"' : '0 m';
  const sign = meters < -1e-6 ? '-' : '';
  const absM = Math.abs(meters);

  if (units === 'imperial') {
    return formatLength(meters, 'imperial', { compact: true });
  }

  if (absM < 1e-4) return '0 m';
  if (absM < 1.0) {
    return `${sign}${Math.round(absM * 1000)} mm`;
  }
  const rounded = Number(absM.toFixed(2));
  return `${sign}${rounded} m`;
}

/**
 * Format an area in square meters as sq ft (Imperial) or m² (Metric).
 */
export function formatArea(sqm: number, units: UnitSystem): string {
  if (!Number.isFinite(sqm) || sqm <= 0) {
    return units === 'imperial' ? '0 sq ft' : '0.0 m²';
  }
  if (units === 'imperial') {
    const sqft = Math.round(sqm * SQM_TO_SQFT);
    return `${sqft.toLocaleString('en-US')} sq ft`;
  }
  return `${sqm.toFixed(1)} m²`;
}

/**
 * Parse a user-entered length string into meters.
 * Supports: 14' 6", 14'6, 14.5ft, 36", 4.4m, 440cm, 4400mm, or plain numbers in active units.
 */
export function parseLengthInput(raw: string, units: UnitSystem): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const sign = trimmed.startsWith('-') ? -1 : 1;
  const body = trimmed.replace(/^[+-]\s*/, '');
  if (!body) return null;

  // Feet & inches: e.g. 14' 6", 14'6", 14'6, 14'-6", 14'
  const ftInMatch = body.match(
    /^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:-\s*)?(?:(\d+(?:\.\d+)?)\s*(?:"|in)?)?$/,
  );
  if (ftInMatch) {
    const feet = Number(ftInMatch[1]);
    const inches = ftInMatch[2] !== undefined ? Number(ftInMatch[2]) : 0;
    if (!Number.isFinite(feet) || !Number.isFinite(inches)) return null;
    return sign * (feet * FT_TO_M + inches * IN_TO_M);
  }

  // Inches only: e.g. 36", 36 in, 36in
  const inMatch = body.match(/^(\d+(?:\.\d+)?)\s*(?:"|in|inches)$/);
  if (inMatch) {
    const inches = Number(inMatch[1]);
    if (!Number.isFinite(inches)) return null;
    return sign * inches * IN_TO_M;
  }

  // Millimeters: e.g. 4400mm, 4400 mm
  const mmMatch = body.match(/^(\d+(?:\.\d+)?)\s*mm$/);
  if (mmMatch) {
    const mm = Number(mmMatch[1]);
    if (!Number.isFinite(mm)) return null;
    return sign * (mm / 1000);
  }

  // Centimeters: e.g. 440cm, 440 cm
  const cmMatch = body.match(/^(\d+(?:\.\d+)?)\s*cm$/);
  if (cmMatch) {
    const cm = Number(cmMatch[1]);
    if (!Number.isFinite(cm)) return null;
    return sign * (cm / 100);
  }

  // Meters: e.g. 4.4m, 4.4 m
  const mMatch = body.match(/^(\d+(?:\.\d+)?)\s*m$/);
  if (mMatch) {
    const m = Number(mMatch[1]);
    if (!Number.isFinite(m)) return null;
    return sign * m;
  }

  // Feet suffix: e.g. 14.5ft, 14.5 feet
  const ftMatch = body.match(/^(\d+(?:\.\d+)?)\s*(?:ft|feet)$/);
  if (ftMatch) {
    const ft = Number(ftMatch[1]);
    if (!Number.isFinite(ft)) return null;
    return sign * ft * FT_TO_M;
  }

  // Plain numeric value interpreted in active unit system (ft or m)
  if (/^\d+(?:\.\d+)?$/.test(body)) {
    const val = Number(body);
    if (!Number.isFinite(val)) return null;
    return sign * (units === 'imperial' ? val * FT_TO_M : val);
  }

  return null;
}

/**
 * Format USD currency rounded to whole dollars (e.g. $12,400).
 */
export function formatCurrency(usd: number): string {
  if (!Number.isFinite(usd)) return '$0';
  const rounded = Math.round(usd);
  if (rounded < 0) {
    return `-$${Math.abs(rounded).toLocaleString('en-US')}`;
  }
  return `$${rounded.toLocaleString('en-US')}`;
}
