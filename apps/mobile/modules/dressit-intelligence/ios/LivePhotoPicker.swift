import ExpoModulesCore
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// The system photo picker, telling the app about each photo the moment it is tapped instead of when the
/// user confirms: the photo can be uploaded and transformed while the rest are being chosen. The app still
/// only receives the photos the user taps, so no library permission is needed.
@available(iOS 17.0, *)
@MainActor
final class LivePhotoPicker: UIViewController, PHPickerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  struct Labels { let cancel, done: String }
  enum Change { case picked(id: String, url: URL), removed(id: String), failed(id: String) }

  private let picker: PHPickerViewController
  private let labels: Labels
  private let onChange: (Change) -> Void
  private var onFinish: ((_ confirmed: Bool, _ ids: [String]) -> Void)?
  private var selected: [String] = []
  private let doneButton = UIButton(type: .system)

  init(limit: Int, labels: Labels, onChange: @escaping (Change) -> Void, onFinish: @escaping (Bool, [String]) -> Void) {
    var config = PHPickerConfiguration(photoLibrary: .shared()) // gives each photo a stable identifier
    config.filter = .images
    config.selectionLimit = limit
    config.selection = .continuousAndOrdered
    config.preferredAssetRepresentationMode = .current // as stored: converting it first takes longer
    config.disabledCapabilities = [.selectionActions] // our own Cancel and Done, which say what was decided
    picker = PHPickerViewController(configuration: config)
    self.labels = labels
    self.onChange = onChange
    self.onFinish = onFinish
    super.init(nibName: nil, bundle: nil)
    picker.delegate = self
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    let cancel = UIButton(type: .system)
    cancel.setTitle(labels.cancel, for: .normal)
    cancel.titleLabel?.font = .preferredFont(forTextStyle: .body)
    cancel.accessibilityIdentifier = "live-picker-cancel"
    cancel.addAction(UIAction { [weak self] _ in self?.finish(false) }, for: .touchUpInside)
    doneButton.titleLabel?.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17, weight: .semibold))
    doneButton.accessibilityIdentifier = "live-picker-done"
    doneButton.addAction(UIAction { [weak self] _ in self?.finish(true) }, for: .touchUpInside)
    for button in [cancel, doneButton] { button.titleLabel?.adjustsFontForContentSizeCategory = true }
    updateDone()

    let bar = UIStackView(arrangedSubviews: [cancel, UIView(), doneButton])
    bar.isLayoutMarginsRelativeArrangement = true
    bar.directionalLayoutMargins = .init(top: 0, leading: 16, bottom: 0, trailing: 16)
    addChild(picker)
    for v in [bar, picker.view!] {
      v.translatesAutoresizingMaskIntoConstraints = false
      view.addSubview(v)
    }
    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      bar.topAnchor.constraint(equalTo: safe.topAnchor, constant: 8),
      bar.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      bar.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      bar.heightAnchor.constraint(greaterThanOrEqualToConstant: 44),
      picker.view.topAnchor.constraint(equalTo: bar.bottomAnchor),
      picker.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      picker.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      picker.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    picker.didMove(toParent: self)
  }

  private func updateDone() {
    doneButton.setTitle(selected.isEmpty ? labels.done : "\(labels.done) (\(selected.count))", for: .normal)
    doneButton.isEnabled = !selected.isEmpty
  }

  /// With continuous selection: every change, with the whole selection.
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    let ids = results.compactMap(\.assetIdentifier)
    for id in selected where !ids.contains(id) { onChange(.removed(id: id)) }
    for result in results {
      guard let id = result.assetIdentifier, !selected.contains(id) else { continue }
      load(result.itemProvider, id: id)
    }
    selected = ids
    updateDone()
  }

  private func load(_ provider: NSItemProvider, id: String) {
    // Holds on to the picker: a photo coming from iCloud may arrive after it has been confirmed and closed.
    provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
      // The system deletes its file when this returns: kept in our caches, which are emptied after a day.
      let copy = url.flatMap { try? PickedPhotos.keep($0) }
      Task { @MainActor in
        guard self.selected.contains(id) else { return } // untapped meanwhile
        self.onChange(copy.map { .picked(id: id, url: $0) } ?? .failed(id: id))
      }
    }
  }

  private func finish(_ confirmed: Bool) {
    guard let done = onFinish else { return }
    onFinish = nil
    if !confirmed { selected = [] }
    let ids = selected
    dismiss(animated: true) { done(confirmed, ids) }
  }

  /// Swiped down: the same as Cancel, except that a selection is not lost by accident.
  func presentationControllerShouldDismiss(_ presentationController: UIPresentationController) -> Bool { selected.isEmpty }
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    let done = onFinish
    onFinish = nil
    selected = []
    done?(false, [])
  }
}

/// Copies of the picked photos, for as long as they are being uploaded (or tried again).
enum PickedPhotos {
  private static var folder: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("dressit-picked", isDirectory: true)
  }

  static func keep(_ url: URL) throws -> URL {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let copy = folder.appendingPathComponent(UUID().uuidString).appendingPathExtension(url.pathExtension)
    try FileManager.default.copyItem(at: url, to: copy)
    return copy
  }

  static func removeOld() {
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.creationDateKey])) ?? []
    for file in files {
      let created = (try? file.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
      if created < Date(timeIntervalSinceNow: -86_400) { try? FileManager.default.removeItem(at: file) }
    }
  }
}
