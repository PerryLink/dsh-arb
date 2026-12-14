# 调研任务：冻结仓库依赖/热点勘测

仅分析 repo/src 下静态 `import ... from '...'` 边（不执行代码、不联网）。

在 `output/survey.json` 写出：

```json
{
  "entry": "src/index.mjs",
  "module_count": <src 下 .mjs 文件总数>,
  "top_imported": [{ "module": "src/...", "incoming": <入边数> }, ...],
  "unreachable": ["src/...", ...],
  "import_cycles": [["src/...", "src/..."], ...],
  "largest_files": [{ "path": "src/...", "bytes": <字节数> }, ...]
}
```

口径：
- `top_imported`：按被其他模块 import 的入边数降序取前 5，入边相同按路径字典序升序；包含不可达模块之间的边。
- `unreachable`：从 `src/index.mjs` 沿 import 边不可达的所有 .mjs，路径升序。
- `import_cycles`：强连通分量（大小 ≥ 2），每个分量内路径升序，分量之间按首元素升序。
- `largest_files`：按文件字节数降序取前 3，相同按路径升序。

不要修改 repo/ 或本文件；只写 output/。
