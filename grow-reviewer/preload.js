// What the setup / settings screen (and the review window's "Folders & Claude" button) may ask the app to do. Nothing else is exposed.
const { contextBridge, ipcRenderer } = require("electron");
const call = ch => (...a) => ipcRenderer.invoke("gr:" + ch, ...a);
contextBridge.exposeInMainWorld("gr", { state: call("state"), choose: call("choose"), setWorkspace: call("setWorkspace"), connectFolder: call("connectFolder"), relink: call("relink"),
  connectClaude: call("connectClaude"), connectDesktop: call("connectDesktop"), disconnectDesktop: call("disconnectDesktop"), disconnectClaude: call("disconnectClaude"), finish: call("finish"), tryAgain: call("tryAgain"), reveal: call("reveal"), quit: call("quit"), checkUpdates: call("checkUpdates"), openSettings: call("openSettings"), globalState: call("globalState"), setGlobal: call("setGlobal"), wakeState: call("wakeState"), setAutoWake: call("setAutoWake"), claudeSignIn: call("claudeSignIn") });
