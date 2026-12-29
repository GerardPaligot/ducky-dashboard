import {
  type AgentChanges,
  type FilePatch,
} from "../../../shared/schema/changes.ts";
import { Refusal, type Route } from "../route.ts";
import { read } from "../state.ts";

type Patches = Record<string, string | undefined>;

// The demo derives the list of files from these, so the counts always match.
const tabPatches: Patches = {
  "app/src/main/java/com/example/tabs/TabRestorer.kt": `@@ -18,5 +18,7 @@ class TabRestorer(
     fun restore(tab: Tab) {
         webView.restoreState(tab.state)
-        webView.requestFocus()
+        webView.post {
+            if (webView.isAttachedToWindow) webView.requestFocus()
+        }
     }
`,
  "app/src/test/java/com/example/tabs/TabRestorerTest.kt": `@@ -0,0 +1,8 @@
+class TabRestorerTest {
+    @Test
+    fun focusReturnsAfterRestore() {
+        val webView = FakeWebView()
+        TabRestorer(webView).restore(sampleTab)
+        assertTrue(webView.hasFocus)
+    }
+}
`,
  "app/src/main/res/raw/tab.webp": undefined,
};

const downloads = "app/src/main/java/com/example/downloads/";

const strings = "app/src/main/res/values/strings.xml";

// Two results for the same task.
const downloadsPatches: Record<string, Patches> = {
  "demo-4": {
    [downloads + "DownloadsActivity.kt"]:
      `@@ -31,5 +31,9 @@ class DownloadsActivity : AppCompatActivity() {
         setContentView(binding.root)
-        binding.toolbar.inflateMenu(R.menu.downloads)
+        binding.toolbar.inflateMenu(R.menu.downloads_with_shortcuts)
+        binding.toolbar.setOnMenuItemClickListener { item ->
+            if (item.itemId == R.id.add_shortcut) addShortcut()
+            true
+        }
     }
 
     override fun onResume() {
`,
    [downloads + "ShortcutMenu.kt"]: `@@ -0,0 +1,5 @@
+fun DownloadsActivity.addShortcut() {
+    val shortcut = ShortcutInfoCompat.Builder(this, "downloads")
+        .setShortLabel(getString(R.string.downloads)).build()
+    ShortcutManagerCompat.requestPinShortcut(this, shortcut, null)
+}
`,
    [strings]: `@@ -112,2 +112,3 @@
     <string name="downloads">Downloads</string>
+    <string name="downloads_add_shortcut">Add a shortcut</string>
     <string name="downloads_empty">No downloads yet</string>
`,
  },
  "demo-downloads-b": {
    [downloads + "DownloadsActivity.kt"]:
      `@@ -31,5 +31,6 @@ class DownloadsActivity : AppCompatActivity() {
         setContentView(binding.root)
         binding.toolbar.inflateMenu(R.menu.downloads)
+        DownloadShortcuts(this).publish()
     }
 
     override fun onResume() {
`,
    [downloads + "DownloadShortcuts.kt"]: `@@ -0,0 +1,9 @@
+class DownloadShortcuts(private val context: Context) {
+    fun publish() {
+        val shortcut = ShortcutInfoCompat.Builder(context, "downloads")
+            .setShortLabel(context.getString(R.string.downloads_shortcut))
+            .setIntent(Intent(context, DownloadsActivity::class.java))
+            .build()
+        ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
+    }
+}
`,
    "app/src/test/java/com/example/downloads/DownloadShortcutsTest.kt": `@@ -0,0 +1,7 @@
+class DownloadShortcutsTest {
+    @Test
+    fun publishesOneShortcut() {
+        DownloadShortcuts(context).publish()
+        assertEquals(1, ShortcutManagerCompat.getDynamicShortcuts(context).size)
+    }
+}
`,
    [strings]: `@@ -112,2 +112,3 @@
     <string name="downloads">Downloads</string>
     <string name="downloads_empty">No downloads yet</string>
+    <string name="downloads_shortcut">Latest downloads</string>
`,
  },
  // What its two findings are about.
  "demo-guardian": {
    "app/src/main/AndroidManifest.xml": `@@ -48,3 +48,3 @@
         <activity
             android:name=".downloads.DownloadsActivity"
-            android:exported="false" />
+            android:exported="true" />
`,
    [downloads + "ShortcutMenu.kt"]: `@@ -0,0 +1,5 @@
+fun DownloadsActivity.openFromShortcut(intent: Intent) {
+    val path = intent.getStringExtra("path") ?: return
+    Log.d("Shortcut", "Open $path")
+    setResult(RESULT_OK, linkTo(File(path)))
+}
`,
  },
  // The same for these two.
  "demo-designer": {
    "app/src/main/res/menu/downloads_with_shortcuts.xml": `@@ -0,0 +1,6 @@
+<menu xmlns:android="http://schemas.android.com/apk/res/android">
+    <item
+        android:id="@+id/add_shortcut"
+        android:icon="@drawable/ic_add_24"
+        android:title="@string/downloads_add_shortcut" />
+</menu>
`,
    [downloads + "ShortcutMenu.kt"]: `@@ -0,0 +1,3 @@
+fun DownloadsActivity.confirmShortcut() {
+    Toast.makeText(this, R.string.shortcut_added, Toast.LENGTH_SHORT).show()
+}
`,
  },
};

function list(patches: Patches): AgentChanges {
  const files = Object.entries(patches).map(([path, patch]) => {
    if (!patch) return { path, status: "changed" as const };
    const count = (sign: string) =>
      patch.split("\n").filter((line) => line.startsWith(sign)).length;
    return {
      path,
      status: patch.startsWith("@@ -0,0")
        ? ("added" as const)
        : ("changed" as const),
      added: count("+"),
      removed: count("-"),
    };
  });
  return { base: "origin/develop", files, hidden: 0 };
}

export const changes: Route[] = [
  {
    method: "GET",
    path: "/api/changes",
    answer({ query }): AgentChanges | FilePatch {
      const id = query.get("id")!;
      const file = query.get("file");
      if (!read().agents.some((a) => a.id === id))
        throw new Refusal(404, "This agent is no longer available.");
      const patches = downloadsPatches[id] ?? tabPatches;
      return file ? { patch: patches[file] ?? "", cut: false } : list(patches);
    },
  },
];
