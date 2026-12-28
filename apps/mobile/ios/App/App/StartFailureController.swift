// AUTHORED-BY Claude Opus 5.6
import UIKit

/// Shown in place of the suite when sign-ins left by an earlier version could not be cleared. No
/// page has loaded and there is no bridge yet, so nothing can read them. The usual causes pass (the
/// phone was still locked, or its storage was full); clearing every saved sign-in is the way out
/// when they don't. Neither touches anything in a pod.
final class StartFailureController: UIViewController {
    private let prepare: @MainActor () throws -> Void
    private let clear: @MainActor () throws -> Void
    private let started: @MainActor () -> Void
    private(set) lazy var status: UILabel = label("", style: .body)
    private(set) lazy var retryButton: UIButton = button(
        NSLocalizedString("Try again", comment: "Start failure: retry"), .filled(), #selector(retry))
    private(set) lazy var clearButton: UIButton = button(
        NSLocalizedString("Clear saved sign-ins", comment: "Start failure: reset"), .plain(), #selector(reset))

    /// `prepare` is what failed, `clear` removes every saved sign-in, and `started` shows the suite.
    init(prepare: @escaping @MainActor () throws -> Void, clear: @escaping @MainActor () throws -> Void,
         started: @escaping @MainActor () -> Void) {
        self.prepare = prepare
        self.clear = clear
        self.started = started
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "SuiteBackground") ?? .systemBackground
        let title = label(NSLocalizedString("Solid Suite couldn’t start", comment: "Start failure: title"), style: .title2)
        title.accessibilityTraits.insert(.header)
        let reason = label(NSLocalizedString(
            "Sign-ins saved by an earlier version couldn’t be cleared, so the app stopped to keep them safe. Unlock your phone, check it has some free storage, then try again.",
            comment: "Start failure: reason"), style: .body)
        let reset = label(NSLocalizedString(
            "If it keeps happening, clear the saved sign-ins. You’ll need to sign in again. Nothing in your pods changes.",
            comment: "Start failure: what clearing does"), style: .body)
        status.isHidden = true
        let stack = UIStackView(arrangedSubviews: [title, reason, reset, status, retryButton, clearButton])
        stack.axis = .vertical
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        // Scrolls, so the largest text sizes and landscape keep both buttons in reach.
        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        view.addSubview(scroll)
        let area = view.safeAreaLayoutGuide
        let fill = stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -48)
        fill.priority = .defaultHigh
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: area.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: area.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: area.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: area.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 48),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            stack.centerXAnchor.constraint(equalTo: scroll.frameLayoutGuide.centerXAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 480),
            fill
        ])
        // Coming back after unlocking the phone or freeing storage needs no tap.
        NotificationCenter.default.addObserver(self, selector: #selector(returned),
                                               name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @objc private func retry() { attempt(clearing: false) }

    @objc private func reset() { attempt(clearing: true) }

    @objc private func returned() {
        if (try? prepare()) != nil { started() }
    }

    private func attempt(clearing: Bool) {
        do {
            if clearing { try clear() }
            try prepare()
            started()
        } catch {
            // Never the details: they could name an account or a server.
            let text = clearing
                ? NSLocalizedString("The saved sign-ins couldn’t be cleared. Restart your phone, then try again.",
                                    comment: "Start failure: reset failed")
                : NSLocalizedString("It still couldn’t start.", comment: "Start failure: retry failed")
            status.text = text
            status.isHidden = false
            UIAccessibility.post(notification: .announcement, argument: text)
        }
    }

    private func label(_ text: String, style: UIFont.TextStyle) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = .preferredFont(forTextStyle: style)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center
        return label
    }

    private func button(_ title: String, _ configuration: UIButton.Configuration, _ action: Selector) -> UIButton {
        var configuration = configuration
        configuration.title = title
        configuration.buttonSize = .large
        let button = UIButton(configuration: configuration)
        button.addTarget(self, action: action, for: .touchUpInside)
        return button
    }
}
