export type BallType =
  | 'CUE'
  | 'RED'
  | 'YELLOW'
  | 'GREEN'
  | 'BROWN'
  | 'BLUE'
  | 'PINK'
  | 'BLACK';

export interface BallConfig {
  id: string;
  type: BallType;
  name: string;
  color: number;
  points: number;
  spot: { x: number; z: number };
}

export const BALL_RADIUS = 0.2625;
export const TABLE_LENGTH = 35.69;
export const TABLE_WIDTH = 17.78;
export const HALF_L = TABLE_LENGTH / 2;
export const HALF_W = TABLE_WIDTH / 2;

export const BAULK_X = -HALF_L + 7.37;
export const D_RADIUS = 2.92;

export const POCKET_RADIUS_CORNER = 0.74;
export const POCKET_RADIUS_MIDDLE = 0.64;
export const POCKETS = [
  { x: -HALF_L + 0.02, z: -HALF_W + 0.02, r: POCKET_RADIUS_CORNER },
  { x: 0,              z: -HALF_W - 0.16, r: POCKET_RADIUS_MIDDLE },
  { x: HALF_L - 0.02,  z: -HALF_W + 0.02, r: POCKET_RADIUS_CORNER },
  { x: -HALF_L + 0.02, z: HALF_W - 0.02,  r: POCKET_RADIUS_CORNER },
  { x: 0,              z: HALF_W + 0.16,  r: POCKET_RADIUS_MIDDLE },
  { x: HALF_L - 0.02,  z: HALF_W - 0.02,  r: POCKET_RADIUS_CORNER },
];

export const MAX_SHOT_SPEED = 78; // 更大爆发速度，开球极具冲击力

export const COLOR_BALL_ORDER: BallType[] = [
  'YELLOW',
  'GREEN',
  'BROWN',
  'BLUE',
  'PINK',
  'BLACK',
];

export const BALL_META: Record<BallType, { name: string; color: number; points: number }> = {
  CUE:    { name: '白球', color: 0xf5f5f0, points: 0 },
  RED:    { name: '红球', color: 0xc62828, points: 1 },
  YELLOW: { name: '黄球', color: 0xf9a825, points: 2 },
  GREEN:  { name: '绿球', color: 0x1b5e20, points: 3 },
  BROWN:  { name: '棕球', color: 0x5d4037, points: 4 },
  BLUE:   { name: '蓝球', color: 0x1565c0, points: 5 },
  PINK:   { name: '粉球', color: 0xec407a, points: 6 },
  BLACK:  { name: '黑球', color: 0x121212, points: 7 },
};

export function createInitialBallConfigs(): BallConfig[] {
  const configs: BallConfig[] = [];

  configs.push({
    id: 'cue',
    type: 'CUE',
    ...BALL_META.CUE,
    spot: { x: BAULK_X - 1.2, z: 1.1 },
  });

  const pinkX = HALF_L / 2;
  const blackX = HALF_L - 3.24;

  const colorSpots: Array<{ type: BallType; x: number; z: number }> = [
    { type: 'YELLOW', x: BAULK_X, z: D_RADIUS },
    { type: 'GREEN',  x: BAULK_X, z: -D_RADIUS },
    { type: 'BROWN',  x: BAULK_X, z: 0 },
    { type: 'BLUE',   x: 0,       z: 0 },
    { type: 'PINK',   x: pinkX,   z: 0 },
    { type: 'BLACK',  x: blackX,  z: 0 },
  ];

  colorSpots.forEach((c) => {
    configs.push({
      id: c.type.toLowerCase(),
      type: c.type,
      ...BALL_META[c.type],
      spot: { x: c.x, z: c.z },
    });
  });

  const startX = pinkX + BALL_RADIUS * 2 + 0.06;
  const dx = BALL_RADIUS * Math.sqrt(3) + 0.015;
  const dz = BALL_RADIUS * 2 + 0.015;
  let redIndex = 0;

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col <= row; col++) {
      const x = startX + row * dx;
      const z = (col - row / 2) * dz;
      configs.push({
        id: `red_${redIndex++}`,
        type: 'RED',
        ...BALL_META.RED,
        spot: { x, z },
      });
    }
  }

  return configs;
}