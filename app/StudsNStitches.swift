// Studs n Stitches for Mac: a thin native shell around web/index.html (no Electron, no network, no dependencies).
// The page does all the work. This file adds: the window, a native open panel, a native save panel,
// Open With / drop-on-icon, and a small menu so Cmd-O, Cmd-S, Cmd-V and Cmd-Q behave.
import Cocoa
import UniformTypeIdentifiers
import WebKit

final class App: NSObject, NSApplicationDelegate, WKScriptMessageHandlerWithReply, WKUIDelegate,
  WKNavigationDelegate
{
  var window: NSWindow!
  var web: WKWebView!
  var loaded = false
  var pending: [URL] = []
  var incoming: (name: String, type: UTType, file: URL, handle: FileHandle)?

  func applicationDidFinishLaunching(_ n: Notification) {
    let cfg = WKWebViewConfiguration()
    cfg.userContentController.addScriptMessageHandler(
      self, contentWorld: .page, name: "pmSave")
    web = WKWebView(frame: .zero, configuration: cfg)
    web.uiDelegate = self
    web.navigationDelegate = self
    web.setValue(false, forKey: "drawsBackground")

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false
    )
    window.title = "Studs n Stitches"
    window.appearance = NSAppearance(named: .darkAqua)
    window.backgroundColor = NSColor(srgbRed: 23 / 255, green: 46 / 255, blue: 53 / 255, alpha: 1)
    window.titlebarAppearsTransparent = true
    // Wide enough for the page's desktop layout, tall enough for its controls beside the picture.
    window.contentMinSize = NSSize(width: 800, height: 680)
    window.contentView = web
    window.setFrameAutosaveName("Main")
    if !window.setFrameUsingName("Main") { window.center() }

    buildMenu()
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)

    if let url = Bundle.main.url(forResource: "index", withExtension: "html"),
      FileManager.default.isReadableFile(atPath: url.path)
    {
      web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
    } else {
      showLoadError()
    }
  }

  func showLoadError() {
    loaded = false
    let alert = NSAlert()
    alert.messageText = "Studs n Stitches could not open"
    alert.informativeText =
      "Rebuild the app with app/build.sh, then open the complete StudsNStitches.app bundle."
    alert.addButton(withTitle: "Quit")
    alert.beginSheetModal(for: window) { _ in NSApp.terminate(nil) }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }

  // Open With / drop a photo on the Dock icon
  func application(_ app: NSApplication, open urls: [URL]) {
    if loaded { urls.first.map(openPhoto) } else { pending = urls }
  }
  func webView(_ w: WKWebView, didFail nav: WKNavigation!, withError e: Error) {
    NSLog("StudsNStitches load failed (code %ld)", (e as NSError).code)
    showLoadError()
  }
  func webView(_ w: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError e: Error)
  {
    NSLog("StudsNStitches load failed (code %ld)", (e as NSError).code)
    showLoadError()
  }
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
    NSLog("StudsNStitches web process ended, reloading")
    w.reload()
  }
  // Whether a page or file is one of ours. Resolve symlinks and compare path components, so
  // sibling prefixes and ../ cannot escape.
  func isBundled(_ url: URL?) -> Bool {
    guard let url = url, url.isFileURL,
      url.host == nil || url.host == "" || url.host == "localhost",
      let index = Bundle.main.url(forResource: "index", withExtension: "html")
    else { return false }
    let root = index.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
      .pathComponents
    let target = url.resolvingSymlinksInPath().standardizedFileURL.pathComponents
    return target.count > root.count && target.starts(with: root)
  }
  func webView(
    _ w: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    decisionHandler(isBundled(navigationAction.request.url) ? .allow : .cancel)
  }

  func webView(_ w: WKWebView, didFinish nav: WKNavigation!) {
    loaded = true
    if let u = pending.first { openPhoto(u) }
    pending = []
  }

  func openPhoto(_ url: URL) {
    guard let data = try? Data(contentsOf: url) else { return }
    let type = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "image/png"
    web.callAsyncJavaScript(
      "await window.pmOpenB64(b64, mime); return 'loaded';",
      arguments: ["b64": data.base64EncodedString(), "mime": type], in: nil, in: .page,
      completionHandler: nil)
  }

  @objc func openDialog() {
    let p = NSOpenPanel()
    p.allowedContentTypes = [.image]
    p.allowsMultipleSelection = false
    p.message = "Choose a photo"
    if p.runModal() == .OK, let u = p.url { openPhoto(u) }
  }
  @objc func save() {
    web.evaluateJavaScript("window.pmSave && window.pmSave()", completionHandler: nil)
  }

  // <input type=file> inside the page
  func webView(
    _ w: WKWebView, runOpenPanelWith params: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo,
    completionHandler: @escaping ([URL]?) -> Void
  ) {
    let p = NSOpenPanel()
    p.allowedContentTypes = [.image]
    p.allowsMultipleSelection = false
    p.begin { completionHandler($0 == .OK ? p.urls : nil) }
  }

  // The page posts a picture in pieces, {data: base64, last}, and waits for each reply. The
  // first piece also has a name. They are gathered in a temporary file.
  func userContentController(
    _ c: WKUserContentController, didReceive m: WKScriptMessage,
    replyHandler reply: @escaping (Any?, String?) -> Void
  ) {
    guard m.name == "pmSave", m.frameInfo.isMainFrame, isBundled(m.frameInfo.request.url),
      let d = m.body as? [String: Any],
      let b64 = d["data"] as? String, let bytes = Data(base64Encoded: b64)
    else { return reply(nil, "The picture could not be read.") }
    do {
      if let name = d["name"] as? String { try startReceiving(name) }
      guard let file = incoming else { return reply(nil, "The picture arrived without a name.") }
      try file.handle.write(contentsOf: bytes)
      if d["last"] as? Bool == true {
        try file.handle.close()
        incoming = nil
        askWhereToSave(file.file, name: file.name, type: file.type)
      }
      reply(true, nil)
    } catch {
      discardIncoming()
      reply(nil, "The picture could not be saved: \(error.localizedDescription)")
    }
  }

  func startReceiving(_ suggested: String) throws {
    discardIncoming()
    let name = (suggested as NSString).lastPathComponent
    let types = ["png": UTType.png, "svg": UTType.svg]
    guard let type = types[(name as NSString).pathExtension.lowercased()] else {
      throw CocoaError(.fileWriteUnsupportedScheme)
    }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try Data().write(to: file, options: .withoutOverwriting)
    incoming = (name, type, file, try FileHandle(forWritingTo: file))
  }

  // A save cancelled in the page leaves its pieces behind.
  func discardIncoming() {
    guard let old = incoming else { return }
    try? old.handle.close()
    try? FileManager.default.removeItem(at: old.file)
    incoming = nil
  }

  func askWhereToSave(_ file: URL, name: String, type: UTType) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = name
    panel.canCreateDirectories = true
    panel.allowedContentTypes = [type]
    panel.begin { r in
      defer { try? FileManager.default.removeItem(at: file) }
      guard r == .OK, let url = panel.url else { return }
      do {
        // Mapped, so that a large picture is not read into memory.
        try Data(contentsOf: file, options: .alwaysMapped).write(to: url, options: .atomic)
      } catch { NSAlert(error: error).runModal() }
    }
  }

  func buildMenu() {
    let main = NSMenu()
    func item(_ title: String, _ sel: Selector?, _ key: String = "", target: AnyObject? = nil)
      -> NSMenuItem
    {
      let i = NSMenuItem(title: title, action: sel, keyEquivalent: key)
      i.target = target
      return i
    }
    let appM = NSMenu()
    appM.addItem(
      item("About Studs n Stitches", #selector(NSApplication.orderFrontStandardAboutPanel(_:))))
    appM.addItem(.separator())
    appM.addItem(item("Hide Studs n Stitches", #selector(NSApplication.hide(_:)), "h"))
    appM.addItem(.separator())
    appM.addItem(item("Quit Studs n Stitches", #selector(NSApplication.terminate(_:)), "q"))
    let fileM = NSMenu(title: "File")
    fileM.addItem(item("Open Photo…", #selector(openDialog), "o", target: self))
    fileM.addItem(item("Save…", #selector(save), "s", target: self))
    fileM.addItem(.separator())
    fileM.addItem(item("Close", #selector(NSWindow.performClose(_:)), "w"))
    let editM = NSMenu(title: "Edit")
    editM.addItem(item("Copy", #selector(NSText.copy(_:)), "c"))
    editM.addItem(item("Paste", #selector(NSText.paste(_:)), "v"))
    editM.addItem(item("Select All", #selector(NSText.selectAll(_:)), "a"))
    let winM = NSMenu(title: "Window")
    winM.addItem(item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"))
    for (t, m) in [("Studs n Stitches", appM), ("File", fileM), ("Edit", editM), ("Window", winM)] {
      let top = NSMenuItem()
      top.submenu = m
      m.title = t
      main.addItem(top)
    }
    NSApp.mainMenu = main
    NSApp.windowsMenu = winM
  }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
