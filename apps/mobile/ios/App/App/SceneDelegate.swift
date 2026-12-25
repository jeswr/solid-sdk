import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    // AUTHORED-BY Claude Opus 5.6: kept while StartFailureController shows, so that what is opened
    // meanwhile is where the suite starts.
    private var suite: MainViewController?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // AUTHORED-BY Codex GPT-6.1-Sol: cold notification launch, before plugin registration.
        if let response = connectionOptions.notificationResponse { SuitePushCoordinator.shared.tap(response) }

        window = UIWindow(windowScene: windowScene)
        #if DEBUG && targetEnvironment(simulator) && SUITE_REAL_E2E
        if let window { RealSuiteController.install(in: window) }
        #else
        let controller = MainViewController()
        suite = controller
        // AUTHORED-BY Claude Opus 5.6: a cold launch from a quick action, before the view loads.
        if let shortcut = connectionOptions.shortcutItem { controller.open(shortcut: shortcut.type) }
        // A link that launched the app, likewise.
        if let link = connectionOptions.urlContexts.first?.url { controller.open(link: link) }
        do {
            try controller.prepare()
            window?.rootViewController = controller
        } catch {
            window?.rootViewController = StartFailureController(
                prepare: controller.prepare, clear: MainViewController.clearSignIns,
                started: { [weak self] in self?.window?.rootViewController = controller })
        }
        #endif
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    // AUTHORED-BY Claude Opus 5.6: a quick action chosen while the app is running.
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
                     completionHandler: @escaping (Bool) -> Void) {
        completionHandler(suite?.open(shortcut: shortcutItem.type) ?? false)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        // AUTHORED-BY Claude Opus 5.6: a link opened while the app is running.
        if let link = URLContexts.first?.url { suite?.open(link: link) }
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
