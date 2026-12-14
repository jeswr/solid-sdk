import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        // AUTHORED-BY Codex GPT-6.1-Sol: cold notification launch, before plugin registration.
        if let response = connectionOptions.notificationResponse { SuitePushCoordinator.shared.tap(response) }

        window = UIWindow(windowScene: windowScene)
        #if DEBUG && targetEnvironment(simulator) && SUITE_REAL_E2E
        if let window { RealSuiteController.install(in: window) }
        #else
        window?.rootViewController = MainViewController()
        #endif
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
