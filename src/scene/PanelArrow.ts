// The five silhouettes and receptor colors follow the local piu-web playfield.
export const LANE_COLORS = ['#46c9ff', '#ff526b', '#ffd24c', '#ff526b', '#46c9ff'] as const;
export const PLAYER_COLORS = ['#ff4050', '#398aff'] as const;
export const playerColor = (pad: number): string => PLAYER_COLORS[pad < 5 ? 0 : 1];
const angles = [-135, -45, 0, 45, 135];

function outline(ctx: CanvasRenderingContext2D, key: number, size: number): void {
  ctx.beginPath();
  const points = key === 2 ? [[0, -1], [1, 0], [0, 1], [-1, 0]]
    : [[0, -1], [1, 0], [0.42, 0], [0.42, 0.80], [-0.42, 0.80], [-0.42, 0], [-1, 0]];
  const [first, ...rest] = points;
  ctx.moveTo(first[0] * size, first[1] * size);
  for (const [x, y] of rest) ctx.lineTo(x * size, y * size);
  ctx.closePath();
}

export function drawPanelArrow(
  ctx: CanvasRenderingContext2D, pad: number, x: number, y: number, size: number, color: string,
  state: 'socket' | 'flash' | 'note',
): void {
  const key = pad % 5;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angles[key] * Math.PI / 180);
  ctx.lineJoin = 'round';
  outline(ctx, key, size * 1.14);
  ctx.fillStyle = '#080a14';
  ctx.fill();
  outline(ctx, key, size);
  ctx.fillStyle = state === 'socket' ? color + '2b' : color;
  if (state !== 'socket') {
    ctx.shadowColor = color;
    ctx.shadowBlur = Math.min(10, size * 0.55);
  }
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = state === 'flash' ? '#ffffffd9' : state === 'socket' ? color + 'db' : '#141829';
  ctx.lineWidth = Math.max(0.9, size * 0.10);
  ctx.stroke();
  outline(ctx, key, size * 0.68);
  ctx.strokeStyle = state === 'socket' ? '#ffffff48' : '#ffffffa5';
  ctx.lineWidth = Math.max(0.7, size * 0.056);
  ctx.stroke();
  ctx.restore();
}
