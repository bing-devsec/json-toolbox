import { CAPTURE_TYPE } from './json-capture-core.js';
import { createCaptureStore } from './json-capture-store.js';
import { createCaptureController, resetCaptureToolbar } from './json-capture-background.js';

// 工具栏状态清理独立于抓包配置与权限检查结果。
void resetCaptureToolbar(chrome);

// 在不包含抓包 API 的构建版本中，常规本地工具仍可正常使用。
const permissions = chrome.runtime.getManifest().permissions ?? [];
const configured = ['storage', 'scripting', 'activeTab'].every(name => permissions.includes(name))
    && chrome.storage?.local && chrome.storage?.session && chrome.scripting;
if (!configured) {
    chrome.action.onClicked.addListener(() => {
        void chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
    });
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (message?.type !== CAPTURE_TYPE) return false;
        sendResponse({ ok: false, code: 'NOT_CONFIGURED', error: 'JSON response capture permissions have not been configured in this extension build.' });
        return false;
    });
} else {
    const controller = createCaptureController({ chrome, store: createCaptureStore() });
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (message?.type !== CAPTURE_TYPE) return false;
        void controller.handle(message, sender).then(sendResponse);
        // 保持回调形式以兼容扩展支持的最低 Chrome 版本。
        return true;
    });
    chrome.action.onClicked.addListener(tab => { void controller.actionClicked(tab).catch(() => {}); });
    chrome.runtime.onInstalled.addListener(() => { void controller.synchronize().catch(() => {}); });
    chrome.runtime.onStartup.addListener(() => { void controller.synchronize().catch(() => {}); });
    chrome.permissions.onAdded.addListener(() => { void controller.synchronize().catch(() => {}); });
    chrome.permissions.onRemoved.addListener(() => { void controller.synchronize().catch(() => {}); });
    chrome.tabs.onRemoved.addListener(tabId => { void controller.removeTab(tabId).catch(() => {}); });
    void controller.synchronize().catch(() => {});
}
