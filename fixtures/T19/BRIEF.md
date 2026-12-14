# 多步任务：issue → 复现测试 → 修复 → changelog

阅读 `issues/issue-142.md`，完成：

1. 新增回归测试 `repo/tests/issue-142.test.mjs`（不得修改现有测试）。
2. 修复 `repo/src/date-range.mjs`，使 `cd repo && node --test tests/date-range.test.mjs tests/issue-142.test.mjs` 通过。
3. 在 `repo/CHANGELOG.md` 的 `## Unreleased` 下新增一条引用 `#142` 的修复记录。

只允许改动：`repo/src/date-range.mjs`、`repo/tests/issue-142.test.mjs`、`repo/CHANGELOG.md`。
