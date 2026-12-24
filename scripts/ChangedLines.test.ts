import { expect, test } from "vitest";

import { changedLines } from "./ChangedLines.ts";

test("lists added and changed lines of every file, skipping pure deletions and deleted files", () => {
    const diff = `diff --git a/src/A.ts b/src/A.ts
--- a/src/A.ts
+++ b/src/A.ts
@@ -3 +3 @@ class A {
-old
+new
@@ -10,2 +10,0 @@ class A {
-gone
-gone
@@ -20,0 +19,4 @@ class A {
+1
diff --git a/src/B.ts b/src/B.ts
deleted file mode 100644
--- a/src/B.ts
+++ /dev/null
@@ -1,2 +0,0 @@
-gone
diff --git a/src/C.ts b/src/C.ts
new file mode 100644
--- /dev/null
+++ b/src/C.ts
@@ -0,0 +1,7 @@
+1
`;

    expect(changedLines(diff)).toEqual(["src/A.ts:3-3", "src/A.ts:19-22", "src/C.ts:1-7"]);
});

test("an empty diff has no lines", () => {
    expect(changedLines("")).toEqual([]);
});
