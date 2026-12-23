import React from 'react';
import type { FurnitureCatalogId, FurnitureItem } from '../schema/plan';
import { getFurnitureSpec } from '../catalog/furniture';

export interface FurnitureGlyph2DProps {
  item: FurnitureItem;
  selected?: boolean;
  strokeColor?: string;
}

function renderGlyphBody(
  catalogId: FurnitureCatalogId,
  w: number,
  d: number,
  fill: string,
  stroke: string,
  sw: number,
): React.ReactNode {
  const hw = w / 2;
  const hd = d / 2;
  const thin = sw * 0.72;
  const detailStroke = '#2b3544';

  switch (catalogId) {
    case 'sofa-3seat': {
      const armW = Math.min(0.14, w * 0.1);
      const backD = Math.min(0.18, d * 0.24);
      const innerW = w - armW * 2;
      const cw = innerW / 3;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.04} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw} y={-hd} width={w} height={backD} rx={0.03} fill={fill} fillOpacity={0.48} stroke={stroke} strokeWidth={thin} />
          <rect x={-hw} y={-hd} width={armW} height={d} rx={0.03} fill={fill} fillOpacity={0.45} stroke={stroke} strokeWidth={thin} />
          <rect x={hw - armW} y={-hd} width={armW} height={d} rx={0.03} fill={fill} fillOpacity={0.45} stroke={stroke} strokeWidth={thin} />
          <line x1={-hw + armW + cw} y1={-hd + backD} x2={-hw + armW + cw} y2={hd} stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + armW + cw * 2} y1={-hd + backD} x2={-hw + armW + cw * 2} y2={hd} stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'sofa-sectional': {
      const armW = Math.min(0.14, w * 0.08);
      const backD = Math.min(0.18, d * 0.14);
      const seatD = Math.min(0.92, d * 0.56);
      const chaiseW = Math.min(0.95, w * 0.36);
      const mainX = -hw;
      const chaiseX = hw - chaiseW;
      const pathD = [
        `M ${mainX} ${-hd}`,
        `L ${hw} ${-hd}`,
        `L ${hw} ${hd}`,
        `L ${chaiseX} ${hd}`,
        `L ${chaiseX} ${-hd + seatD}`,
        `L ${mainX} ${-hd + seatD}`,
        'Z',
      ].join(' ');
      return (
        <g>
          <path d={pathD} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
          <rect x={-hw} y={-hd} width={w} height={backD} fill={fill} fillOpacity={0.46} stroke={stroke} strokeWidth={thin} />
          <rect x={-hw} y={-hd} width={armW} height={seatD} fill={fill} fillOpacity={0.45} stroke={stroke} strokeWidth={thin} />
          <rect x={hw - armW} y={-hd} width={armW} height={d} fill={fill} fillOpacity={0.45} stroke={stroke} strokeWidth={thin} />
          <line x1={chaiseX} y1={-hd + backD} x2={chaiseX} y2={-hd + seatD} stroke={detailStroke} strokeWidth={thin} />
          <line x1={(-hw + armW + chaiseX) / 2} y1={-hd + backD} x2={(-hw + armW + chaiseX) / 2} y2={-hd + seatD} stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'armchair': {
      const armW = Math.min(0.13, w * 0.16);
      const backD = Math.min(0.16, d * 0.2);
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.05} fill={fill} fillOpacity={0.3} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw} y={-hd} width={w} height={backD} rx={0.03} fill={fill} fillOpacity={0.48} stroke={stroke} strokeWidth={thin} />
          <rect x={-hw} y={-hd} width={armW} height={d * 0.92} rx={0.03} fill={fill} fillOpacity={0.44} stroke={stroke} strokeWidth={thin} />
          <rect x={hw - armW} y={-hd} width={armW} height={d * 0.92} rx={0.03} fill={fill} fillOpacity={0.44} stroke={stroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'coffee-table': {
      const inset = Math.min(w, d) * 0.1;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.04} fill={fill} fillOpacity={0.22} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw + inset} y={-hd + inset} width={w - inset * 2} height={d - inset * 2} rx={0.02} fill="none" stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.55} />
        </g>
      );
    }

    case 'side-table': {
      const r = Math.min(hw, hd);
      return (
        <g>
          <circle cx={0} cy={0} r={r} fill={fill} fillOpacity={0.25} stroke={stroke} strokeWidth={sw} />
          <circle cx={0} cy={0} r={r * 0.72} fill="none" stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.5} />
        </g>
      );
    }

    case 'media-console': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.26} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw + w * 0.33} y1={-hd} x2={-hw + w * 0.33} y2={hd} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.55} />
          <line x1={-hw + w * 0.67} y1={-hd} x2={-hw + w * 0.67} y2={hd} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.55} />
          <rect x={-w * 0.36} y={-hd * 0.3} width={w * 0.72} height={0.04} fill={stroke} fillOpacity={0.8} />
        </g>
      );
    }

    case 'bookshelf': {
      const bays = 3;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.26} stroke={stroke} strokeWidth={sw} />
          {Array.from({ length: bays - 1 }, (_, i) => {
            const x = -hw + ((i + 1) * w) / bays;
            return <line key={i} x1={x} y1={-hd} x2={x} y2={hd} stroke={detailStroke} strokeWidth={thin} />;
          })}
          <line x1={-hw} y1={0} x2={hw} y2={0} stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.06 0.04" strokeOpacity={0.6} />
        </g>
      );
    }

    case 'rug-rect': {
      const inset = Math.min(0.08, Math.min(w, d) * 0.06);
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.18} stroke={stroke} strokeWidth={thin} strokeDasharray="0.1 0.06" />
          <rect x={-hw + inset} y={-hd + inset} width={w - inset * 2} height={d - inset * 2} fill="none" stroke={stroke} strokeWidth={thin} strokeOpacity={0.45} />
        </g>
      );
    }

    case 'bed-king':
    case 'bed-queen': {
      const headD = 0.09;
      const pillowW = w * 0.38;
      const pillowD = Math.min(0.42, d * 0.21);
      const foldY = -hd + headD + pillowD + 0.16;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.03} fill={fill} fillOpacity={0.22} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw} y={-hd} width={w} height={headD} fill={fill} fillOpacity={0.55} stroke={stroke} strokeWidth={thin} />
          <rect x={-hw + w * 0.07} y={-hd + headD + 0.06} width={pillowW} height={pillowD} rx={0.04} fill="#ffffff" fillOpacity={0.8} stroke={detailStroke} strokeWidth={thin} />
          <rect x={hw - w * 0.07 - pillowW} y={-hd + headD + 0.06} width={pillowW} height={pillowD} rx={0.04} fill="#ffffff" fillOpacity={0.8} stroke={detailStroke} strokeWidth={thin} />
          <path d={`M ${-hw} ${foldY} L ${hw} ${foldY} M ${-hw} ${foldY + 0.08} L ${hw} ${foldY + 0.08}`} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.75} />
        </g>
      );
    }

    case 'bed-twin': {
      const headD = 0.08;
      const pillowW = w * 0.68;
      const pillowD = Math.min(0.38, d * 0.2);
      const foldY = -hd + headD + pillowD + 0.14;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.03} fill={fill} fillOpacity={0.22} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw} y={-hd} width={w} height={headD} fill={fill} fillOpacity={0.55} stroke={stroke} strokeWidth={thin} />
          <rect x={-pillowW / 2} y={-hd + headD + 0.06} width={pillowW} height={pillowD} rx={0.04} fill="#ffffff" fillOpacity={0.8} stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw} y1={foldY} x2={hw} y2={foldY} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.75} />
        </g>
      );
    }

    case 'nightstand':
    case 'linen-cabinet':
    case 'filing-cabinet': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw * 0.55} y1={hd - 0.04} x2={hw * 0.55} y2={hd - 0.04} stroke={detailStroke} strokeWidth={thin} />
          {catalogId === 'nightstand' ? (
            <circle cx={0} cy={0} r={Math.min(w, d) * 0.18} fill="none" stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.65} />
          ) : (
            <line x1={-hw} y1={-hd} x2={hw} y2={hd} stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.06 0.04" strokeOpacity={0.5} />
          )}
        </g>
      );
    }

    case 'dresser': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw + w / 3} y1={-hd} x2={-hw + w / 3} y2={hd} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.5} />
          <line x1={-hw + (2 * w) / 3} y1={-hd} x2={-hw + (2 * w) / 3} y2={hd} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.5} />
          <line x1={-hw * 0.8} y1={hd - 0.04} x2={hw * 0.8} y2={hd - 0.04} stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'wardrobe': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <line x1={0} y1={-hd} x2={0} y2={hd} stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + 0.06} y1={0} x2={hw - 0.06} y2={0} stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.08 0.05" strokeOpacity={0.65} />
          <line x1={-0.14} y1={hd - 0.04} x2={-0.04} y2={hd - 0.04} stroke={detailStroke} strokeWidth={sw} />
          <line x1={0.04} y1={hd - 0.04} x2={0.14} y2={hd - 0.04} stroke={detailStroke} strokeWidth={sw} />
        </g>
      );
    }

    case 'vanity-table':
    case 'desk-rect': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.25} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw} y1={-hd + 0.06} x2={hw} y2={-hd + 0.06} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.65} />
          {catalogId === 'desk-rect' ? (
            <>
              <circle cx={-hw + 0.14} cy={-hd + 0.14} r={0.03} fill="none" stroke={detailStroke} strokeWidth={thin} />
              <circle cx={hw - 0.14} cy={-hd + 0.14} r={0.03} fill="none" stroke={detailStroke} strokeWidth={thin} />
            </>
          ) : (
            <rect x={-w * 0.28} y={-hd + 0.02} width={w * 0.56} height={0.04} fill={stroke} fillOpacity={0.7} />
          )}
        </g>
      );
    }

    case 'desk-l': {
      const armD = Math.min(0.68, d * 0.48);
      const returnW = Math.min(0.68, w * 0.45);
      const pathD = [
        `M ${-hw} ${-hd}`,
        `L ${hw} ${-hd}`,
        `L ${hw} ${hd}`,
        `L ${hw - returnW} ${hd}`,
        `L ${hw - returnW} ${-hd + armD}`,
        `L ${-hw} ${-hd + armD}`,
        'Z',
      ].join(' ');
      return (
        <g>
          <path d={pathD} fill={fill} fillOpacity={0.25} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
          <circle cx={hw - returnW / 2} cy={-hd + armD / 2} r={0.03} fill="none" stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'counter-base': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.24} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw} y1={-hd + 0.04} x2={hw} y2={-hd + 0.04} stroke={detailStroke} strokeWidth={thin} />
          <line x1={0} y1={-hd + 0.04} x2={0} y2={hd} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.45} />
        </g>
      );
    }

    case 'counter-corner': {
      const arm = Math.min(0.62, Math.min(w, d) * 0.68);
      const pathD = [
        `M ${-hw} ${-hd}`,
        `L ${hw} ${-hd}`,
        `L ${hw} ${hd}`,
        `L ${hw - arm} ${hd}`,
        `L ${hw - arm} ${-hd + arm}`,
        `L ${-hw} ${-hd + arm}`,
        'Z',
      ].join(' ');
      return (
        <g>
          <path d={pathD} fill={fill} fillOpacity={0.24} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
          <line x1={hw - arm} y1={-hd + arm} x2={hw} y2={-hd} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.5} />
        </g>
      );
    }

    case 'kitchen-island': {
      const stoolR = 0.14;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.26} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw} y1={hd - 0.16} x2={hw} y2={hd - 0.16} stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.07 0.04" strokeOpacity={0.65} />
          {[-0.28, 0, 0.28].map((frac, idx) => (
            <circle key={idx} cx={frac * w} cy={hd + 0.08} r={stoolR} fill="#ffffff" fillOpacity={0.65} stroke={detailStroke} strokeWidth={thin} />
          ))}
        </g>
      );
    }

    case 'sink-unit':
    case 'bath-vanity': {
      const bw = w * 0.68;
      const bd = d * 0.64;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.22} stroke={stroke} strokeWidth={sw} />
          <rect x={-bw / 2} y={-bd / 2 + 0.03} width={bw} height={bd} rx={0.06} fill="#ffffff" fillOpacity={0.75} stroke={detailStroke} strokeWidth={thin} />
          <circle cx={0} cy={0.02} r={0.03} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <line x1={0} y1={-hd + 0.04} x2={0} y2={-bd / 2 + 0.08} stroke={detailStroke} strokeWidth={sw * 1.1} />
        </g>
      );
    }

    case 'range-stove': {
      const bx = w * 0.23;
      const by = d * 0.22;
      const r1 = Math.min(w, d) * 0.14;
      const r2 = Math.min(w, d) * 0.11;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw} y1={-hd + 0.07} x2={hw} y2={-hd + 0.07} stroke={detailStroke} strokeWidth={thin} />
          <circle cx={-bx} cy={-by + 0.04} r={r1} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={-bx} cy={-by + 0.04} r={r1 * 0.45} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={bx} cy={-by + 0.04} r={r2} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={-bx} cy={by + 0.02} r={r2} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={bx} cy={by + 0.02} r={r1} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={bx} cy={by + 0.02} r={r1 * 0.45} fill="none" stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'fridge': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.32} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw} y1={hd - 0.07} x2={hw} y2={hd - 0.07} stroke={detailStroke} strokeWidth={thin} />
          <line x1={0} y1={hd - 0.07} x2={0} y2={hd} stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + 0.08} y1={-hd + 0.08} x2={hw - 0.08} y2={-hd + 0.08} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.5} />
        </g>
      );
    }

    case 'dining-table-6':
    case 'dining-table-4': {
      const countPerSide = catalogId === 'dining-table-6' ? 3 : 2;
      const chairW = Math.min(0.4, (w * 0.72) / countPerSide);
      const chairD = 0.24;
      const chairs: React.ReactNode[] = [];
      for (let i = 0; i < countPerSide; i++) {
        const cx = -hw + ((i + 0.5) * w) / countPerSide;
        chairs.push(
          <rect key={`t${i}`} x={cx - chairW / 2} y={-hd - chairD * 0.55} width={chairW} height={chairD} rx={0.03} fill="#ffffff" fillOpacity={0.65} stroke={detailStroke} strokeWidth={thin} />,
          <rect key={`b${i}`} x={cx - chairW / 2} y={hd - chairD * 0.45} width={chairW} height={chairD} rx={0.03} fill="#ffffff" fillOpacity={0.65} stroke={detailStroke} strokeWidth={thin} />,
        );
      }
      return (
        <g>
          {chairs}
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.03} fill={fill} fillOpacity={0.32} stroke={stroke} strokeWidth={sw} />
        </g>
      );
    }

    case 'toilet': {
      const tankD = d * 0.3;
      const bowlRx = w * 0.42;
      const bowlRy = (d - tankD) * 0.48;
      const bowlCy = -hd + tankD + bowlRy;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={tankD} rx={0.03} fill="#ffffff" fillOpacity={0.9} stroke={stroke} strokeWidth={sw} />
          <ellipse cx={0} cy={bowlCy} rx={bowlRx} ry={bowlRy} fill="#ffffff" fillOpacity={0.9} stroke={stroke} strokeWidth={sw} />
          <ellipse cx={0} cy={bowlCy + 0.02} rx={bowlRx * 0.68} ry={bowlRy * 0.68} fill="none" stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'shower-stall': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.22} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw + 0.04} y={-hd + 0.04} width={w - 0.08} height={d - 0.08} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + 0.04} y1={-hd + 0.04} x2={hw - 0.04} y2={hd - 0.04} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.65} />
          <line x1={hw - 0.04} y1={-hd + 0.04} x2={-hw + 0.04} y2={hd - 0.04} stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.65} />
          <circle cx={0} cy={0} r={0.045} fill="#ffffff" stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'bathtub': {
      const pad = 0.07;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.06} fill="#ffffff" fillOpacity={0.85} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw + pad} y={-hd + pad} width={w - pad * 2} height={d - pad * 2} rx={Math.min(w, d) * 0.28} fill={fill} fillOpacity={0.24} stroke={detailStroke} strokeWidth={thin} />
          <circle cx={-hw + pad + 0.12} cy={0} r={0.035} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + 0.02} y1={0} x2={-hw + pad + 0.05} y2={0} stroke={detailStroke} strokeWidth={sw} />
        </g>
      );
    }

    case 'washer-dryer': {
      const r = Math.min(w, d) * 0.28;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.3} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw} y1={-hd + 0.08} x2={hw} y2={-hd + 0.08} stroke={detailStroke} strokeWidth={thin} />
          <circle cx={0} cy={0.04} r={r} fill="none" stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.06 0.04" />
          <circle cx={0} cy={0.04} r={r * 0.45} fill="none" stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.6} />
        </g>
      );
    }

    case 'office-chair': {
      const r = Math.min(hw, hd) * 0.72;
      const spokes = 5;
      return (
        <g>
          {Array.from({ length: spokes }, (_, i) => {
            const ang = (i * 2 * Math.PI) / spokes - Math.PI / 2;
            return (
              <line
                key={i}
                x1={0}
                y1={0}
                x2={Math.cos(ang) * r * 1.15}
                y2={Math.sin(ang) * r * 1.15}
                stroke={detailStroke}
                strokeWidth={thin}
                strokeOpacity={0.55}
              />
            );
          })}
          <circle cx={0} cy={0.02} r={r} fill={fill} fillOpacity={0.35} stroke={stroke} strokeWidth={sw} />
          <path d={`M ${-r * 0.9} ${-r * 0.55} Q 0 ${-r * 1.15} ${r * 0.9} ${-r * 0.55}`} fill="none" stroke={stroke} strokeWidth={sw * 1.35} strokeLinecap="round" />
        </g>
      );
    }

    case 'floor-lamp': {
      const r = Math.min(hw, hd);
      return (
        <g>
          <circle cx={0} cy={0} r={r} fill={fill} fillOpacity={0.2} stroke={stroke} strokeWidth={sw} />
          <circle cx={0} cy={0} r={r * 0.45} fill="none" stroke={detailStroke} strokeWidth={thin} />
          {Array.from({ length: 8 }, (_, i) => {
            const a = (i * Math.PI) / 4;
            return (
              <line
                key={i}
                x1={Math.cos(a) * r * 0.52}
                y1={Math.sin(a) * r * 0.52}
                x2={Math.cos(a) * r * 0.92}
                y2={Math.sin(a) * r * 0.92}
                stroke={detailStroke}
                strokeWidth={thin}
              />
            );
          })}
        </g>
      );
    }

    case 'planter-large':
    case 'planter-small': {
      const r = Math.min(hw, hd);
      const leafCount = catalogId === 'planter-large' ? 7 : 5;
      return (
        <g>
          <circle cx={0} cy={0} r={r} fill={fill} fillOpacity={0.24} stroke={stroke} strokeWidth={sw} />
          <circle cx={0} cy={0} r={r * 0.78} fill="none" stroke={detailStroke} strokeWidth={thin} strokeOpacity={0.5} />
          {Array.from({ length: leafCount }, (_, i) => {
            const deg = (i * 360) / leafCount;
            return (
              <ellipse
                key={i}
                cx={0}
                cy={-r * 0.46}
                rx={r * 0.14}
                ry={r * 0.36}
                transform={`rotate(${deg})`}
                fill={fill}
                fillOpacity={0.45}
                stroke={detailStroke}
                strokeWidth={thin}
              />
            );
          })}
          <circle cx={0} cy={0} r={r * 0.12} fill={detailStroke} />
        </g>
      );
    }

    case 'water-heater': {
      const r = Math.min(hw, hd);
      return (
        <g>
          <circle cx={0} cy={0} r={r} fill={fill} fillOpacity={0.3} stroke={stroke} strokeWidth={sw} />
          <circle cx={0} cy={0} r={r * 0.72} fill="none" stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.06 0.04" />
          <circle cx={-r * 0.25} cy={0} r={r * 0.12} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={r * 0.25} cy={0} r={r * 0.12} fill="none" stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'battery-wall':
    case 'inverter-rack': {
      const louvers = 5;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.36} stroke={stroke} strokeWidth={sw} />
          {Array.from({ length: louvers }, (_, i) => {
            const x = -hw + ((i + 1) * w) / (louvers + 1);
            return <line key={i} x1={x} y1={-hd * 0.6} x2={x} y2={hd * 0.6} stroke={detailStroke} strokeWidth={thin} />;
          })}
          <line x1={-hw + 0.06} y1={hd - 0.04} x2={hw - 0.06} y2={hd - 0.04} stroke="#1e4fa3" strokeWidth={sw} />
        </g>
      );
    }

    case 'cistern-tank': {
      const r = Math.min(hw, hd) * 0.45;
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={r} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw + 0.08} y={-hd + 0.08} width={w - 0.16} height={d - 0.16} rx={r * 0.8} fill="none" stroke={detailStroke} strokeWidth={thin} strokeDasharray="0.08 0.05" />
          <circle cx={0} cy={0} r={Math.min(w, d) * 0.2} fill="none" stroke={detailStroke} strokeWidth={thin} />
          <circle cx={0} cy={0} r={Math.min(w, d) * 0.1} fill="none" stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'entry-bench': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.02} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <line x1={-hw + 0.04} y1={-hd * 0.35} x2={hw - 0.04} y2={-hd * 0.35} stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + 0.04} y1={0} x2={hw - 0.04} y2={0} stroke={detailStroke} strokeWidth={thin} />
          <line x1={-hw + 0.04} y1={hd * 0.35} x2={hw - 0.04} y2={hd * 0.35} stroke={detailStroke} strokeWidth={thin} />
        </g>
      );
    }

    case 'dining-chair': {
      return (
        <g>
          <rect x={-hw} y={-hd} width={w} height={d} rx={0.04} fill={fill} fillOpacity={0.28} stroke={stroke} strokeWidth={sw} />
          <rect x={-hw} y={-hd} width={w} height={Math.min(0.08, d * 0.2)} rx={0.02} fill={fill} fillOpacity={0.55} stroke={stroke} strokeWidth={thin} />
        </g>
      );
    }

    default: {
      const _exhaustive: never = catalogId;
      void _exhaustive;
      return (
        <rect x={-hw} y={-hd} width={w} height={d} fill={fill} fillOpacity={0.25} stroke={stroke} strokeWidth={sw} />
      );
    }
  }
}

export const FurnitureGlyph2D: React.FC<FurnitureGlyph2DProps> = React.memo(
  ({ item, selected = false, strokeColor }) => {
    const spec = getFurnitureSpec(item.catalogId);
    const fill = item.color ?? spec.defaultColor;
    const stroke = selected ? '#1e4fa3' : (strokeColor ?? '#1a2433');
    const sw = selected ? 0.028 : 0.018;

    return (
      <g
        transform={`translate(${item.x}, ${item.y}) rotate(${-item.rotationDeg})`}
      >
        {renderGlyphBody(item.catalogId, item.widthM, item.depthM, fill, stroke, sw)}
      </g>
    );
  },
);

FurnitureGlyph2D.displayName = 'FurnitureGlyph2D';
