---
name: pytubefix deprecation
description: How to handle pytubefix use_po_token deprecation in v10.x
---

In pytubefix 10.x, both `use_po_token=True` and `po_token_verifier` params are deprecated.
- `use_po_token=True` without a verifier BLOCKS stdin (hangs Flask/any server)
- Using `po_token_verifier=callback` still works but emits a DeprecationWarning
- Fix: add `warnings.filterwarnings("ignore", category=DeprecationWarning)` at top of app.py
- The default `ANDROID_VR` client works for most videos without PO tokens

**Why:** The warning clutters logs and the stdin block caused server hangs in production.

**How to apply:** Always suppress DeprecationWarnings at the top of app.py before pytubefix imports.
