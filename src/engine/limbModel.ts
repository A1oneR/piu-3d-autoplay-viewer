// Inference for the two numeric LightGBM ensembles already trained for SM analysis.
export class LimbModel {
  readonly width: number;
  private readonly data: DataView;
  private readonly trees: number;
  private readonly nodes: number;
  private readonly branchesAt: number;
  private readonly leavesAt: number;

  constructor(model: ArrayBuffer) {
    const data = this.data = new DataView(model);
    if (data.byteLength < 16 || data.getUint32(0, true) !== 0x31424d4c) throw new Error('脚法模型文件格式无效。');
    this.width = data.getUint32(4, true);
    this.trees = data.getUint32(8, true);
    this.nodes = data.getUint32(12, true);
    this.branchesAt = 16 + this.trees * 4;
    this.leavesAt = this.branchesAt + this.nodes * 16;
    if (this.leavesAt + (this.nodes + this.trees) * 8 !== data.byteLength) throw new Error('脚法模型文件不完整。');
  }

  predict(points: Float32Array): Float64Array {
    const { data, width, trees, nodes, branchesAt, leavesAt } = this;
    const result = new Float64Array(points.length / width);
    const roots = new Uint32Array(trees + 1);
    for (let i = 0; i < trees; i++) roots[i] = data.getUint32(16 + i * 4, true);
    roots[trees] = nodes;
    for (let point = 0; point < result.length; point++) {
      const first = (point - 8) * width;
      let logit = 0;
      for (let tree = 0; tree < trees; tree++) {
        const root = roots[tree];
        let node = root === roots[tree + 1] ? -1 : 0;
        while (node >= 0) {
          const at = branchesAt + 16 * (root + node);
          const flags = data.getUint16(at + 2, true);
          const missingKind = (flags >> 2) & 3;
          let value = points[first + data.getUint16(at, true)] ?? NaN;
          if (missingKind !== 2 && Number.isNaN(value)) value = 0;
          const missing = missingKind === 2 ? Number.isNaN(value) : missingKind === 1 && Math.abs(value) <= 1e-35;
          const left = missing ? Boolean(flags & 2) : value <= data.getFloat64(at + 8, true);
          node = data.getInt16(at + (left ? 4 : 6), true);
        }
        logit += data.getFloat64(leavesAt + 8 * (root + tree + ~node), true);
      }
      result[point] = logit;
    }
    return result;
  }
}
