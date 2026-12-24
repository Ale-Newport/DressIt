import CoreImage
import ExpoModulesCore
import Foundation
import ImageIO
import Vision
#if canImport(FoundationModels)
import FoundationModels
#endif

/// On-device helpers. Nothing here leaves the phone: Apple's Foundation Models run locally and
/// Vision's subject lifting is a local request. Every entry point checks availability and fails
/// with a clear error code so the app can fall back to the server or hide the feature.
public final class DressItIntelligenceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DressItIntelligence")

    Events("onPhotoPicked", "onPhotoRemoved")

    Constant("livePicker") { () -> Bool in
      if #available(iOS 17.0, *) { return true }
      return false
    }

    // Resolves when the user confirms or cancels; meanwhile each photo tapped (or untapped) is an event.
    AsyncFunction("pickPhotos") { (limit: Int, cancelLabel: String, doneLabel: String, promise: Promise) in
      guard #available(iOS 17.0, *) else {
        promise.reject(Exception(name: "ERR_UNAVAILABLE", description: "Elegir fotos con aviso inmediato necesita iOS 17."))
        return
      }
      guard let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject(Exception(name: "ERR_PICKER", description: "No se puede abrir la fototeca ahora mismo."))
        return
      }
      DispatchQueue.global(qos: .utility).async { PickedPhotos.removeOld() }
      // On the main queue (runOnQueue below), which the compiler cannot see.
      MainActor.assumeIsolated {
        let picker = LivePhotoPicker(
          limit: max(1, limit),
          labels: .init(cancel: cancelLabel, done: doneLabel),
          onChange: { [weak self] change in
            switch change {
            case let .picked(id, url): self?.sendEvent("onPhotoPicked", ["id": id, "uri": url.absoluteString])
            case let .failed(id): self?.sendEvent("onPhotoPicked", ["id": id, "uri": NSNull()])
            case let .removed(id): self?.sendEvent("onPhotoRemoved", ["id": id])
            }
          },
          onFinish: { confirmed, ids in promise.resolve(["confirmed": confirmed, "ids": ids]) }
        )
        picker.presentationController?.delegate = picker
        presenter.present(picker, animated: true)
      }
    }.runOnQueue(.main)

    // Decode at the requested size, with orientation baked in. Encoding from a
    // CGImage avoids copying GPS/EXIF and doesn't need the Expo render task.
    AsyncFunction("prepareUpload") { (uri: String, maxSide: Int) throws -> String in
      let url = try fileURL(uri).resolvingSymlinksInPath()
      let home = URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath()
      guard url.path.hasPrefix(home.path + "/"), (1...4096).contains(maxSide),
            let source = CGImageSourceCreateWithURL(url as CFURL, nil) else {
        throw Exception(name: "ERR_IMAGE", description: "No se puede leer esta foto.")
      }
      let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxSide,
      ]
      let destination = FileManager.default.temporaryDirectory.appendingPathComponent("dressit-\(UUID().uuidString).jpg")
      guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
            let output = CGImageDestinationCreateWithURL(destination as CFURL, "public.jpeg" as CFString, 1, nil) else {
        throw Exception(name: "ERR_IMAGE", description: "No se puede preparar esta foto.")
      }
      CGImageDestinationAddImage(output, image, [kCGImageDestinationLossyCompressionQuality: 0.82] as CFDictionary)
      guard CGImageDestinationFinalize(output) else {
        try? FileManager.default.removeItem(at: destination)
        throw Exception(name: "ERR_IMAGE", description: "No se puede guardar la copia temporal.")
      }
      return destination.absoluteString
    }.runOnQueue(.global(qos: .userInitiated))

    Function("getStatus") { () -> [String: Any] in
      var status: [String: Any] = [
        "model": "unsupportedOS",
        "vision": false,
        "spanish": false,
        "subjectLifting": false,
        "osVersion": ProcessInfo.processInfo.operatingSystemVersionString,
      ]
      if #available(iOS 17.0, *) { status["subjectLifting"] = true }
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        let model = SystemLanguageModel.default
        switch model.availability {
        case .available: status["model"] = "available"
        case .unavailable(.deviceNotEligible): status["model"] = "deviceNotEligible"
        case .unavailable(.appleIntelligenceNotEnabled): status["model"] = "appleIntelligenceNotEnabled"
        case .unavailable(.modelNotReady): status["model"] = "modelNotReady"
        case .unavailable: status["model"] = "unavailable"
        }
        status["spanish"] = model.supportsLocale(Locale(identifier: "es_ES"))
        if #available(iOS 27.0, *) {
          status["vision"] = model.isAvailable && model.capabilities.contains(.vision)
        }
      }
      #endif
      return status
    }

    AsyncFunction("extractIntent") { (text: String, occasions: [String], subcategories: [String], today: String) async throws -> [String: Any] in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return try await OnDeviceLanguage.extractIntent(text: text, occasions: occasions, subcategories: subcategories, today: today)
      }
      #endif
      throw Exception(name: "ERR_UNAVAILABLE", description: "El modelo de Apple Intelligence no está disponible en este dispositivo.")
    }

    AsyncFunction("describeGarment") { (uri: String, typeLabel: String?) async throws -> [String: Any] in
      #if canImport(FoundationModels)
      if #available(iOS 27.0, *) {
        return try await OnDeviceLanguage.describeGarment(url: try fileURL(uri), typeLabel: typeLabel)
      }
      #endif
      throw Exception(name: "ERR_UNAVAILABLE", description: "Describir imágenes en el dispositivo necesita iOS 27 y Apple Intelligence.")
    }

    AsyncFunction("summarize") { (facts: String, style: String) async throws -> String in
      #if canImport(FoundationModels)
      if #available(iOS 26.0, *) {
        return try await OnDeviceLanguage.summarize(facts: facts, style: style)
      }
      #endif
      throw Exception(name: "ERR_UNAVAILABLE", description: "El modelo de Apple Intelligence no está disponible en este dispositivo.")
    }

    AsyncFunction("liftSubject") { (uri: String) async throws -> [String: Any] in
      guard #available(iOS 17.0, *) else {
        throw Exception(name: "ERR_UNAVAILABLE", description: "Recortar en el dispositivo necesita iOS 17.")
      }
      return try SubjectLifter.lift(url: try fileURL(uri))
    }
  }
}

private func fileURL(_ uri: String) throws -> URL {
  if let url = URL(string: uri), url.isFileURL { return url }
  if uri.hasPrefix("/") { return URL(fileURLWithPath: uri) }
  throw Exception(name: "ERR_BAD_URI", description: "Solo se pueden analizar imágenes guardadas en el dispositivo.")
}

// MARK: - Vision subject lifting

@available(iOS 17.0, *)
enum SubjectLifter {
  private static let context = CIContext()

  /// Longest side worked on: a phone photo at full size took seconds to mask and encode, and a wardrobe
  /// tile shows ~700 px.
  private static let workSide = 1600
  /// A smaller thing in the photo (a hanger, a corner of furniture) is not the garment; the other shoe is.
  private static let smallestShare = 0.3

  /// Cuts the garment out of the photo, its own pixels untouched, and writes a transparent PNG to the caches
  /// folder: what the user sees while the studio photo is made.
  static func lift(url: URL) throws -> [String: Any] {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: workSide,
    ]
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
          let photo = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
      throw Exception(name: "ERR_IMAGE", description: "No se ha podido leer la imagen.")
    }
    let handler = VNImageRequestHandler(cgImage: photo)
    let request = VNGenerateForegroundInstanceMaskRequest()
    try handler.perform([request])
    guard let observation = request.results?.first, !observation.allInstances.isEmpty else {
      throw Exception(name: "ERR_NO_SUBJECT", description: "No se distingue ningún objeto en la foto.")
    }
    let mask = CIImage(cvPixelBuffer: try observation.generateScaledMaskForImage(forInstances: mainInstances(observation), from: handler))
    let image = CIImage(cgImage: photo)
    // One pixel in and slightly soft: the outline does not carry a line of the old background.
    let edge = mask
      .applyingFilter("CIMorphologyMinimum", parameters: [kCIInputRadiusKey: 1])
      .clampedToExtent()
      .applyingGaussianBlur(sigma: 0.8)
      .cropped(to: image.extent)
    let cut = image.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: CIImage.empty(), kCIInputMaskImageKey: edge])
    let box = opaqueBox(observation.instanceMask, instances: mainInstances(observation), in: image.extent) ?? image.extent
    let garment = cut.cropped(to: box)
    let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("dressit-lift", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let out = dir.appendingPathComponent("\(UUID().uuidString).png")
    guard let srgb = CGColorSpace(name: CGColorSpace.sRGB) else { throw Exception(name: "ERR_IMAGE", description: "Espacio de color no disponible.") }
    try context.writePNGRepresentation(of: garment, to: out, format: .RGBA8, colorSpace: srgb)
    return ["uri": out.absoluteString, "width": Int(box.width), "height": Int(box.height)]
  }

  /// Pixels of each instance in the label mask (one byte per pixel: 0 background, n instance n).
  private static func areas(_ labels: CVPixelBuffer) -> [Int: Int] {
    var count: [Int: Int] = [:]
    scan(labels) { label, _, _ in count[label, default: 0] += 1 }
    return count
  }

  private static func mainInstances(_ observation: VNInstanceMaskObservation) -> IndexSet {
    let area = areas(observation.instanceMask)
    let largest = area.values.max() ?? 0
    let main = observation.allInstances.filteredIndexSet { Double(area[$0] ?? 0) >= Double(largest) * smallestShare }
    return main.isEmpty ? observation.allInstances : main
  }

  /// The instances' box in image coordinates (origin at the bottom left), with a small margin.
  private static func opaqueBox(_ labels: CVPixelBuffer, instances: IndexSet, in extent: CGRect) -> CGRect? {
    var (x0, y0, x1, y1) = (Int.max, Int.max, Int.min, Int.min)
    scan(labels) { label, x, y in
      guard instances.contains(label) else { return }
      (x0, x1, y0, y1) = (min(x0, x), max(x1, x), min(y0, y), max(y1, y))
    }
    guard x1 >= x0 else { return nil }
    let (sx, sy) = (extent.width / CGFloat(CVPixelBufferGetWidth(labels)), extent.height / CGFloat(CVPixelBufferGetHeight(labels)))
    let box = CGRect(x: CGFloat(x0) * sx, y: extent.height - CGFloat(y1 + 1) * sy, width: CGFloat(x1 - x0 + 1) * sx, height: CGFloat(y1 - y0 + 1) * sy)
    return box.insetBy(dx: -sx * 2, dy: -sy * 2).integral.intersection(extent)
  }

  private static func scan(_ labels: CVPixelBuffer, _ visit: (_ label: Int, _ x: Int, _ y: Int) -> Void) {
    CVPixelBufferLockBaseAddress(labels, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(labels, .readOnly) }
    guard CVPixelBufferGetPixelFormatType(labels) == kCVPixelFormatType_OneComponent8, let base = CVPixelBufferGetBaseAddress(labels) else { return }
    let (width, height, stride) = (CVPixelBufferGetWidth(labels), CVPixelBufferGetHeight(labels), CVPixelBufferGetBytesPerRow(labels))
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    for y in 0..<height {
      for x in 0..<width where bytes[y * stride + x] > 0 { visit(Int(bytes[y * stride + x]), x, y) }
    }
  }
}

// MARK: - Foundation Models

#if canImport(FoundationModels)
@available(iOS 26.0, *)
@Generable
struct AssistantReading {
  @Guide(description: "Qué pide: outfit (qué ponerse), trip (viaje o maleta), shopping (buscar o comprar un producto), gaps (qué le falta en el armario), weather (solo el tiempo), count (cuántas prendas tiene), other", .anyOf(["outfit", "trip", "shopping", "gaps", "weather", "count", "other"]))
  var kind: String
  @Guide(description: "Cuándo", .anyOf(["hoy", "manana", "pasado_manana", "dia_semana", "fecha", "sin_fecha"]))
  var when: String
  @Guide(description: "Día de la semana si when es dia_semana", .anyOf(["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo", "ninguno"]))
  var weekday: String
  @Guide(description: "Día del mes si when es fecha; si no, 0", .range(0...31))
  var dayOfMonth: Int
  @Guide(description: "Ocasión (identificador de la lista) o ninguna")
  var occasion: String
  @Guide(description: "Formalidad pedida: -1 más informal, 0 normal, 1 más formal", .range(-1...1))
  var formality: Int
  @Guide(description: "Abrigo pedido: -1 más fresco, 0 normal, 1 más abrigado", .range(-1...1))
  var warmth: Int
  @Guide(description: "Ciudad de destino del viaje tal como está escrita, o vacío")
  var destination: String
  @Guide(description: "Número de días del viaje; 0 si no se dice", .range(0...30))
  var days: Int
  @Guide(description: "Tipo de prenda mencionado (identificador de la lista) o ninguna")
  var subcategory: String
  @Guide(description: "Color mencionado, en español, o vacío")
  var color: String
  @Guide(description: "Precio máximo en euros; 0 si no se dice", .range(0...5000))
  var maxPrice: Int
  @Guide(description: "Prenda concreta del usuario que quiere incluir, copiada del texto (p. ej. «mis pantalones negros»), o vacío")
  var garmentPhrase: String
  @Guide(description: "Tipos de prenda que NO quiere llevar (identificadores de la lista)")
  var exclude: [String]
}

@available(iOS 26.0, *)
@Generable
struct GarmentDescription {
  @Guide(description: "Nombre corto y natural en español para un armario, de 2 a 5 palabras, sin marca")
  var name: String
  @Guide(description: "Una frase que describe la prenda: tejido, corte y detalles visibles. Sin marcas ni suposiciones.")
  var summary: String
}

@available(iOS 26.0, *)
enum OnDeviceLanguage {
  static let modelId = "apple-foundation-models"

  private static func requireModel() throws -> SystemLanguageModel {
    let model = SystemLanguageModel.default
    guard model.isAvailable else {
      throw Exception(name: "ERR_UNAVAILABLE", description: "Apple Intelligence no está disponible o no está activado.")
    }
    return model
  }

  static func extractIntent(text: String, occasions: [String], subcategories: [String], today: String) async throws -> [String: Any] {
    let model = try requireModel()
    let session = LanguageModelSession(model: model, instructions: """
    Conviertes peticiones en español de una app de armario en datos estructurados. No respondes al usuario. \
    Hoy es \(today). Ocasiones válidas: \(occasions.joined(separator: ", ")). \
    Tipos de prenda válidos: \(subcategories.joined(separator: ", ")). \
    Usa solo identificadores de esas listas; si no encaja ninguno, escribe ninguna. No inventes datos que no estén en el texto.
    """)
    let reading = try await session.respond(to: text, generating: AssistantReading.self, options: GenerationOptions(sampling: .greedy)).content
    func clean(_ s: String) -> Any { let v = s.trimmingCharacters(in: .whitespacesAndNewlines); return v.isEmpty || v == "ninguna" || v == "ninguno" ? NSNull() : v }
    return [
      "kind": reading.kind,
      "when": reading.when,
      "weekday": clean(reading.weekday),
      "dayOfMonth": reading.dayOfMonth > 0 ? reading.dayOfMonth : NSNull(),
      "occasion": clean(reading.occasion),
      "formality": reading.formality,
      "warmth": reading.warmth,
      "destination": clean(reading.destination),
      "days": reading.days > 0 ? reading.days : NSNull(),
      "subcategory": clean(reading.subcategory),
      "color": clean(reading.color),
      "maxPrice": reading.maxPrice > 0 ? reading.maxPrice : NSNull(),
      "garmentPhrase": clean(reading.garmentPhrase),
      "exclude": reading.exclude.filter { subcategories.contains($0) },
      "model": modelId,
    ]
  }

  static func summarize(facts: String, style: String) async throws -> String {
    let model = try requireModel()
    let session = LanguageModelSession(model: model, instructions: """
    Escribes textos breves en español para una app de armario. Usa solo los datos que te dan: no inventes cifras, \
    prendas, marcas, tiendas ni circunstancias personales. Tono cercano y concreto. \(style)
    """)
    return try await session.respond(to: facts).content.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  @available(iOS 27.0, *)
  static func describeGarment(url: URL, typeLabel: String?) async throws -> [String: Any] {
    let model = try requireModel()
    guard model.capabilities.contains(.vision) else {
      throw Exception(name: "ERR_UNAVAILABLE", description: "Este modelo no acepta imágenes.")
    }
    let session = LanguageModelSession(model: model, instructions: """
    Describes prendas de ropa a partir de una foto para el armario digital de su dueño. Describe solo lo que se ve. \
    Ignora perchas, maniquíes, personas y el fondo.
    """)
    let hint = typeLabel.map { "La prenda es: \($0)." } ?? ""
    let description = try await session.respond(generating: GarmentDescription.self, options: GenerationOptions(sampling: .greedy)) {
      "Describe la prenda principal de esta foto. \(hint)"
      Attachment(imageURL: url)
    }.content
    return ["name": description.name, "summary": description.summary, "model": modelId]
  }
}
#endif
