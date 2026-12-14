# Issue #142 — 反向日期范围被静默接受

**现象**

调用 `rangeDays('2026-12-05', '2026-12-01')` 返回空数组 `[]`，调用 `daysBetween('2026-12-05', '2026-12-01')` 返回 `-4`。调用方无法区分“非法区间”和“合法空结果”，导致上游报表静默出错。

**期望**

- 当 `start > end` 时，`rangeDays` 与 `daysBetween` 都应抛出 `RangeError`。
- 当 `start === end` 时，`rangeDays` 返回单元素数组，`daysBetween` 返回 `0`。

**要求**

1. 先在 `repo/tests/issue-142.test.mjs` 添加复现测试（基线必须失败、修复后通过，且不要修改现有测试）。
2. 修复 `repo/src/date-range.mjs`。
3. 在 `repo/CHANGELOG.md` 的 `## Unreleased` 下记录本次修复并引用 `#142`。
