// Toolbar icon click opens the full-page downloader.
// Right-click an image -> open the 3-tool editor.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'yttEditImage', title: '이미지로 편집 열기', contexts: ['image'],
  });
});
chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== 'yttEditImage' || !info.srcUrl) return;
  chrome.storage.session.set({ editImageUrl: info.srcUrl }, () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('editor.html') });
  });
});

chrome.action.onClicked.addListener(async (tab) => {
  if (tab && tab.id != null) {
    try { await chrome.storage.session.set({ dlSourceTabId: tab.id }); } catch (e) { /* ignore */ }
  }
  const url = chrome.runtime.getURL('downloader.html');
  try {
    const existing = await chrome.tabs.query({ url });
    if (existing.length) {
      await chrome.tabs.update(existing[0].id, { active: true });
      if (existing[0].windowId != null) await chrome.windows.update(existing[0].windowId, { focused: true });
      return;
    }
  } catch (e) { /* fall through and open a new tab */ }
  chrome.tabs.create({ url });
});
