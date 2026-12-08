# YouTube Feed Curator — Chrome Extension v1.0.3

## Install / update
1. Extract this ZIP.
2. Open `brave://extensions` (or `chrome://extensions` in Chrome).
3. Remove or reload the previous unpacked YouTube Feed Curator version.
4. Enable Developer mode if needed, choose **Load unpacked**, and select this extracted folder.
5. Refresh YouTube.

## v1.0.3 fixes
- Adds more robust detection for YouTube card menu buttons and menu-item variants.
- Shows an item-level failure reason after each approved action.
- Calls out Mix/playlist cards when YouTube does not expose a recommendation menu.
- Does not count a menu click as successful if the menu remains open.
- Preserves viewport-only scanning, title extraction, manual review and batch approval.

YouTube may change its interface, and some card types may not offer the same recommendation feedback options. The extension is not considered successful merely because a menu item was clicked; verify YouTube's own Undo/confirmation message. Review every candidate before approving actions.
